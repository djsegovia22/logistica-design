-- =====================================================================
-- ENTRADA CON CELULAR + PIN (sin correo, sin activar equipos)
-- Cada persona de la app es también una cuenta de Supabase Auth con el mismo id.
-- El correo y la clave internas los arma la app: cel<celular>@design-bodega.app / DSG-<PIN>-bodega
-- Se puede correr de nuevo.
-- =====================================================================
alter table public.personas add column if not exists phone text;
create unique index if not exists personas_phone_key on public.personas (phone);
grant select (phone) on public.personas to authenticated;

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from cuentas where id = auth.uid() and rol = 'admin')
      or exists (select 1 from personas where id = auth.uid() and active and role = 'admin');
$$;

create or replace function public.es_cuenta() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from cuentas where id = auth.uid())
      or exists (select 1 from personas where id = auth.uid() and active);
$$;

-- Si quien está conectado ES la persona, ya entró con su celular y PIN: no se vuelve a pedir.
create or replace function public.verificar_pin(p_persona uuid, p_pin text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare r personas;
begin
  if not es_cuenta() then return 'incorrecto'; end if;
  if p_persona = auth.uid() and exists (select 1 from personas where id = p_persona and active) then return 'ok'; end if;
  select * into r from personas where id = p_persona and active for update;
  if not found then return 'incorrecto'; end if;
  if r.bloqueado_hasta is not null and r.bloqueado_hasta > now() then return 'bloqueado'; end if;
  if r.pin_hash <> crypt(p_pin, r.pin_hash) then
    update personas set
      intentos = case when intentos + 1 >= 5 then 0 else intentos + 1 end,
      bloqueado_hasta = case when intentos + 1 >= 5 then now() + interval '5 minutes' else null end
    where id = r.id;
    return 'incorrecto';
  end if;
  update personas set intentos = 0, bloqueado_hasta = null where id = r.id;
  return 'ok';
end $$;

create or replace function public.mi_persona() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', id, 'name', name, 'role', role, 'active', active, 'phone', phone)
  from personas where id = auth.uid() and active;
$$;
revoke execute on function public.mi_persona from anon, public;
grant execute on function public.mi_persona to authenticated;

-- Crea o actualiza la cuenta de acceso (Supabase Auth) de una persona. Uso interno.
create or replace function public.sincronizar_acceso(p uuid, p_pin text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare r personas; v_email text; v_pass text;
begin
  select * into r from personas where id = p;
  if not found or r.phone is null then return; end if;
  v_email := 'cel' || r.phone || '@design-bodega.app';
  v_pass := case when p_pin is null then null else crypt('DSG-' || p_pin || '-bodega', gen_salt('bf')) end;
  if exists (select 1 from auth.users where id = p) then
    update auth.users set
      email = v_email,
      encrypted_password = coalesce(v_pass, encrypted_password),
      banned_until = case when r.active then null else now() + interval '100 years' end,
      raw_user_meta_data = jsonb_build_object('name', r.name),
      updated_at = now()
    where id = p;
    update auth.identities set identity_data = jsonb_build_object('sub', p::text, 'email', v_email, 'email_verified', true), updated_at = now()
    where user_id = p and provider = 'email';
  else
    if v_pass is null then raise exception 'Escribe un PIN para este usuario'; end if;
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', p, 'authenticated', 'authenticated', v_email, v_pass, now(),
      '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('name', r.name), now(), now(),
      '', '', '', '');
    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (p::text, p, jsonb_build_object('sub', p::text, 'email', v_email, 'email_verified', true), 'email', now(), now(), now());
  end if;
end $$;
revoke execute on function public.sincronizar_acceso from anon, authenticated, public;

drop function if exists public.guardar_persona(uuid, text, text, boolean, text);
create or replace function public.guardar_persona(p_id uuid, p_nombre text, p_rol text, p_activo boolean, p_pin text, p_telefono text default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare rid uuid; tel text;
begin
  if not es_admin() then raise exception 'Solo administradores'; end if;
  if p_pin is not null and p_pin !~ '^[0-9]{4}$' then raise exception 'El PIN debe tener 4 números'; end if;
  tel := nullif(regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g'), '');
  if tel ~ '^56[0-9]{9}$' then tel := substr(tel, 3); end if;
  if tel is not null and tel !~ '^9[0-9]{8}$' then raise exception 'El celular debe tener 9 números y empezar con 9'; end if;
  if tel is not null and exists (select 1 from personas where phone = tel and id is distinct from p_id) then raise exception 'CELULAR_REPETIDO'; end if;
  if p_id is null then
    if p_pin is null then raise exception 'Falta el PIN'; end if;
    if tel is null then raise exception 'Falta el celular'; end if;
    insert into personas (name, role, active, pin_hash, phone) values (p_nombre, p_rol, p_activo, crypt(p_pin, gen_salt('bf')), tel)
    returning id into rid;
  else
    update personas set name = p_nombre, role = p_rol, active = p_activo, phone = coalesce(tel, phone),
      pin_hash = coalesce(crypt(p_pin, gen_salt('bf')), pin_hash), intentos = 0, bloqueado_hasta = null
    where id = p_id returning id into rid;
  end if;
  perform sincronizar_acceso(rid, p_pin);
  return (select json_build_object('id', id, 'name', name, 'role', role, 'active', active, 'phone', phone) from personas where id = rid);
end $$;
revoke execute on function public.guardar_persona from anon, public;
grant execute on function public.guardar_persona to authenticated;
