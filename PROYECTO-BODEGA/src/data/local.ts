// MODO DEMO: todo se guarda en este navegador. Sirve para probar la app sin servidor.
import type { NotifyConfig, Delivery, Employee, Movement, MovementFilter, NewMovement, Product, Session, Store, Worker } from './types';
import { blobToDataUrl, compressImage } from './image';
import { DEFAULT_CONFIG } from './types';
import { normPhone } from './phone';
import { demoEmployees, demoProducts, demoWorkers } from './seed';

const KEY = 'design-bodega-demo-v5';

interface DB {
  workers: (Worker & { pin: string })[];
  products: Product[];
  movements: Movement[];
  employees: Employee[];
  deliveries: Delivery[];
  folio: number;
  config?: NotifyConfig;
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

function seed(): DB {
  const workers = demoWorkers.map((w) => ({ ...w, id: uid() }));
  const products: Product[] = demoProducts.map((p) => ({ ...p, id: uid(), photo_url: null, active: true }));
  const employees: Employee[] = demoEmployees.map((e) => ({ ...e, id: uid() }));
  const t = new Date(Date.now() - 60 * 60e3).toISOString();
  const movements: Movement[] = products.map((p) => ({
    id: uid(), type: 'adjust', product_id: p.id, product_name: p.name, unit: p.unit, qty: p.stock, stock_after: p.stock,
    worker_id: 'admin', worker_name: 'Administrador', note: 'Carga inicial desde planilla Control de Stock EPP',
    photo_url: null, over_stock: false, created_at: t,
  }));
  return { workers, products, movements, employees, deliveries: [], folio: 0 };
}

function load(): DB {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* sin almacenamiento: seguimos en memoria */ }
  const db = seed();
  save(db);
  return db;
}
let memo: DB | null = null;
function db(): DB {
  return (memo ??= load());
}
function save(d: DB) {
  memo = d;
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    // lleno (fotos): botamos las fotos más antiguas y reintentamos
    const withPhoto = d.movements.filter((m) => m.photo_url);
    const oldDelivery = [...d.deliveries].reverse().find((x) => x.photo_url);
    if (withPhoto.length) {
      withPhoto[withPhoto.length - 1].photo_url = null;
      save(d);
    } else if (oldDelivery) {
      oldDelivery.photo_url = null;
      save(d);
    }
  }
}
const strip = ({ pin: _p, ...w }: Worker & { pin: string }): Worker => w;
const delay = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 120));

export const localStore: Store = {
  mode: 'demo',
  async loginPhone(phone, pin) {
    const cel = normPhone(phone);
    const w = db().workers.find((x) => x.active && normPhone(x.phone ?? '') === cel);
    if (!w || w.pin !== pin) throw new Error('Número o PIN incorrecto');
    return delay(strip(w));
  },
  async logout() {},

  async listWorkers(includeInactive) {
    return delay(db().workers.filter((w) => includeInactive || w.active).map(strip));
  },
  async listProducts(includeInactive) {
    return delay(db().products.filter((p) => includeInactive || p.active));
  },
  async createMovement(s: Session, m: NewMovement) {
    const d = db();
    const w = d.workers.find((x) => x.id === s.worker.id);
    if (!w || w.pin !== s.pin) throw new Error('Sesión vencida, vuelve a entrar');
    const p = d.products.find((x) => x.id === m.product_id);
    if (!p) throw new Error('Producto no encontrado');
    if (!(m.qty > 0)) throw new Error('Cantidad inválida');
    const over = m.type === 'out' && m.qty > p.stock;
    p.stock = m.type === 'in' ? p.stock + m.qty : p.stock - m.qty;
    const photo = m.photo ? await blobToDataUrl(await compressImage(m.photo, 640, 0.6)) : null;
    const mv: Movement = {
      id: uid(), type: m.type, product_id: p.id, product_name: p.name, unit: p.unit, qty: m.qty,
      stock_after: p.stock, worker_id: w.id, worker_name: w.name, note: m.note?.trim() || null,
      photo_url: photo, over_stock: over, created_at: new Date().toISOString(),
    };
    d.movements.unshift(mv);
    save(d);
    return delay(mv);
  },
  async listMovements(f: MovementFilter = {}) {
    let list = db().movements;
    if (f.from) list = list.filter((m) => m.created_at >= f.from!);
    if (f.to) list = list.filter((m) => m.created_at < f.to!);
    if (f.product_id) list = list.filter((m) => m.product_id === f.product_id);
    if (f.worker_id) list = list.filter((m) => m.worker_id === f.worker_id);
    return delay(list.slice(0, f.limit ?? 1000));
  },
  async saveProduct(p, photo) {
    const d = db();
    const photo_url = photo ? await blobToDataUrl(await compressImage(photo, 480, 0.7)) : undefined;
    let row = p.id ? d.products.find((x) => x.id === p.id) : undefined;
    if (row) {
      const { stock: _ignored, ...rest } = p; // el stock solo cambia con movimientos o ajustes
      Object.assign(row, rest, photo_url ? { photo_url } : {});
    } else {
      row = {
        id: uid(), name: p.name, code: p.code ?? null, unit: p.unit ?? 'un', category: p.category ?? null,
        family: p.family ?? null, size: p.size ?? null,
        min_stock: p.min_stock ?? 0, stock: 0, photo_url: photo_url ?? null, active: true,
      };
      d.products.push(row);
    }
    save(d);
    return delay(row);
  },
  async adjustStock(s, productId, newStock, note) {
    const d = db();
    const p = d.products.find((x) => x.id === productId)!;
    const diff = newStock - p.stock;
    if (diff === 0) return;
    p.stock = newStock;
    const w = s?.worker ?? { id: 'admin', name: 'Administrador' };
    d.movements.unshift({
      id: uid(), type: 'adjust', product_id: p.id, product_name: p.name, unit: p.unit, qty: diff,
      stock_after: newStock, worker_id: w.id, worker_name: w.name, note: note || 'Ajuste de inventario',
      photo_url: null, over_stock: false, created_at: new Date().toISOString(),
    });
    save(d);
  },
  async saveWorker(w, pin) {
    const d = db();
    let row = w.id ? d.workers.find((x) => x.id === w.id) : undefined;
    const phone = w.phone ? normPhone(w.phone) : row?.phone ?? null;
    if (!phone || !/^9\d{8}$/.test(phone)) throw new Error('El celular debe tener 9 números y empezar con 9');
    if (d.workers.some((x) => x.id !== row?.id && normPhone(x.phone ?? '') === phone)) throw new Error('Ese celular ya es de otro usuario');
    if (row) {
      Object.assign(row, w, { phone }, pin ? { pin } : {});
    } else {
      if (!pin) throw new Error('Falta el PIN');
      row = { id: uid(), name: w.name, role: w.role ?? 'bodeguero', active: true, phone, pin };
      d.workers.push(row);
    }
    save(d);
    return strip(row);
  },
  async resolvePhotos(urls) {
    return Object.fromEntries(urls.map((u) => [u, u]));
  },

  async getConfig() {
    return delay({ ...DEFAULT_CONFIG, ...(db().config ?? {}) });
  },
  async saveConfig(c) {
    const d = db();
    d.config = c;
    save(d);
  },
  async listEmployees(includeInactive) {
    return delay(db().employees.filter((e) => includeInactive || e.active).sort((a, b) => a.name.localeCompare(b.name)));
  },
  async saveEmployee(e) {
    const d = db();
    let row = e.id ? d.employees.find((x) => x.id === e.id) : undefined;
    if (row) Object.assign(row, e);
    else {
      row = { id: uid(), name: e.name, rut: e.rut ?? null, cargo: e.cargo ?? null, active: true };
      d.employees.push(row);
    }
    save(d);
    return delay(row);
  },
  async createDelivery(s, nd) {
    const d = db();
    const w = d.workers.find((x) => x.id === s.worker.id);
    if (!w || w.pin !== s.pin) throw new Error('Sesión vencida, vuelve a entrar');
    const emp = d.employees.find((x) => x.id === nd.employee_id);
    if (!emp) throw new Error('Trabajador no encontrado');
    if (!nd.items.length) throw new Error('No hay EPP en la entrega');
    const folio = ++d.folio;
    const now = new Date().toISOString();
    const items = nd.items.map((it) => {
      const p = d.products.find((x) => x.id === it.product_id);
      if (!p) throw new Error('EPP no encontrado');
      const over = it.qty > p.stock;
      p.stock -= it.qty;
      d.movements.unshift({
        id: uid(), type: 'out', product_id: p.id, product_name: p.name, unit: p.unit, qty: it.qty, stock_after: p.stock,
        worker_id: w.id, worker_name: w.name, note: `Entrega EPP N° ${folio} a ${emp.name}`, photo_url: null, over_stock: over, created_at: now,
      });
      return { product_id: p.id, name: p.name, size: p.size, unit: p.unit, qty: it.qty, over_stock: over };
    });
    const del: Delivery = {
      id: uid(), folio, employee_id: emp.id, employee_name: emp.name, employee_rut: emp.rut, employee_cargo: emp.cargo, items,
      signature_url: await blobToDataUrl(nd.signature),
      photo_url: await blobToDataUrl(await compressImage(nd.photo, 900, 0.7)),
      worker_id: w.id, worker_name: w.name, note: nd.note?.trim() || null, created_at: now,
    };
    d.deliveries.unshift(del);
    save(d);
    return delay(del);
  },
  async listDeliveries(f = {}) {
    let list = db().deliveries;
    if (f.from) list = list.filter((m) => m.created_at >= f.from!);
    if (f.to) list = list.filter((m) => m.created_at < f.to!);
    if (f.employee_id) list = list.filter((m) => m.employee_id === f.employee_id);
    return delay(list.slice(0, f.limit ?? 1000));
  },
};

export function resetDemo() {
  try { localStorage.removeItem(KEY); } catch { /* nada */ }
  memo = null;
}
