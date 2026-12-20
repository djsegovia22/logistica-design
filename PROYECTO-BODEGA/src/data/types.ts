export type Role = 'bodeguero' | 'admin';
export type MoveType = 'in' | 'out' | 'adjust';

export interface Worker {
  id: string;
  name: string;
  role: Role;
  active: boolean;
  phone?: string | null; // celular (9 dígitos): con esto + el PIN entra a la app
}

export interface Product {
  id: string;
  name: string;
  code: string | null; // código de barras o código interno
  unit: string; // "un", "kg", "caja", "m"...
  category: string | null;
  family: string | null; // tipo de EPP sin la talla, ej. "Overol piloto popelina azul"
  size: string | null; // talla o número, ej. "M" o "42"
  min_stock: number;
  stock: number;
  photo_url: string | null;
  active: boolean;
}

export interface Movement {
  id: string;
  type: MoveType;
  product_id: string;
  product_name: string;
  unit: string;
  qty: number; // siempre positivo; para 'adjust' es la diferencia con signo
  stock_after: number;
  worker_id: string;
  worker_name: string;
  note: string | null;
  photo_url: string | null;
  over_stock: boolean; // salida mayor a lo que había registrado
  created_at: string;
}

export interface NewMovement {
  type: 'in' | 'out';
  product_id: string;
  qty: number;
  note?: string;
  photo?: Blob | null;
}

export interface MovementFilter {
  from?: string; // ISO
  to?: string; // ISO
  product_id?: string;
  worker_id?: string;
  limit?: number;
}

/** Trabajador que recibe EPP (no necesita usar la app). */
export interface Employee {
  id: string;
  name: string;
  rut: string | null;
  cargo: string | null;
  active: boolean;
}

export interface DeliveryItem {
  product_id: string;
  name: string;
  size: string | null;
  unit: string;
  qty: number;
  over_stock: boolean;
}

export interface Delivery {
  id: string;
  folio: number;
  employee_id: string;
  employee_name: string;
  employee_rut: string | null;
  employee_cargo: string | null;
  items: DeliveryItem[];
  signature_url: string | null;
  photo_url: string | null;
  worker_id: string;
  worker_name: string;
  note: string | null;
  created_at: string;
}

export interface NewDelivery {
  employee_id: string;
  items: { product_id: string; qty: number }[];
  signature: Blob;
  photo: Blob;
  note?: string;
}

/** A quién y cuándo avisar (resumen diario y alertas de stock). */
export interface NotifyConfig {
  whatsapp: string[]; // números con código de país, ej. +56912345678
  emails: string[];
  daily_on: boolean;
  daily_hour: string; // "19:00" hora de Chile
  alerts_on: boolean;
}
export const DEFAULT_CONFIG: NotifyConfig = { whatsapp: [], emails: [], daily_on: true, daily_hour: '19:00', alerts_on: true };

export interface Session {
  worker: Worker;
  pin: string; // se guarda solo en memoria para firmar cada movimiento
}

export interface Store {
  mode: 'demo' | 'supabase';
  /** Entrar con celular + PIN (sin correo y sin activar equipos). */
  loginPhone(phone: string, pin: string): Promise<Worker>;
  logout(): Promise<void>;

  listWorkers(includeInactive?: boolean): Promise<Worker[]>;

  listProducts(includeInactive?: boolean): Promise<Product[]>;
  createMovement(session: Session, m: NewMovement): Promise<Movement>;
  listMovements(f?: MovementFilter): Promise<Movement[]>;

  // Administración
  saveProduct(p: Partial<Product> & { name: string }, photo?: Blob | null): Promise<Product>;
  adjustStock(session: Session | null, productId: string, newStock: number, note: string): Promise<void>;
  saveWorker(w: Partial<Worker> & { name: string }, pin?: string): Promise<Worker>;
  resolvePhotos(urls: string[]): Promise<Record<string, string>>;

  getConfig(): Promise<NotifyConfig>;
  saveConfig(c: NotifyConfig): Promise<void>;

  // EPP
  listEmployees(includeInactive?: boolean): Promise<Employee[]>;
  saveEmployee(e: Partial<Employee> & { name: string }): Promise<Employee>;
  createDelivery(session: Session, d: NewDelivery): Promise<Delivery>;
  listDeliveries(f?: { from?: string; to?: string; employee_id?: string; limit?: number }): Promise<Delivery[]>;
}
