// Bot de avisos de DESIGN Bodega (Supabase Edge Function, Deno).
// Se llama cada 5 minutos desde pg_cron (ver supabase/schema.sql, sección AVISOS).
//  - Alerta inmediata cuando un producto queda bajo el mínimo o sin stock.
//  - Resumen del día a la hora configurada (hora de Chile).
// Envía por correo (Resend) y por WhatsApp (WhatsApp Cloud API de Meta, con una plantilla aprobada).
//
// Secretos (Supabase > Edge Functions > Secrets):
//   RESEND_API_KEY, MAIL_FROM            ej. "DESIGN Bodega <avisos@tuempresa.cl>"
//   WA_TOKEN, WA_PHONE_ID                 token y "Phone number ID" de WhatsApp Cloud API
//   WA_TEMPLATE (opcional, por defecto "aviso_bodega"), WA_LANG (por defecto "es")
//   CRON_SECRET                           clave compartida con el cron para que nadie más lo llame
import { createClient } from 'npm:@supabase/supabase-js@2.84.0';

const TZ = 'America/Santiago';
const env = (k: string) => Deno.env.get(k) ?? '';
const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));
const n = (x: number) => new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format(x);

type P = { id: string; name: string; stock: number; min_stock: number; active: boolean };

function chileNow() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hm: `${parts.hour}:${parts.minute}` };
}
/** Inicio del día de hoy en Chile, como instante UTC. */
function chileDayStart(date: string) {
  for (const off of ['-03:00', '-04:00']) {
    const d = new Date(`${date}T00:00:00${off}`);
    if (new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(d) === '00') return d;
  }
  return new Date(`${date}T00:00:00-03:00`);
}

function alertText(ps: P[]) {
  const L = ['*DESIGN · Alerta de stock* ⚠️'];
  ps.forEach((p) => L.push(p.stock <= 0 ? `🔴 Sin stock: ${p.name}` : `🟠 Queda poco: ${p.name} (quedan ${n(p.stock)}, mín. ${n(p.min_stock)})`));
  L.push('', 'Hay que reponer.');
  return L.join('\n');
}

async function dailyText(date: string) {
  const from = chileDayStart(date).toISOString();
  const to = new Date(chileDayStart(date).getTime() + 26 * 3600e3).toISOString();
  const [{ data: dels }, { data: moves }, { data: prods }] = await Promise.all([
    sb.from('entregas_detalle').select('*').gte('created_at', from).lt('created_at', to).order('folio'),
    sb.from('movimientos_detalle').select('*').gte('created_at', from).lt('created_at', to).order('created_at'),
    sb.from('productos').select('id,name,stock,min_stock,active').eq('active', true).order('name'),
  ]);
  const sameDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso)) === date;
  const ds = (dels ?? []).filter((d) => sameDay(d.created_at));
  const ms = (moves ?? []).filter((m) => sameDay(m.created_at) && !/^(Entrega EPP|Carga inicial)/.test(m.note ?? ''));
  const ps = (prods ?? []) as P[];
  const zero = ps.filter((p) => p.stock <= 0), low = ps.filter((p) => p.stock > 0 && p.stock <= p.min_stock);
  const fecha = new Date(`${date}T12:00:00-03:00`).toLocaleDateString('es-CL', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
  const L: string[] = ['*DESIGN · Resumen de bodega*', fecha.charAt(0).toUpperCase() + fecha.slice(1), ''];
  L.push(`🦺 *Entregas de EPP: ${ds.length}*`);
  ds.forEach((d) => L.push(`• N° ${d.folio} ${d.employee_name}: ${(d.items as { name: string; size: string | null }[]).map((i) => (i.size ? `${i.name.replace(/\s+(talla\s+\S+|n°\s*\d+)$/i, '')} (${i.size})` : i.name)).join(', ')}`));
  L.push('');
  const ins = ms.filter((m) => m.type === 'in'), outs = ms.filter((m) => m.type === 'out'), adj = ms.filter((m) => m.type === 'adjust');
  L.push(`⬇️ *Entradas: ${ins.length}*`);
  ins.forEach((m) => L.push(`• ${n(m.qty)} ${m.unit} ${m.product_name} (${m.worker_name})`));
  L.push(`⬆️ *Salidas: ${outs.length}*`);
  outs.forEach((m) => L.push(`• ${n(m.qty)} ${m.unit} ${m.product_name} (${m.worker_name})${m.over_stock ? ' ⚠️ más de lo registrado' : ''}`));
  if (adj.length) { L.push(`✏️ *Ajustes: ${adj.length}*`); adj.forEach((m) => L.push(`• ${m.product_name}: ${m.qty > 0 ? '+' : ''}${n(m.qty)} → quedó ${n(m.stock_after)}`)); }
  L.push('');
  if (!zero.length && !low.length) L.push('✅ Todo el stock está sobre el mínimo.');
  if (zero.length) { L.push(`🔴 *Sin stock (${zero.length})*`); zero.forEach((p) => L.push(`• ${p.name}`)); }
  if (low.length) { L.push(`🟠 *Bajo el mínimo (${low.length})*`); low.forEach((p) => L.push(`• ${p.name}: quedan ${n(p.stock)} (mín. ${n(p.min_stock)})`)); }
  return L.join('\n');
}

async function sendEmail(to: string[], subject: string, text: string) {
  if (!to.length || !env('RESEND_API_KEY')) return 'correo: sin configurar';
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#2b2b2b">
    <div style="background:#2b2b2b;color:#fff;padding:14px 18px;border-bottom:3px solid #fab31b;font-weight:bold;letter-spacing:3px">DESIGN</div>
    <div style="padding:16px 18px;white-space:pre-wrap">${text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!)).replace(/\*(.+?)\*/g, '<b>$1</b>')}</div></div>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env('MAIL_FROM'), to, subject, text: text.replace(/\*/g, ''), html }),
  });
  return `correo: ${r.status}`;
}

// WhatsApp exige una plantilla aprobada para mensajes iniciados por la empresa.
// Plantilla sugerida "aviso_bodega" (categoría Utilidad), cuerpo: "{{1}}". Las variables no admiten saltos de línea,
// por eso el texto se envía en una sola línea separada por " | ".
async function sendWhatsApp(to: string[], text: string) {
  if (!to.length || !env('WA_TOKEN') || !env('WA_PHONE_ID')) return 'whatsapp: sin configurar';
  const flat = text.replace(/\*/g, '').split('\n').map((l) => l.trim()).filter(Boolean).join(' | ').replace(/\s{4,}/g, ' ').slice(0, 1000);
  const out: string[] = [];
  for (const phone of to) {
    const r = await fetch(`https://graph.facebook.com/v21.0/${env('WA_PHONE_ID')}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env('WA_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: phone.replace(/\D/g, ''), type: 'template',
        template: { name: env('WA_TEMPLATE') || 'aviso_bodega', language: { code: env('WA_LANG') || 'es' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: flat }] }] },
      }),
    });
    out.push(`${phone}: ${r.status}`);
  }
  return `whatsapp: ${out.join(', ')}`;
}

Deno.serve(async (req) => {
  if (env('CRON_SECRET') && req.headers.get('x-cron-secret') !== env('CRON_SECRET')) return new Response('no autorizado', { status: 401 });
  const body = await req.json().catch(() => ({}));
  const { data: cfg } = await sb.from('config_avisos').select('*').eq('id', 1).maybeSingle();
  if (!cfg) return Response.json({ ok: true, nota: 'sin configuración' });
  const log: string[] = [];
  const now = chileNow();

  // 1) Alertas pendientes
  if (cfg.alerts_on) {
    const { data: pend } = await sb.from('avisos_pendientes').select('id, product_id').is('sent_at', null);
    if (pend?.length) {
      const ids = [...new Set(pend.map((p) => p.product_id))];
      const { data: ps } = await sb.from('productos').select('id,name,stock,min_stock,active').in('id', ids);
      const still = ((ps ?? []) as P[]).filter((p) => p.active && p.stock <= p.min_stock); // si ya se repuso, no avisa
      if (still.length) {
        const t = alertText(still);
        log.push(await sendEmail(cfg.emails ?? [], 'DESIGN · Alerta de stock', t), await sendWhatsApp(cfg.whatsapp ?? [], t));
      }
      await sb.from('avisos_pendientes').update({ sent_at: new Date().toISOString() }).in('id', pend.map((p) => p.id));
    }
  }

  // 2) Resumen diario (o forzado con {"modo":"resumen"})
  const force = body?.modo === 'resumen';
  if (force || (cfg.daily_on && now.hm >= (cfg.daily_hour ?? '19:00') && cfg.last_daily !== now.date)) {
    const t = await dailyText(now.date);
    log.push(await sendEmail(cfg.emails ?? [], `DESIGN · Resumen de bodega ${now.date}`, t), await sendWhatsApp(cfg.whatsapp ?? [], t));
    if (!force) await sb.from('config_avisos').update({ last_daily: now.date }).eq('id', 1);
  }
  return Response.json({ ok: true, hora_chile: now, log });
});
