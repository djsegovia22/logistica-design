// Servidor de "Seguimiento de Compras Design". Sin dependencias: requiere Node 18 o superior.
// config.json: APPS_SCRIPT_URL, CLAVE, PUERTO.  usuarios.json: cuentas con contraseña cifrada (scrypt).
// Crear o cambiar una cuenta:  node usuario.js correo@dsg.cl "Contraseña" "Nombre Apellido" ROL
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const dir = f => path.join(__dirname, f);
const cfg = JSON.parse(fs.readFileSync(dir('config.json'), 'utf8'));
const PUERTO = cfg.PUERTO || 8080;
const usuarios = () => JSON.parse(fs.readFileSync(dir('usuarios.json'), 'utf8'));
// Sesiones guardadas en datos/sesiones.json (solo el hash del token), así sobreviven a reinicios del servidor
const ARCH_SES = path.join(__dirname, 'datos', 'sesiones.json');
const hashT = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const sesiones = new Map((() => { try { return Object.entries(JSON.parse(fs.readFileSync(ARCH_SES, 'utf8'))).filter(([, s]) => s.vence > Date.now()); } catch { return []; } })());
const guardarSes = () => { try { fs.mkdirSync(path.dirname(ARCH_SES), { recursive: true }); fs.writeFileSync(ARCH_SES, JSON.stringify(Object.fromEntries(sesiones))); } catch (e) { console.error('sesiones:', e.message); } };
const intentos = new Map();          // ip -> {n, hasta}
const cache = new Map();             // hoja -> {t, body, status}
const DURACION = 180 * 24 * 3600 * 1000;   // la sesión queda guardada 180 días en el teléfono

// Roles: NORMAL (consulta y crea pedidos), SUPERVISOR (registra y mueve pedidos, prioriza), GERENCIA y ADMINISTRADOR (todo, incluida la pestaña Usuarios)
const ROLES = ['NORMAL', 'SUPERVISOR', 'GERENCIA', 'ADMINISTRADOR'];
const rolDe = r => { r = String(r || '').toUpperCase(); return r === 'USUARIO' ? 'NORMAL' : ROLES.includes(r) ? r : 'NORMAL'; };
const PERMISOS = {
  pedir: ['NORMAL', 'SUPERVISOR', 'GERENCIA', 'ADMINISTRADOR'],   // crear pedidos nuevos
  editar: ['SUPERVISOR', 'GERENCIA', 'ADMINISTRADOR'],          // registrar pedidos, cambiar pasos, PM/OC y solicitantes
  priorizar: ['SUPERVISOR', 'GERENCIA', 'ADMINISTRADOR'],
  contactos: ['SUPERVISOR', 'GERENCIA', 'ADMINISTRADOR'],       // ver teléfonos y links personales
  usuarios: ['GERENCIA', 'ADMINISTRADOR'], resumen: ['GERENCIA', 'ADMINISTRADOR'] };
const total = s => s.rol === 'ADMINISTRADOR' || s.rol === 'GERENCIA';   // ven todos los centros
const puede = (s, a) => PERMISOS[a].includes(s.rol);
const cifrar = clave => { const sal = crypto.randomBytes(16).toString('hex'); return { sal, hash: crypto.scryptSync(String(clave), sal, 64).toString('hex') }; };
function verificar(correo, clave) {
  const u = usuarios().find(x => x.correo.toLowerCase() === String(correo || '').trim().toLowerCase());
  if (!u) { crypto.scryptSync('x', 'y', 64); return null; }
  const h = crypto.scryptSync(String(clave || ''), u.sal, 64);
  return crypto.timingSafeEqual(h, Buffer.from(u.hash, 'hex')) && !u.inactivo ? u : null;
}
function cookies(req) { return Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0])); }
function sesion(req) {
  const t = cookies(req).sesion, s = t && sesiones.get(hashT(t));
  if (!s) return null;
  if (s.vence < Date.now()) { sesiones.delete(hashT(t)); guardarSes(); return null; }
  const u = usuarios().find(u => u.correo === s.correo && (!s.h || u.hash.startsWith(s.h)));
  if (!u || u.inactivo) return null;   // cuenta borrada, desactivada o con contraseña cambiada: hay que entrar de nuevo
  return { ...s, nombre: u.nombre, rol: rolDe(u.rol), centros: u.centros || [] };   // el rol se lee al momento: un cambio aplica de inmediato
}
// Si la petición llega por el link fijo (pages.dev), la IP real del usuario viene en x-ip-cliente, firmada con CLAVE_ENLACE
const porEnlace = req => !!cfg.CLAVE_ENLACE && req.headers['x-clave-enlace'] === cfg.CLAVE_ENLACE;
const ip = req => ((porEnlace(req) && req.headers['x-ip-cliente']) || req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
const seguro = req => req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-ray'];
function json(res, status, obj, extra = {}) { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra }); res.end(JSON.stringify(obj)); }
function pagina(res, f) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' }); res.end(fs.readFileSync(dir(f))); }
function leerCuerpo(req) { return new Promise(ok => { let b = ''; req.on('data', d => { b += d; if (b.length > 10000) req.destroy(); }); req.on('end', () => { try { const v = JSON.parse(b); ok(v && typeof v === 'object' && !Array.isArray(v) ? v : {}); } catch { ok({}); } }); req.on('error', () => ok({})); }); }


// ---------- Seguimiento para solicitantes (link personal) ----------
const DATA = dir('datos'); if (!fs.existsSync(DATA)) fs.mkdirSync(DATA);
const leerJ = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return d; } };
const guardarJ = (f, v) => fs.writeFileSync(path.join(DATA, f), JSON.stringify(v, null, 2) + '\n');
const MESES = ['ENE','FEB','MAR','ABR','MAY','JUN','JUL','AGO','SEP','OCT','NOV','DIC'];
const PASOS = ['Pedido recibido','En aprobación','En compras','OC en aprobación','OC aprobada','En retiro','Retirado'];
const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
const hoy = () => new Date();
const fmtF = d => d ? d.toLocaleDateString('es-CL', { day: 'numeric', month: 'short' }) : '';
function fecha(s) { s = String(s || '').trim(); let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return new Date(+m[3], +m[2] - 1, +m[1]); m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return new Date(+m[1], +m[2] - 1, +m[3]); return null; }
function diasHab(desde) { if (!desde) return null; let n = 0; const d = new Date(desde), h = hoy(); while (d < h) { d.setDate(d.getDate() + 1); const w = d.getDay(); if (w && w !== 6) n++; } return Math.max(0, n - 1); }

async function hoja(nombre) {
  const c = cache.get(nombre);
  if (c && Date.now() - c.t < 60000) { if (c.status === 502) throw new Error('planilla (error reciente)'); return c.status === 200 ? JSON.parse(c.body).values : []; }
  const r = await fetch(`${cfg.APPS_SCRIPT_URL}?hoja=${encodeURIComponent(nombre)}&clave=${encodeURIComponent(cfg.CLAVE)}`, { redirect: 'follow' });
  const j = await r.json();
  const status = j.error === 'no_hoja' ? 404 : j.error ? 502 : 200;
  cache.set(nombre, { t: Date.now(), body: JSON.stringify(j.error ? { error: j.error } : { values: j.values }), status });
  if (status === 502) throw new Error(j.error);
  return status === 200 ? j.values : [];
}
// Fila de la planilla de retiros -> paso del recorrido (4 OC aprobada, 5 En retiro, 6 Retirado)
function deRetiro(r) {
  const g = i => String(r[i] ?? '').trim(); if (!g(0)) return null;
  const ret = g(13).toLowerCase(), bod = g(15).toUpperCase() === 'TRUE';
  if (ret.includes('nulo')) return null;
  let paso = 4; if (ret.includes('en retiro') || ret.includes('sin retiro')) paso = 5; if (ret === 'retirado' || ret.includes('parcial') || bod) paso = 6;
  const ap = fecha(g(7)) || fecha(g(6));
  return { oc: g(0), desc: g(1).replace(/^RT\s*-\s*/i, '').replace(/\s+/g, ' '), obra: g(2), solicitante: g(5), paso, parcial: ret.includes('parcial'), bodega: bod,
    retiro: [g(17), g(18)].filter((v, i, a) => v && a.indexOf(v) === i).join(' · '), aprobada: ap, dias: paso < 6 ? diasHab(ap) : null };
}
async function filasRetiro() {
  const d = hoy(), tabs = [0, 1].map(i => { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); return MESES[x.getMonth()] + ' ' + String(x.getFullYear()).slice(2); });
  const out = [], vistos = new Set(); // el mes actual manda si una OC aparece en dos pestañas
  for (const t of tabs) { for (const r of await hoja(t)) { const f = deRetiro(r); if (f && !vistos.has(norm(f.oc))) { vistos.add(norm(f.oc)); out.push(f); } } }
  return out;
}
// Pedidos con N° de OC: el paso se adelanta solo según la planilla de retiros (OC aprobada, En retiro, Retirado)
async function conPlanilla(lista) {
  if (!lista.some(p => p.oc)) return lista;
  let ret; try { ret = await filasRetiro(); } catch (e) { console.error('retiros:', e.message); return lista; }
  const porOC = new Map(ret.map(f => [norm(f.oc), f]));
  return lista.map(p => { const f = p.oc && porOC.get(norm(p.oc)); if (!f) return p;
    return { ...p, paso: Math.max(f.paso, p.paso), planilla: { paso: f.paso, parcial: f.parcial, bodega: f.bodega, retiro: f.retiro } }; });
}
// Lo que ve el solicitante: sin montos, RUT ni proveedor
async function pedidosDe(sol) {
  const alias = [sol.nombre, ...(sol.alias || [])].map(norm).filter(Boolean);
  let ret = [], sinPlanilla = false; try { ret = await filasRetiro(); } catch (e) { sinPlanilla = true; console.error('retiros:', e.message); }
  const porOC = new Map(ret.map(f => [norm(f.oc), f]));
  const directos = leerJ('pedidos.json', []).filter(p => p.solicitante === sol.id);
  const usados = new Set();
  const lista = directos.map(p => {
    const f = p.oc && porOC.get(norm(p.oc)); if (f) usados.add(norm(p.oc));
    const paso = f ? Math.max(f.paso, p.paso) : p.paso;
    const fechas = (p.historial || []).reduce((o, h) => (o[h.paso] = h.fecha, o), {});
    if (f && f.aprobada) fechas[4] = fechas[4] || f.aprobada.toISOString();
    return { id: p.id, pm: p.pm || '', oc: p.oc || '', desc: p.desc, obra: p.obra || (f && f.obra) || '', canal: p.canal, paso, parcial: !!(f && f.parcial),
      dias: f && paso === f.paso ? f.dias : diasHab(fechas[paso] ? new Date(fechas[paso]) : null), retiro: f ? f.retiro : '',
      fechas: Object.fromEntries(Object.entries(fechas).map(([k, v]) => [k, fmtF(new Date(v))])) };
  });
  for (const f of ret) {
    if (usados.has(norm(f.oc)) || !alias.includes(norm(f.solicitante))) continue;
    lista.push({ id: f.oc, pm: '', oc: f.oc, desc: f.desc, obra: f.obra, canal: 'iConstruye', paso: f.paso, parcial: f.parcial, dias: f.dias, retiro: f.retiro, fechas: { 4: fmtF(f.aprobada) } });
  }
  lista.sort((a, b) => (a.paso === 6) - (b.paso === 6) || b.paso - a.paso);
  lista.sinPlanilla = sinPlanilla; return lista;
}
const token = () => crypto.randomBytes(18).toString('base64url');

// ---------- Centros de costo (columna C de la planilla) ----------
// Se identifican por su código: "3964A - MON - …" → 3964A; los equipos por su nombre completo: "EQUIPO SCRX90"
const codigoCentro = t => { const n = norm(t); const m = n.match(/^(\d{4}[A-Z]?)\b/); return m ? m[1] : n; };
async function listaCentros() {
  const d = hoy(), tabs = [0, 1].map(i => { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); return MESES[x.getMonth()] + ' ' + String(x.getFullYear()).slice(2); });
  const M = new Map();
  for (const t of tabs) { try { for (const r of await hoja(t)) { const c = String(r[2] || '').trim(); if (c && !M.has(codigoCentro(c))) M.set(codigoCentro(c), c.replace(/\s+/g, ' ')); } } catch {} }
  for (const p of leerJ('pedidos.json', [])) if (p.obra && !M.has(codigoCentro(p.obra))) M.set(codigoCentro(p.obra), p.obra);
  return [...M].map(([codigo, nombre]) => ({ codigo, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}
// Sin centros asignados (o ADMINISTRADOR) ve todo; con centros, solo lo suyo
const restringido = s => !total(s) && s.centros.length > 0;   // tiene centros asignados: sin contactos ni edición de solicitantes
const veCentro = (s, texto) => total(s) || !s.centros.length || s.centros.includes(codigoCentro(texto));

// ---------- Resumen diario por WhatsApp (Green-API) ----------
// config.json: GREEN_API_URL, GREEN_ID, GREEN_TOKEN, ADMIN_TELEFONO, RESUMEN_HORA ("18:00"), RESUMEN_DIAS ("1-5" = lunes a viernes)
let hostPublico = cfg.URL_PUBLICA || '';
// Solo se toma la dirección del túnel si la petición viene del propio PC (cloudflared) y es un link de trycloudflare; URL_PUBLICA manda si existe
const recordarHost = req => {
  if (cfg.URL_PUBLICA || !req.headers['cf-ray']) return;
  const local = /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || ''), h = String(req.headers.host || '').toLowerCase();
  if (local && /^[a-z0-9-]+\.trycloudflare\.com$/.test(h)) hostPublico = 'https://' + h;
};
const waListo = () => !!(cfg.GREEN_API_URL && cfg.GREEN_ID && cfg.GREEN_TOKEN);
const chatId = tel => { let d = String(tel || '').replace(/\D/g, ''); if (d.length === 9 && d[0] === '9') d = '56' + d; return d.length >= 10 ? d + '@c.us' : null; };
async function enviarWA(tel, texto) {
  const id = chatId(tel); if (!id) throw new Error('teléfono no válido');
  const r = await fetch(`${cfg.GREEN_API_URL.replace(/\/$/, '')}/waInstance${cfg.GREEN_ID}/sendMessage/${cfg.GREEN_TOKEN}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: id, message: texto }) });
  if (!r.ok) throw new Error('Green-API ' + r.status);
  return r.json();
}
const EMO = ['📝', '⏳', '🛒', '🖊️', '🧾', '🚚', '📦'];
async function armarResumen() {
  const sols = leerJ('solicitantes.json', []).filter(x => !x.inactivo);
  const antes = leerJ('resumen-estado.json', {}), ahora = {};
  const fecha = new Date().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Santiago' });
  const mensajes = [], general = { curso: 0, listos: 0, cambios: 0, atrasados: [] }; let fallo = false;
  for (const sol of sols) {
    const L = await pedidosDe(sol); if (L.sinPlanilla) fallo = true;
    const curso = L.filter(p => p.paso < 6);
    const cambio = p => antes[sol.id + '|' + p.id] != null && antes[sol.id + '|' + p.id] !== p.paso;
    const nuevosListos = L.filter(p => p.paso === 6 && (cambio(p) || antes[sol.id + '|' + p.id] == null && p.fechas && p.fechas[6]));
    L.forEach(p => ahora[sol.id + '|' + p.id] = p.paso);
    general.curso += curso.length; general.listos += nuevosListos.length; general.cambios += L.filter(cambio).length;
    curso.filter(p => p.dias > 5).forEach(p => general.atrasados.push(`${p.id} (${sol.nombre.split(' ')[0]}) · ${PASOS[p.paso]} · ${p.dias} días`));
    if (!curso.length && !nuevosListos.length) continue;   // sin nada que contar, no se le escribe
    const linea = p => `${EMO[p.paso]} *${p.id}* ${p.desc.slice(0, 60)}${p.desc.length > 60 ? '…' : ''}\n     ${PASOS[p.paso]}${cambio(p) ? ' 🆕' : ''}${p.dias > 5 && p.paso < 6 ? ` · ${p.dias} días` : ''}`;
    let t = `Hola ${sol.nombre.split(' ')[0]} 👋\nResumen de tus pedidos, ${fecha}:\n`;
    if (curso.length) t += `\n*En curso (${curso.length})*\n` + curso.slice(0, 12).map(linea).join('\n') + (curso.length > 12 ? `\n…y ${curso.length - 12} más` : '');
    if (nuevosListos.length) t += `\n\n*Listos para retirar en bodega (${nuevosListos.length})*\n` + nuevosListos.slice(0, 8).map(linea).join('\n');
    if (hostPublico) t += `\n\nVer detalle: ${hostPublico}/p/${sol.token}`;
    t += `\n\n🆕 = cambió desde el último resumen.\n_Adquisiciones Design_`;
    mensajes.push({ para: sol.nombre, telefono: sol.telefono || '', texto: t });
  }
  const P = leerJ('pedidos.json', []), hoyCL = d => new Date(d).toLocaleDateString('es-CL', { timeZone: 'America/Santiago' });
  const hoy = hoyCL(Date.now()), registrados = P.filter(p => hoyCL(p.creado) === hoy).length;
  let g = `📋 *Resumen de Adquisiciones* · ${fecha}\n\nPedidos en curso: *${general.curso}*\nRegistrados hoy: *${registrados}*\nCambiaron de estado: *${general.cambios}*\nListos para bodega: *${general.listos}*`;
  if (general.atrasados.length) g += `\n\n⚠️ *Atrasados (más de 5 días hábiles)*\n` + general.atrasados.slice(0, 15).map(x => '• ' + x).join('\n');
  g += `\n\nMensajes a solicitantes: ${mensajes.length}`;
  return { mensajes, general: { para: 'Administrador', telefono: cfg.ADMIN_TELEFONO || '', texto: g }, ahora, fallo };
}
async function enviarResumen(motivo, intento = 1) {
  const r = await armarResumen(), res = [];
  if (r.fallo && waListo()) {   // sin la planilla el resumen saldría incompleto: se reintenta y no se manda a los solicitantes
    console.error(new Date().toISOString(), 'Resumen', motivo, ': no se pudo leer la planilla (intento', intento + ')');
    if (intento < 3) { setTimeout(() => enviarResumen(motivo, intento + 1).catch(e => console.error('resumen:', e.message)), 15 * 60000); return { enviado: false, motivo: 'planilla', reintento: true }; }
    if (cfg.ADMIN_TELEFONO) await enviarWA(cfg.ADMIN_TELEFONO, '⚠️ Hoy no se envió el resumen diario: la app no pudo leer la planilla de retiros.').catch(() => {});
    return { enviado: false, motivo: 'planilla' };
  }
  if (!waListo()) { console.log(new Date().toISOString(), 'Resumen', motivo, ': WhatsApp sin configurar, no se envió.'); return { enviado: false, motivo: 'sin_config', ...r }; }
  for (const m of [...r.mensajes, r.general]) {
    if (!m.telefono) { res.push({ para: m.para, ok: false, error: 'sin teléfono' }); continue; }
    try { await enviarWA(m.telefono, m.texto); res.push({ para: m.para, ok: true }); } catch (e) { res.push({ para: m.para, ok: false, error: e.message }); }
    await new Promise(ok => setTimeout(ok, 1500));   // pausa entre mensajes
  }
  guardarJ('resumen-estado.json', r.ahora);
  const reg = leerJ('resumen-envios.json', []); reg.unshift({ fecha: new Date().toISOString(), motivo, resultado: res }); guardarJ('resumen-envios.json', reg.slice(0, 30));
  console.log(new Date().toISOString(), 'Resumen', motivo, ':', res.filter(x => x.ok).length, 'de', res.length, 'enviados');
  return { enviado: true, resultado: res };
}
// Reloj: revisa cada minuto la hora de Chile
let ultimoDia = (leerJ("resumen-envios.json", []).find(x => x.motivo === "diario") || {}).fecha ? new Date(leerJ("resumen-envios.json", []).find(x => x.motivo === "diario").fecha).toLocaleDateString("en-CA", { timeZone: "America/Santiago" }) : "";
setInterval(() => {
  const [hh, mm] = String(cfg.RESUMEN_HORA || '18:00').split(':').map(Number);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santiago', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const dia = `${p.year}-${p.month}-${p.day}`, dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  const [d1, d2] = String(cfg.RESUMEN_DIAS || '1-5').split('-').map(Number);
  if (dow < d1 || dow > (d2 ?? d1) || +p.hour !== hh || +p.minute < mm || ultimoDia === dia) return;
  ultimoDia = dia; enviarResumen('diario').catch(e => console.error('resumen:', e.message));
}, 60000);


http.createServer(async (req, res) => {
  try { await atender(req, res); }
  catch (e) { console.error(new Date().toISOString(), 'Error en', String(req.url).slice(0, 80), ':', e.message); if (!res.headersSent) { res.writeHead(400); } res.end(); }
}).on('error', e => { console.error(new Date().toISOString(), 'No se pudo abrir el puerto', PUERTO, ':', e.message); process.exit(1); })
  .listen(PUERTO, () => console.log(`Seguimiento de Compras listo en http://localhost:${PUERTO}`));
process.on('uncaughtException', e => console.error(new Date().toISOString(), 'Error no controlado:', e.message));
process.on('unhandledRejection', e => console.error(new Date().toISOString(), 'Promesa rechazada:', e && e.message));

async function atender(req, res) {
  let url; try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); }
  const s = sesion(req);
  recordarHost(req);

  if (url.pathname === '/login') return s ? (res.writeHead(302, { Location: '/' }), res.end()) : pagina(res, 'login.html');

  if (url.pathname === '/api/login' && req.method === 'POST') {
    const quien = ip(req), i = intentos.get(quien);
    if (i && i.hasta > Date.now()) return json(res, 429, { error: 'bloqueado', minutos: Math.ceil((i.hasta - Date.now()) / 60000) });
    const { correo, clave } = await leerCuerpo(req);
    const u = verificar(correo, clave);
    if (!u) {
      const n = (i && i.hasta <= Date.now() && i.n >= 5 ? 0 : (i ? i.n : 0)) + 1;
      intentos.set(quien, { n, hasta: n >= 5 ? Date.now() + 5 * 60000 : 0 });
      return json(res, 401, { error: 'credenciales' });
    }
    intentos.delete(quien);
    const t = crypto.randomBytes(32).toString('hex');
    sesiones.set(hashT(t), { correo: u.correo, nombre: u.nombre, rol: u.rol, h: u.hash.slice(0, 16), vence: Date.now() + DURACION }); guardarSes();
    return json(res, 200, { ok: true }, { 'Set-Cookie': `sesion=${t}; HttpOnly; Path=/; Max-Age=${DURACION / 1000}; SameSite=Lax${seguro(req) ? '; Secure' : ''}` });
  }

  if (url.pathname === '/salir') {
    const t = cookies(req).sesion; if (t) { sesiones.delete(hashT(t)); guardarSes(); }
    res.writeHead(302, { Location: '/login', 'Set-Cookie': 'sesion=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax' }); return res.end();
  }

  // Link personal del solicitante (sin login)
  let m = url.pathname.match(/^\/p\/([A-Za-z0-9_-]{16,40})$/);
  if (m) return pagina(res, 'seguimiento.html');
  m = url.pathname.match(/^\/api\/p\/([A-Za-z0-9_-]{16,40})$/);
  if (m) {
    const sol = leerJ('solicitantes.json', []).find(x => x.token === m[1] && !x.inactivo);
    if (!sol) return json(res, 404, { error: 'link' });
    try { return json(res, 200, { nombre: sol.nombre, pasos: PASOS, ...(await (async () => { const l = await pedidosDe(sol); return { pedidos: l, sinPlanilla: l.sinPlanilla }; })()) }); }
    catch (e) { return json(res, 502, { error: 'planilla' }); }
  }

  if (!s) {
    if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'sesion' });
    res.writeHead(302, { Location: '/login' }); return res.end();
  }

  if (url.pathname === '/' || url.pathname === '/index.html') return pagina(res, 'index.html');
  if (url.pathname === '/admin') return pagina(res, 'admin.html');
  const admin = puede(s, 'contactos') && !restringido(s), no = () => json(res, 403, { error: 'sin_permiso' });
  // Las cuentas de solo lectura no ven teléfonos ni links personales
  if (url.pathname === '/api/admin/estado') return json(res, 200, { pasos: PASOS, solicitantes: (() => {   // contactos solo de quienes tienen pedidos en sus centros
    const vis = leerJ('pedidos.json', []).filter(p => veCentro(s, p.obra)), todo = total(s) || !s.centros.length;
    return leerJ('solicitantes.json', []).map(x => admin && todo ? x : { ...x, token: undefined, telefono: undefined }); })(),
    pedidos: await conPlanilla(leerJ('pedidos.json', []).filter(p => veCentro(s, p.obra))), centros: s.centros });
  if (url.pathname === '/api/admin/solicitante' && req.method === 'POST') {
    if (!puede(s, 'editar') || restringido(s)) return no();
    const b = await leerCuerpo(req), L = leerJ('solicitantes.json', []);
    let x = b.id && L.find(v => v.id === b.id);
    if (!x) { x = { id: 'S' + String(L.length + 1).padStart(3, '0'), token: token(), creado: new Date().toISOString() }; L.push(x); }
    if (b.nombre != null) x.nombre = String(b.nombre).trim().slice(0, 80);
    if (b.telefono != null) x.telefono = String(b.telefono).replace(/[^\d+]/g, '').slice(0, 16);
    if (b.alias != null) x.alias = String(b.alias).split(',').map(a => a.trim()).filter(Boolean).slice(0, 5);
    if (b.nuevoLink) x.token = token();
    if (b.inactivo != null) x.inactivo = !!b.inactivo;
    if (!x.nombre) return json(res, 400, { error: 'nombre' });
    guardarJ('solicitantes.json', L); return json(res, 200, x);
  }
  if (url.pathname === '/api/admin/pedido' && req.method === 'POST') {
    const b = await leerCuerpo(req), L = leerJ('pedidos.json', []), ahora = new Date().toISOString();
    const soloPrioridad = Object.keys(b).every(k => k === 'id' || k === 'prioridad');
    const soloNuevo = !b.id && puede(s, 'pedir');   // pedido nuevo: solo solicitante, descripción, canal y centro
    if (!puede(s, 'editar') && !soloNuevo && !(soloPrioridad && b.id && puede(s, 'priorizar'))) return no();
    if (!puede(s, 'editar')) {   // quien solo crea pedidos los pide a su nombre
      delete b.paso; delete b.pm; delete b.oc; b.canal = 'Plataforma';
      const SL = leerJ('solicitantes.json', []); let yo = SL.find(v => v.correo === s.correo);
      if (!yo) { yo = { id: 'S' + String(SL.length + 1).padStart(3, '0'), token: token(), creado: ahora, nombre: s.nombre, correo: s.correo }; SL.push(yo); guardarJ('solicitantes.json', SL); }
      b.solicitante = yo.id;
    }
    if (b.prioridad != null && !puede(s, 'priorizar')) delete b.prioridad;
    let p = b.id && L.find(v => v.id === b.id);
    if (p && !veCentro(s, p.obra || '')) return no();
    if (p && restringido(s) && b.solicitante != null && b.solicitante !== p.solicitante) return no();   // no puede pasar pedidos a otra persona   // un pedido existente solo lo toca quien ve su centro (sin centro: solo quien ve todo)
    if (!p) {
      if (!b.solicitante || !b.desc) return json(res, 400, { error: 'datos' });
      const n = L.reduce((m, v) => Math.max(m, +v.id.slice(3) || 0), 0) + 1;
      p = { id: 'PD-' + String(n).padStart(4, '0'), creado: ahora, paso: 0, historial: [{ paso: 0, fecha: ahora, por: s.nombre }] }; L.push(p);
    }
    if (!veCentro(s, b.obra != null ? b.obra : (p.obra || ''))) return no();   // el centro nuevo también debe ser suyo
    for (const k of ['solicitante', 'desc', 'canal', 'obra', 'pm', 'oc']) if (b[k] != null) p[k] = String(b[k]).trim().slice(0, 160);
    if (b.prioridad != null && ['normal', 'alta', 'urgente'].includes(b.prioridad)) p.prioridad = b.prioridad;
    if (b.paso != null && +b.paso !== p.paso && +b.paso >= 0 && +b.paso <= 6) { p.paso = +b.paso; p.historial.push({ paso: p.paso, fecha: ahora, por: s.nombre }); }
    guardarJ('pedidos.json', L); return json(res, 200, p);
  }
  if (url.pathname.startsWith('/api/admin/resumen') && !puede(s, 'resumen')) return no();
  // Pestaña Usuarios (solo ADMINISTRADOR)
  if (url.pathname.startsWith('/api/admin/usuario') && !puede(s, 'usuarios')) return no();
  if (url.pathname === '/api/admin/usuarios') return json(res, 200, { roles: ROLES, usuarios: usuarios().map(u => ({ nombre: u.nombre, correo: u.correo, rol: rolDe(u.rol), centros: u.centros || [], inactivo: !!u.inactivo })) });
  if (url.pathname === '/api/admin/usuario' && req.method === 'POST') {
    const b = await leerCuerpo(req), L = usuarios(), correo = String(b.correo || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return json(res, 400, { error: 'correo' });
    let u = L.find(x => x.correo === correo);
    if (!u) { if (!b.clave || String(b.clave).length < 8) return json(res, 400, { error: 'clave' }); u = { correo }; L.push(u); }
    if (correo === s.correo && ((b.rol != null && !['ADMINISTRADOR', 'GERENCIA'].includes(rolDe(b.rol))) || b.inactivo)) return json(res, 400, { error: 'propia' });
    if (b.nombre != null) u.nombre = String(b.nombre).trim().slice(0, 80);
    if (b.rol) u.rol = rolDe(b.rol);
    if (b.inactivo != null) u.inactivo = !!b.inactivo;
    if (b.centros != null) u.centros = [...new Set((Array.isArray(b.centros) ? b.centros : String(b.centros).split(',')).map(codigoCentro).filter(Boolean))].slice(0, 60);
    if (b.clave) { if (String(b.clave).length < 8) return json(res, 400, { error: 'clave' }); Object.assign(u, cifrar(b.clave)); }
    if (!u.nombre) u.nombre = correo;
    if (!u.rol) u.rol = 'NORMAL';
    fs.writeFileSync(dir('usuarios.json'), JSON.stringify(L, null, 2) + '\n');
    return json(res, 200, { ok: true });
  }
  if (url.pathname === '/api/admin/resumen') {
    const r = await armarResumen(); const env = leerJ('resumen-envios.json', [])[0] || null;
    return json(res, 200, { whatsapp: waListo(), hora: cfg.RESUMEN_HORA || '18:00', admin: !!cfg.ADMIN_TELEFONO, mensajes: [r.general, ...r.mensajes].map(({ para, telefono, texto }) => ({ para, telefono: !!telefono, texto })), ultimo: env });
  }
  if (url.pathname === '/api/admin/resumen/enviar' && req.method === 'POST') {
    if (!waListo()) return json(res, 400, { error: 'sin_config' });
    return json(res, 200, await enviarResumen('manual (' + s.nombre + ')'));
  }
  if (url.pathname === '/api/centros') return json(res, 200, { centros: await listaCentros(), mios: total(s) ? [] : s.centros });
  if (url.pathname === '/api/yo') return json(res, 200, { nombre: s.nombre, correo: s.correo, rol: s.rol, centros: total(s) ? [] : s.centros, permisos: Object.keys(PERMISOS).filter(a => puede(s, a) && !(a === 'contactos' && restringido(s))) });

  if (url.pathname === '/api/datos') {
    const hoja = (url.searchParams.get('hoja') || '').slice(0, 40);
    const c = cache.get(hoja);
    const filtrar = j => j.values ? { values: j.values.filter(r => veCentro(s, r[2])) } : j;
    if (c && Date.now() - c.t < 60000) return json(res, c.status, filtrar(JSON.parse(c.body)));
    try {
      const r = await fetch(`${cfg.APPS_SCRIPT_URL}?hoja=${encodeURIComponent(hoja)}&clave=${encodeURIComponent(cfg.CLAVE)}`, { redirect: 'follow' });
      const j = await r.json();
      const status = j.error === 'no_hoja' ? 404 : j.error ? 502 : 200;
      const body = JSON.stringify(j.error ? { error: j.error } : { values: j.values });
      cache.set(hoja, { t: Date.now(), body, status });
      return json(res, status, filtrar(JSON.parse(body)));
    } catch (e) {
      console.error(new Date().toISOString(), 'Error leyendo la planilla:', e.message);
      return json(res, 502, { error: 'planilla' });
    }
  }
  res.writeHead(404); res.end();
}
