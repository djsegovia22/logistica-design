// Textos de los avisos: resumen del día y alerta de stock bajo.
// La misma lógica está en supabase/functions/avisos (el bot que los envía solo).
import type { Delivery, Movement, Product } from './data';

const n = (x: number) => new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format(x);

export function lowStock(products: Product[]) {
  const act = products.filter((p) => p.active);
  return {
    zero: act.filter((p) => p.stock <= 0),
    low: act.filter((p) => p.stock > 0 && p.stock <= p.min_stock),
  };
}

export function dailySummary(day: Date, moves: Movement[], deliveries: Delivery[], products: Product[]) {
  const start = new Date(day); start.setHours(0, 0, 0, 0);
  const end = new Date(start); end.setDate(end.getDate() + 1);
  const inDay = (iso: string) => { const t = new Date(iso); return t >= start && t < end; };
  const dels = deliveries.filter((d) => inDay(d.created_at));
  const ms = moves.filter((m) => inDay(m.created_at) && !/^(Entrega EPP|Carga inicial)/.test(m.note ?? ''));
  const ins = ms.filter((m) => m.type === 'in');
  const outs = ms.filter((m) => m.type === 'out');
  const adj = ms.filter((m) => m.type === 'adjust');
  const { zero, low } = lowStock(products);
  const fecha = start.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });

  const L: string[] = [];
  L.push(`*DESIGN · Resumen de bodega*`);
  L.push(`${fecha.charAt(0).toUpperCase()}${fecha.slice(1)}`);
  L.push('');
  L.push(`🦺 *Entregas de EPP: ${dels.length}*`);
  dels.forEach((d) => L.push(`• N° ${d.folio} ${d.employee_name}: ${d.items.map((i) => (i.size ? `${(i.name.replace(/\s+(talla\s+\S+|n°\s*\d+)$/i, ''))} (${i.size})` : i.name)).join(', ')}`));
  L.push('');
  L.push(`⬇️ *Entradas: ${ins.length}*`);
  ins.forEach((m) => L.push(`• ${n(m.qty)} ${m.unit} ${m.product_name} (${m.worker_name})`));
  L.push(`⬆️ *Salidas: ${outs.length}*`);
  outs.forEach((m) => L.push(`• ${n(m.qty)} ${m.unit} ${m.product_name} (${m.worker_name})${m.over_stock ? ' ⚠️ más de lo registrado' : ''}`));
  if (adj.length) {
    L.push(`✏️ *Ajustes: ${adj.length}*`);
    adj.forEach((m) => L.push(`• ${m.product_name}: ${m.qty > 0 ? '+' : ''}${n(m.qty)} → quedó ${n(m.stock_after)}`));
  }
  L.push('');
  if (!zero.length && !low.length) L.push('✅ Todo el stock está sobre el mínimo.');
  if (zero.length) { L.push(`🔴 *Sin stock (${zero.length})*`); zero.forEach((p) => L.push(`• ${p.name}`)); }
  if (low.length) { L.push(`🟠 *Bajo el mínimo (${low.length})*`); low.forEach((p) => L.push(`• ${p.name}: quedan ${n(p.stock)} (mín. ${n(p.min_stock)})`)); }
  return L.join('\n');
}

export function alertText(products: Product[]) {
  const L = ['*DESIGN · Alerta de stock* ⚠️'];
  products.forEach((p) => L.push(p.stock <= 0 ? `🔴 Sin stock: ${p.name}` : `🟠 Queda poco: ${p.name} (quedan ${n(p.stock)}, mín. ${n(p.min_stock)})`));
  L.push('', 'Hay que reponer.');
  return L.join('\n');
}

export const waLink = (phone: string, text: string) => `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
export const mailLink = (emails: string[], subject: string, text: string) =>
  `mailto:${emails.join(',')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text.replace(/\*/g, ''))}`;
