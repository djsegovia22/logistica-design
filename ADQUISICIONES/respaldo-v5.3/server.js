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

function verificar(correo, clave) {
  const u = usuarios().find(x => x.correo.toLowerCase() === String(correo || '').trim().toLowerCase());
  if (!u) { crypto.scryptSync('x', 'y', 64); return null; }
  const h = crypto.scryptSync(String(clave || ''), u.sal, 64);
  return crypto.timingSafeEqual(h, Buffer.from(u.hash, 'hex')) ? u : null;
}
function cookies(req) { return Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0])); }
function sesion(req) {
  const t = cookies(req).sesion, s = t && sesiones.get(hashT(t));
  if (!s) return null;
  if (s.vence < Date.now()) { sesiones.delete(hashT(t)); guardarSes(); return null; }
  if (!usuarios().some(u => u.correo === s.correo && (!s.h || u.hash.startsWith(s.h)))) return null;   // cuenta borrada o contraseña cambiada: hay que entrar de nuevo
  return s;
}
const ip = req => (req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
const seguro = req => req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-ray'];
function json(res, status, obj, extra = {}) { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra }); res.end(JSON.stringify(obj)); }
function pagina(res, f) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' }); res.end(fs.readFileSync(dir(f))); }
function leerCuerpo(req) { return new Promise(ok => { let b = ''; req.on('data', d => { b += d; if (b.length > 10000) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(b)); } catch { ok({}); } }); }); }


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
  if (c && Date.now() - c.t < 60000) return c.status === 200 ? JSON.parse(c.body).values : [];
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

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const s = sesion(req);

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
  if (url.pathname === '/api/admin/estado') return json(res, 200, { pasos: PASOS, solicitantes: leerJ('solicitantes.json', []), pedidos: leerJ('pedidos.json', []) });
  if (url.pathname === '/api/admin/solicitante' && req.method === 'POST') {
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
    let p = b.id && L.find(v => v.id === b.id);
    if (!p) {
      if (!b.solicitante || !b.desc) return json(res, 400, { error: 'datos' });
      const n = L.reduce((m, v) => Math.max(m, +v.id.slice(3) || 0), 0) + 1;
      p = { id: 'PD-' + String(n).padStart(4, '0'), creado: ahora, paso: 0, historial: [{ paso: 0, fecha: ahora, por: s.nombre }] }; L.push(p);
    }
    for (const k of ['solicitante', 'desc', 'canal', 'obra', 'pm', 'oc']) if (b[k] != null) p[k] = String(b[k]).trim().slice(0, 160);
    if (b.paso != null && +b.paso !== p.paso && +b.paso >= 0 && +b.paso <= 6) { p.paso = +b.paso; p.historial.push({ paso: p.paso, fecha: ahora, por: s.nombre }); }
    guardarJ('pedidos.json', L); return json(res, 200, p);
  }
  if (url.pathname === '/api/yo') return json(res, 200, { nombre: s.nombre, correo: s.correo, rol: s.rol });

  if (url.pathname === '/api/datos') {
    const hoja = (url.searchParams.get('hoja') || '').slice(0, 40);
    const c = cache.get(hoja);
    if (c && Date.now() - c.t < 60000) return json(res, c.status, JSON.parse(c.body));
    try {
      const r = await fetch(`${cfg.APPS_SCRIPT_URL}?hoja=${encodeURIComponent(hoja)}&clave=${encodeURIComponent(cfg.CLAVE)}`, { redirect: 'follow' });
      const j = await r.json();
      const status = j.error === 'no_hoja' ? 404 : j.error ? 502 : 200;
      const body = JSON.stringify(j.error ? { error: j.error } : { values: j.values });
      cache.set(hoja, { t: Date.now(), body, status });
      return json(res, status, JSON.parse(body));
    } catch (e) {
      console.error(new Date().toISOString(), 'Error leyendo la planilla:', e.message);
      return json(res, 502, { error: 'planilla' });
    }
  }
  res.writeHead(404); res.end();
}).listen(PUERTO, () => console.log(`Seguimiento de Compras listo en http://localhost:${PUERTO}`));
