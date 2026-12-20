-- =====================================================================
-- DESIGN · Control de Bodega — esquema Supabase (Etapa 1: núcleo)
-- Pegar completo en Supabase > SQL Editor > Run. Se puede correr de nuevo.
-- =====================================================================
create extension if not exists pgcrypto;

-- Cuentas de Supabase Auth: el equipo compartido de bodega y los administradores.
create table if not exists public.cuentas (
  id uuid primary key references auth.users(id) on delete cascade,
  rol text not null check (rol in ('admin', 'equipo')),
  nombre text
);

-- Personas que usan la bodega (entran con nombre + PIN, sin correo).
create table if not exists public.personas (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text not null default 'bodeguero' check (role in ('bodeguero', 'admin')),
  active boolean not null default true,
  pin_hash text not null,
  intentos int not null default 0,
  bloqueado_hasta timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.productos (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text unique,
  unit text not null default 'un',
  category text,
  min_stock numeric not null default 0,
  stock numeric not null default 0,
  photo_url text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.movimientos (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('in', 'out', 'adjust')),
  product_id uuid not null references public.productos(id),
  qty numeric not null,
  stock_after numeric not null,
  worker_id uuid references public.personas(id),
  cuenta_id uuid references auth.users(id) default auth.uid(),
  note text,
  photo_url text,
  over_stock boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists movimientos_fecha on public.movimientos (created_at desc);
create index if not exists movimientos_producto on public.movimientos (product_id, created_at desc);

-- ---------- ayudas ----------
create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from cuentas where id = auth.uid() and rol = 'admin');
$$;

create or replace function public.es_cuenta() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from cuentas where id = auth.uid());
$$;

-- ---------- vistas ----------
create or replace view public.personas_publicas with (security_invoker = true) as
  select id, name, role, active from public.personas where active;

create or replace view public.movimientos_detalle with (security_invoker = true) as
  select m.id, m.type, m.product_id, p.name as product_name, p.unit, m.qty, m.stock_after,
         m.worker_id, coalesce(w.name, c.nombre, 'Administrador') as worker_name,
         m.note, m.photo_url, m.over_stock, m.created_at
  from public.movimientos m
  join public.productos p on p.id = m.product_id
  left join public.personas w on w.id = m.worker_id
  left join public.cuentas c on c.id = m.cuenta_id;

-- ---------- seguridad (RLS) ----------
alter table public.cuentas enable row level security;
alter table public.personas enable row level security;
alter table public.productos enable row level security;
alter table public.movimientos enable row level security;

drop policy if exists cuentas_propia on public.cuentas;
create policy cuentas_propia on public.cuentas for select to authenticated using (id = auth.uid() or es_admin());

-- El PIN cifrado nunca se puede leer desde la app.
revoke all on public.personas from anon, authenticated;
grant select (id, name, role, active) on public.personas to authenticated;
drop policy if exists personas_leer on public.personas;
create policy personas_leer on public.personas for select to authenticated using (es_cuenta());

drop policy if exists productos_leer on public.productos;
create policy productos_leer on public.productos for select to authenticated using (es_cuenta());
drop policy if exists productos_admin on public.productos;
create policy productos_admin on public.productos for all to authenticated using (es_admin()) with check (es_admin());
-- el stock solo cambia por movimientos (funciones de abajo): la app no puede editar esa columna
revoke update on public.productos from anon, authenticated;
grant update (name, code, unit, category, min_stock, photo_url, active) on public.productos to authenticated;
revoke insert on public.productos from anon, authenticated;
grant insert (name, code, unit, category, min_stock, photo_url, active) on public.productos to authenticated;

drop policy if exists movimientos_leer on public.movimientos;
create policy movimientos_leer on public.movimientos for select to authenticated using (es_cuenta());
-- sin políticas de insert/update/delete: solo se escribe con registrar_movimiento / ajustar_stock

-- ---------- funciones ----------
-- Revisa el PIN y lleva la cuenta de intentos (5 fallidos = 5 minutos bloqueado).
-- Devuelve 'ok', 'incorrecto' o 'bloqueado' sin lanzar error, para que el contador quede guardado.
create or replace function public.verificar_pin(p_persona uuid, p_pin text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare r personas;
begin
  if not es_cuenta() then return 'incorrecto'; end if;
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

create or replace function public.login_pin(p_persona uuid, p_pin text)
returns json language plpgsql security definer set search_path = public as $$
declare v text;
begin
  v := verificar_pin(p_persona, p_pin);
  if v <> 'ok' then return json_build_object('error', v); end if;
  return (select json_build_object('id', id, 'name', name, 'role', role, 'active', active) from personas where id = p_persona);
end $$;

create or replace function public.registrar_movimiento(
  p_persona uuid, p_pin text, p_tipo text, p_producto uuid, p_cantidad numeric,
  p_nota text default null, p_foto text default null)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare r personas; p productos; nuevo numeric; mid uuid;
begin
  if verificar_pin(p_persona, p_pin) <> 'ok' then raise exception 'PIN_INCORRECTO'; end if;
  if p_tipo not in ('in', 'out') then raise exception 'Tipo inválido'; end if;
  if p_cantidad is null or p_cantidad <= 0 then raise exception 'Cantidad inválida'; end if;
  select * into r from personas where id = p_persona;
  select * into p from productos where id = p_producto and active for update;
  if not found then raise exception 'Producto no encontrado'; end if;
  nuevo := case when p_tipo = 'in' then p.stock + p_cantidad else p.stock - p_cantidad end;
  update productos set stock = nuevo where id = p.id;
  insert into movimientos (type, product_id, qty, stock_after, worker_id, note, photo_url, over_stock)
  values (p_tipo, p.id, p_cantidad, nuevo, r.id, nullif(trim(p_nota), ''), p_foto, p_tipo = 'out' and p_cantidad > p.stock)
  returning id into mid;
  return (select row_to_json(d) from movimientos_detalle d where d.id = mid);
end $$;

create or replace function public.ajustar_stock(p_producto uuid, p_stock numeric, p_nota text)
returns void language plpgsql security definer set search_path = public as $$
declare p productos;
begin
  if not es_admin() then raise exception 'Solo administradores'; end if;
  select * into p from productos where id = p_producto for update;
  if p_stock = p.stock then return; end if;
  update productos set stock = p_stock where id = p.id;
  insert into movimientos (type, product_id, qty, stock_after, note)
  values ('adjust', p.id, p_stock - p.stock, p_stock, coalesce(nullif(trim(p_nota), ''), 'Ajuste de inventario'));
end $$;

-- guardar_persona (crear/editar usuarios) está más abajo, en la sección ENTRADA CON CELULAR.

revoke execute on function public.verificar_pin, public.login_pin, public.registrar_movimiento, public.ajustar_stock from anon, public;
grant execute on function public.login_pin, public.registrar_movimiento, public.ajustar_stock to authenticated;

-- ---------- fotos (Storage, privado) ----------
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', false) on conflict (id) do nothing;
drop policy if exists fotos_leer on storage.objects;
create policy fotos_leer on storage.objects for select to authenticated using (bucket_id = 'fotos' and es_cuenta());
drop policy if exists fotos_subir on storage.objects;
create policy fotos_subir on storage.objects for insert to authenticated with check (bucket_id = 'fotos' and es_cuenta());

-- =====================================================================
-- EPP: tallas, trabajadores y entregas con firma y foto
-- =====================================================================
alter table public.productos add column if not exists family text;
alter table public.productos add column if not exists size text;
grant update (family, size) on public.productos to authenticated;
grant insert (family, size) on public.productos to authenticated;

create table if not exists public.trabajadores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  rut text unique,
  cargo text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.trabajadores enable row level security;
drop policy if exists trabajadores_leer on public.trabajadores;
create policy trabajadores_leer on public.trabajadores for select to authenticated using (es_cuenta());
-- el equipo de bodega puede registrar trabajadores nuevos al momento de entregar
drop policy if exists trabajadores_crear on public.trabajadores;
create policy trabajadores_crear on public.trabajadores for insert to authenticated with check (es_cuenta());
drop policy if exists trabajadores_editar on public.trabajadores;
create policy trabajadores_editar on public.trabajadores for update to authenticated using (es_admin()) with check (es_admin());

create table if not exists public.entregas (
  id uuid primary key default gen_random_uuid(),
  folio bigint generated always as identity unique,
  employee_id uuid not null references public.trabajadores(id),
  employee_name text not null,  -- copia al momento de la entrega (el comprobante no cambia si después se edita)
  employee_rut text,
  employee_cargo text,
  signature_url text not null,
  photo_url text not null,
  worker_id uuid not null references public.personas(id),
  note text,
  created_at timestamptz not null default now()
);
create table if not exists public.entrega_items (
  entrega_id uuid not null references public.entregas(id) on delete cascade,
  product_id uuid not null references public.productos(id),
  name text not null,
  size text,
  unit text not null,
  qty numeric not null check (qty > 0),
  over_stock boolean not null default false
);
alter table public.entregas enable row level security;
alter table public.entrega_items enable row level security;
drop policy if exists entregas_leer on public.entregas;
create policy entregas_leer on public.entregas for select to authenticated using (es_cuenta());
drop policy if exists entrega_items_leer on public.entrega_items;
create policy entrega_items_leer on public.entrega_items for select to authenticated using (es_cuenta());

create or replace view public.entregas_detalle with (security_invoker = true) as
  select e.id, e.folio, e.employee_id, e.employee_name, e.employee_rut, e.employee_cargo,
         coalesce((select json_agg(json_build_object('product_id', i.product_id, 'name', i.name, 'size', i.size,
                   'unit', i.unit, 'qty', i.qty, 'over_stock', i.over_stock)) from public.entrega_items i where i.entrega_id = e.id), '[]') as items,
         e.signature_url, e.photo_url, e.worker_id, p.name as worker_name, e.note, e.created_at
  from public.entregas e join public.personas p on p.id = e.worker_id;

-- Registra la entrega completa de una vez: comprobante, ítems y descuento de stock.
create or replace function public.registrar_entrega(
  p_persona uuid, p_pin text, p_trabajador uuid, p_items jsonb, p_firma text, p_foto text, p_nota text default null)
returns json language plpgsql security definer set search_path = public as $$
declare t trabajadores; eid uuid; it jsonb; p productos; q numeric; nuevo numeric; fol bigint;
begin
  if verificar_pin(p_persona, p_pin) <> 'ok' then raise exception 'PIN_INCORRECTO'; end if;
  select * into t from trabajadores where id = p_trabajador;
  if not found then raise exception 'Trabajador no encontrado'; end if;
  if jsonb_array_length(coalesce(p_items, '[]')) = 0 then raise exception 'No hay EPP en la entrega'; end if;
  if coalesce(p_firma, '') = '' or coalesce(p_foto, '') = '' then raise exception 'Falta la firma o la foto'; end if;
  insert into entregas (employee_id, employee_name, employee_rut, employee_cargo, signature_url, photo_url, worker_id, note)
  values (t.id, t.name, t.rut, t.cargo, p_firma, p_foto, p_persona, nullif(trim(p_nota), ''))
  returning id, folio into eid, fol;
  for it in select * from jsonb_array_elements(p_items) loop
    q := (it->>'qty')::numeric;
    if q is null or q <= 0 then raise exception 'Cantidad inválida'; end if;
    select * into p from productos where id = (it->>'product_id')::uuid and active for update;
    if not found then raise exception 'EPP no encontrado'; end if;
    nuevo := p.stock - q;
    update productos set stock = nuevo where id = p.id;
    insert into entrega_items (entrega_id, product_id, name, size, unit, qty, over_stock)
    values (eid, p.id, p.name, p.size, p.unit, q, q > p.stock);
    insert into movimientos (type, product_id, qty, stock_after, worker_id, note, over_stock)
    values ('out', p.id, q, nuevo, p_persona, 'Entrega EPP N° ' || fol || ' a ' || t.name, q > p.stock);
  end loop;
  return (select row_to_json(d) from entregas_detalle d where d.id = eid);
end $$;
revoke execute on function public.registrar_entrega from anon, public;
grant execute on function public.registrar_entrega to authenticated;

-- =====================================================================
-- AVISOS: resumen diario y alertas de stock por WhatsApp y correo
-- =====================================================================
create table if not exists public.config_avisos (
  id int primary key default 1 check (id = 1),
  whatsapp text[] not null default '{}',
  emails text[] not null default '{}',
  daily_on boolean not null default true,
  daily_hour text not null default '19:00',
  alerts_on boolean not null default true,
  last_daily date
);
insert into public.config_avisos (id) values (1) on conflict do nothing;
alter table public.config_avisos enable row level security;
drop policy if exists config_leer on public.config_avisos;
create policy config_leer on public.config_avisos for select to authenticated using (es_cuenta());
drop policy if exists config_admin on public.config_avisos;
create policy config_admin on public.config_avisos for all to authenticated using (es_admin()) with check (es_admin());

create table if not exists public.avisos_pendientes (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.productos(id),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
alter table public.avisos_pendientes enable row level security; -- solo el bot (service role) la usa

-- Cuando un producto cruza hacia abajo su mínimo, queda un aviso pendiente para el bot.
create or replace function public.marcar_aviso_stock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.active and new.stock <= new.min_stock and (old.stock > old.min_stock or (old.stock > 0 and new.stock <= 0)) then
    insert into avisos_pendientes (product_id) values (new.id);
  end if;
  return new;
end $$;
drop trigger if exists aviso_stock on public.productos;
create trigger aviso_stock after update of stock on public.productos for each row execute function public.marcar_aviso_stock();

-- Programar el bot (correr UNA vez, después de publicar la función "avisos" y cambiar TU-PROYECTO y TU-CLAVE):
--   create extension if not exists pg_cron; create extension if not exists pg_net;
--   select cron.schedule('avisos-bodega', '*/5 * * * *', $$
--     select net.http_post(url := 'https://TU-PROYECTO.supabase.co/functions/v1/avisos',
--       headers := '{"Content-Type":"application/json","x-cron-secret":"TU-CLAVE"}'::jsonb, body := '{}'::jsonb) $$);

-- Primer usuario de la app (solo si no hay ninguno): Javier Segovia, PIN 1111, administrador.
insert into public.personas (name, role, pin_hash)
select 'Javier Segovia', 'admin', crypt('1111', gen_salt('bf'))
where not exists (select 1 from public.personas);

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

-- =====================================================================
-- DESPUÉS de correr esto:
-- 1) Corre supabase/catalogo_epp.sql para cargar los EPP de la planilla.
-- 2) Dale celular al primer usuario (cambia el número) para que pueda entrar con celular + PIN 1111:
--    update personas set phone = '912345678' where name = 'Javier Segovia';
--    select sincronizar_acceso(id, '1111') from personas where name = 'Javier Segovia';
-- Los demás usuarios se crean en la app: Panel > Usuarios (nombre, celular, rol y PIN).
-- =====================================================================
