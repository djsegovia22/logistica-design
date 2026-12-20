// MODO REAL: datos en Supabase (base de datos + fotos). Ver supabase/schema.sql
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_CONFIG, type NotifyConfig } from './types';
import type { Delivery, Employee, Movement, MovementFilter, NewMovement, NewDelivery, Product, Session, Store, Worker } from './types';
import { compressImage } from './image';
import { normPhone } from './phone';

// Cada usuario es una cuenta de Supabase creada por el administrador (ver guardar_persona en schema.sql).
// La persona solo escribe su celular y su PIN; el correo y la clave internas se arman aquí.
const emailFor = (cel: string) => `cel${cel}@design-bodega.app`;
const passFor = (pin: string) => `DSG-${pin}-bodega`;

const BUCKET = 'fotos';

function friendly(e: { message?: string } | null): Error {
  const msg = e?.message ?? 'Error desconocido';
  if (/PIN_INCORRECTO/.test(msg)) return new Error('Tu sesión venció. Sal y vuelve a entrar.');
  if (/personas_phone_key|CELULAR_REPETIDO/.test(msg)) return new Error('Ese celular ya es de otro usuario');
  if (/PIN_BLOQUEADO/.test(msg)) return new Error('Demasiados intentos. Espera 5 minutos.');
  if (/Failed to fetch|NetworkError/i.test(msg)) return new Error('Sin conexión a internet. Intenta de nuevo.');
  return new Error(msg);
}

async function uploadPhoto(sb: SupabaseClient, folder: string, blob: Blob, maxSide: number) {
  const small = await compressImage(blob, maxSide);
  const path = `${folder}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.jpg`;
  const { error } = await sb.storage.from(BUCKET).upload(path, small, { contentType: 'image/jpeg' });
  if (error) throw friendly(error);
  return path; // guardamos la ruta; se firma al mostrar
}

async function uploadRaw(sb: SupabaseClient, folder: string, blob: Blob, ext: string, type: string) {
  const path = `${folder}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: type });
  if (error) throw friendly(error);
  return path;
}

export function supabaseStore(url: string, key: string): Store {
  const sb = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });

  return {
    mode: 'supabase',
    async loginPhone(phone, pin) {
      const cel = normPhone(phone);
      const { error } = await sb.auth.signInWithPassword({ email: emailFor(cel), password: passFor(pin) });
      if (error) {
        if (/rate|too many/i.test(error.message)) throw new Error('Demasiados intentos. Espera unos minutos.');
        if (/fetch|network/i.test(error.message)) throw new Error('Sin conexión a internet. Intenta de nuevo.');
        throw new Error('Número o PIN incorrecto');
      }
      const { data, error: e2 } = await sb.rpc('mi_persona');
      if (e2 || !data) { await sb.auth.signOut(); throw new Error(e2 ? friendly(e2).message : 'Usuario inactivo'); }
      return data as Worker;
    },
    async logout() {
      await sb.auth.signOut();
    },

    async listWorkers(includeInactive) {
      const { data, error } = includeInactive
        ? await sb.from('personas').select('id, name, role, active, phone').order('name')
        : await sb.from('personas_publicas').select('*').order('name');
      if (error) throw friendly(error);
      return data as Worker[];
    },
    async listProducts(includeInactive) {
      let q = sb.from('productos').select('*').order('name');
      if (!includeInactive) q = q.eq('active', true);
      const { data, error } = await q;
      if (error) throw friendly(error);
      return data as Product[];
    },
    async createMovement(s: Session, m: NewMovement) {
      const photo = m.photo ? await uploadPhoto(sb, 'movimientos', m.photo, 1280) : null;
      const { data, error } = await sb.rpc('registrar_movimiento', {
        p_persona: s.worker.id, p_pin: s.pin, p_tipo: m.type, p_producto: m.product_id,
        p_cantidad: m.qty, p_nota: m.note ?? null, p_foto: photo,
      });
      if (error) throw friendly(error);
      return data as Movement;
    },
    async listMovements(f: MovementFilter = {}) {
      let q = sb.from('movimientos_detalle').select('*').order('created_at', { ascending: false }).limit(f.limit ?? 1000);
      if (f.from) q = q.gte('created_at', f.from);
      if (f.to) q = q.lt('created_at', f.to);
      if (f.product_id) q = q.eq('product_id', f.product_id);
      if (f.worker_id) q = q.eq('worker_id', f.worker_id);
      const { data, error } = await q;
      if (error) throw friendly(error);
      return data as Movement[];
    },
    async saveProduct(p, photo) {
      const photo_url = photo ? await uploadPhoto(sb, 'productos', photo, 600) : undefined;
      const { stock: _s, id: _id, ...rest } = p;
      const row = { ...rest, ...(photo_url ? { photo_url } : {}) };
      const { data, error } = p.id
        ? await sb.from('productos').update(row).eq('id', p.id).select().single()
        : await sb.from('productos').insert(row).select().single();
      if (error) throw friendly(error);
      return data as Product;
    },
    async adjustStock(_s, productId, newStock, note) {
      const { error } = await sb.rpc('ajustar_stock', { p_producto: productId, p_stock: newStock, p_nota: note });
      if (error) throw friendly(error);
    },
    async saveWorker(w, pin) {
      const { data, error } = await sb.rpc('guardar_persona', {
        p_id: w.id ?? null, p_nombre: w.name, p_rol: w.role ?? 'bodeguero', p_activo: w.active ?? true, p_pin: pin || null,
        p_telefono: w.phone ? normPhone(w.phone) : null,
      });
      if (error) throw friendly(error);
      return data as Worker;
    },
    async resolvePhotos(urls) {
      const paths = [...new Set(urls.filter((u) => u && !/^(https?:|data:)/.test(u)))];
      const out: Record<string, string> = {};
      urls.forEach((u) => { if (/^(https?:|data:)/.test(u)) out[u] = u; });
      if (!paths.length) return out;
      const { data } = await sb.storage.from(BUCKET).createSignedUrls(paths, 60 * 60);
      data?.forEach((d) => { if (d.signedUrl && d.path) out[d.path] = d.signedUrl; });
      return out;
    },

    async getConfig() {
      const { data } = await sb.from('config_avisos').select('*').eq('id', 1).maybeSingle();
      return { ...DEFAULT_CONFIG, ...(data ?? {}) } as NotifyConfig;
    },
    async saveConfig(c) {
      const { error } = await sb.from('config_avisos').upsert({ id: 1, ...c });
      if (error) throw friendly(error);
    },
    async listEmployees(includeInactive) {
      let q = sb.from('trabajadores').select('*').order('name');
      if (!includeInactive) q = q.eq('active', true);
      const { data, error } = await q;
      if (error) throw friendly(error);
      return data as Employee[];
    },
    async saveEmployee(e) {
      const { id, ...row } = e;
      const { data, error } = id
        ? await sb.from('trabajadores').update(row).eq('id', id).select().single()
        : await sb.from('trabajadores').insert(row).select().single();
      if (error) throw friendly(error);
      return data as Employee;
    },
    async createDelivery(s: Session, d: NewDelivery) {
      const [firma, foto] = await Promise.all([
        uploadRaw(sb, 'firmas', d.signature, 'png', 'image/png'),
        uploadPhoto(sb, 'entregas', d.photo, 1280),
      ]);
      const { data, error } = await sb.rpc('registrar_entrega', {
        p_persona: s.worker.id, p_pin: s.pin, p_trabajador: d.employee_id, p_items: d.items,
        p_firma: firma, p_foto: foto, p_nota: d.note ?? null,
      });
      if (error) throw friendly(error);
      return data as Delivery;
    },
    async listDeliveries(f = {}) {
      let q = sb.from('entregas_detalle').select('*').order('created_at', { ascending: false }).limit(f.limit ?? 1000);
      if (f.from) q = q.gte('created_at', f.from);
      if (f.to) q = q.lt('created_at', f.to);
      if (f.employee_id) q = q.eq('employee_id', f.employee_id);
      const { data, error } = await q;
      if (error) throw friendly(error);
      return data as Delivery[];
    },
  };
}
