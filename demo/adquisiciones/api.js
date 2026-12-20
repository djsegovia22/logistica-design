// Demo de Adquisiciones: reemplaza a server.js dentro del navegador.
// Las rutas /api/* son las mismas de server.js y responden con la misma lógica, pero los datos
// (pedidos, solicitantes, usuarios y la planilla de retiros) son de ejemplo y se guardan en este navegador.
(() => {
  const K = 'demo-adq-', hoyD = () => new Date();
  const get = (k, d) => { try { const v = localStorage.getItem(K + k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const put = (k, v) => { try { localStorage.setItem(K + k, JSON.stringify(v)); } catch {} };
  const MESES = ['ENE','FEB','MAR','ABR','MAY','JUN','JUL','AGO','SEP','OCT','NOV','DIC'];
  const PASOS = ['Pedido recibido','En aprobación','En compras','OC en aprobación','OC aprobada','En retiro','Retirado'];
  const ROLES = ['NORMAL', 'SUPERVISOR', 'GERENCIA', 'ADMINISTRADOR'];
  const PERMISOS = { pedir: ROLES, editar: ROLES.slice(1), priorizar: ROLES.slice(1), contactos: ROLES.slice(1), usuarios: ['GERENCIA', 'ADMINISTRADOR'], resumen: ['GERENCIA', 'ADMINISTRADOR'] };
  const rolDe = r => { r = String(r || '').toUpperCase(); return ROLES.includes(r) ? r : 'NORMAL'; };
  const total = s => s.rol === 'ADMINISTRADOR' || s.rol === 'GERENCIA';
  const puede = (s, a) => PERMISOS[a].includes(s.rol);
  const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  const fmtF = d => d ? d.toLocaleDateString('es-CL', { day: 'numeric', month: 'short' }) : '';
  const tabDe = d => MESES[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2);
  const dmy = d => `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  function fecha(s) { s = String(s || '').trim(); let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return new Date(+m[3], +m[2] - 1, +m[1]); m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return new Date(+m[1], +m[2] - 1, +m[3]); return null; }
  function diasHab(desde) { if (!desde) return null; let n = 0; const d = new Date(desde), h = hoyD(); while (d < h) { d.setDate(d.getDate() + 1); const w = d.getDay(); if (w && w !== 6) n++; } return Math.max(0, n - 1); }
  const token = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), b => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'[b % 64]).join('');
  const dias = n => { const d = hoyD(); d.setDate(d.getDate() - n); return d; };

  // ---------- Datos de ejemplo ----------
  const CENTROS = ['3964A - MON - Proyecto Norte', '4120 - MAN - Mantención planta', '4205 - OBR - Obras civiles puerto', 'EQUIPO SCRX90'];
  function sembrar() {
    if (get('version') === 1) return;
    put('usuarios', [
      { nombre: 'Admin Demo', correo: 'admin@demo.cl', rol: 'ADMINISTRADOR', clave: 'demo1234' },
      { nombre: 'Gerencia Demo', correo: 'gerencia@demo.cl', rol: 'GERENCIA', clave: 'demo1234' },
      { nombre: 'Supervisor Demo', correo: 'supervisor@demo.cl', rol: 'SUPERVISOR', clave: 'demo1234' },
      { nombre: 'Usuario Demo', correo: 'usuario@demo.cl', rol: 'NORMAL', clave: 'demo1234', centros: ['3964A'] }]);
    put('solicitantes', [
      { id: 'S001', token: 'demoCarlaRojas000001', creado: dias(40).toISOString(), nombre: 'Carla Rojas', telefono: '+56911110002', alias: ['C. Rojas'] },
      { id: 'S002', token: 'demoMatiasFuentes002', creado: dias(35).toISOString(), nombre: 'Matías Fuentes', telefono: '+56911110003', alias: [] },
      { id: 'S003', token: 'demoPedroSoto0000003', creado: dias(20).toISOString(), nombre: 'Pedro Soto', telefono: '+56922220001', alias: [] }]);
    const ped = (n, sol, desc, canal, obra, paso, hace, extra = {}) => {
      const h = [{ paso: 0, fecha: dias(hace).toISOString(), por: 'Admin Demo' }];
      for (let p = 1; p <= paso; p++) h.push({ paso: p, fecha: dias(Math.max(0, hace - p)).toISOString(), por: 'Admin Demo' });
      return { id: 'PD-' + String(n).padStart(4, '0'), creado: h[0].fecha, paso, historial: paso ? [h[0], h[h.length - 1]] : h, solicitante: sol, desc, canal, obra, ...extra };
    };
    put('pedidos', [
      ped(1, 'S001', '20 guantes de cabritilla', 'WhatsApp', CENTROS[0], 4, 12, { oc: '4500001003', pm: 'PM-221' }),
      ped(2, 'S002', 'Aceite hidráulico ISO 68, 4 tambores', 'Correo', CENTROS[1], 4, 9, { oc: '4500001002', prioridad: 'alta' }),
      ped(3, 'S001', 'Cable THHN 12 AWG, 3 rollos', 'Plataforma', CENTROS[0], 2, 6, { pm: 'PM-230' }),
      ped(4, 'S003', 'Discos de corte 7", caja de 25', 'WhatsApp', CENTROS[2], 1, 3),
      ped(5, 'S002', 'Pintura epóxica gris, 10 galones', 'Plataforma', CENTROS[1], 0, 1, { prioridad: 'urgente' }),
      ped(6, 'S003', 'Tubería PVC 110 mm, 12 tiras', 'Correo', CENTROS[2], 3, 8, { pm: 'PM-219' })]);
    put('version', 1);
  }
  // Planilla de retiros de ejemplo, como la de Google Sheets: una pestaña por mes (columnas A a S)
  function hojaDemo(nombre) {
    const d = hoyD(), tabs = [0, 1, 2, 3, 4, 5].map(i => tabDe(new Date(d.getFullYear(), d.getMonth() - i, 1)));
    const k = tabs.indexOf(nombre); if (k < 0) return null;
    const provs = [['Ferretería El Perno', '76.111.111-1'], ['Lubricantes del Norte', '76.222.222-2'], ['Eléctrica Andina', '76.333.333-3'], ['Seguridad Industrial SpA', '76.444.444-4']];
    const items = ['Guantes de cabritilla', 'Aceite hidráulico ISO 68', 'Cable THHN 12 AWG', 'Lentes de seguridad', 'Discos de corte 7"', 'Cinta aisladora', 'Tubería PVC 110 mm', 'Pintura epóxica', 'Pernos y golillas', 'Escalera telescópica'];
    const ret = ['En retiro', 'Sin retiro', 'Retirado', 'Retiro Parcial', 'En retiro', 'Retirado', '', 'En retiro', 'Retiro Nulo', 'Retirado'];
    const sols = ['Carla Rojas', 'Matías Fuentes', 'Pedro Soto', 'Usuario Demo'];
    const filas = [];
    for (let i = 0; i < 10; i++) {
      const n = 4500001000 + k * 20 + i + 1, p = provs[(i + k) % 4];
      const cre = new Date(d.getFullYear(), d.getMonth() - k, Math.max(1, Math.min(28, (k ? 28 : d.getDate()) - i * 2)));
      const ap = new Date(cre); ap.setDate(ap.getDate() + 1);
      const r = ret[(i + k) % ret.length];
      filas.push([String(n), 'RT - ' + items[(i + k) % items.length], CENTROS[i % 4], p[0], p[1], sols[i % 4], dmy(cre), dmy(ap), 'CLP',
        String((8 + ((i * 37 + k * 11) % 80)) * 10000), r ? 'Aprobada' : 'Enviada a proveedor', 'Pendiente', i % 3 ? '' : 'Coordinar horario con proveedor', r, 'Pendiente',
        r === 'Retirado' && i % 2 ? 'TRUE' : 'FALSE', '', i % 2 ? 'Estafeta norte' : '', i % 4 === 3 ? 'EQUIPO SCRX90' : '']);
    }
    return filas;
  }

  // ---------- Lógica de server.js ----------
  const usuarios = () => get('usuarios', []);
  function sesion() {
    const s = get('sesion', null); if (!s) return null;
    const u = usuarios().find(u => u.correo === s.correo);
    if (!u || u.inactivo) return null;
    return { ...s, nombre: u.nombre, rol: rolDe(u.rol), centros: u.centros || [] };
  }
  function deRetiro(r) {
    const g = i => String(r[i] ?? '').trim(); if (!g(0)) return null;
    const ret = g(13).toLowerCase(), bod = g(15).toUpperCase() === 'TRUE';
    if (ret.includes('nulo')) return null;
    let paso = 4; if (ret.includes('en retiro') || ret.includes('sin retiro')) paso = 5; if (ret === 'retirado' || ret.includes('parcial') || bod) paso = 6;
    const ap = fecha(g(7)) || fecha(g(6));
    return { oc: g(0), desc: g(1).replace(/^RT\s*-\s*/i, '').replace(/\s+/g, ' '), obra: g(2), solicitante: g(5), paso, parcial: ret.includes('parcial'), bodega: bod,
      retiro: [g(17), g(18)].filter((v, i, a) => v && a.indexOf(v) === i).join(' · '), aprobada: ap, dias: paso < 6 ? diasHab(ap) : null };
  }
  function filasRetiro() {
    const d = hoyD(), out = [], vistos = new Set();
    for (const t of [0, 1].map(i => tabDe(new Date(d.getFullYear(), d.getMonth() - i, 1))))
      for (const r of hojaDemo(t) || []) { const f = deRetiro(r); if (f && !vistos.has(norm(f.oc))) { vistos.add(norm(f.oc)); out.push(f); } }
    return out;
  }
  function conPlanilla(lista) {
    const porOC = new Map(filasRetiro().map(f => [norm(f.oc), f]));
    return lista.map(p => { const f = p.oc && porOC.get(norm(p.oc)); if (!f) return p;
      return { ...p, paso: Math.max(f.paso, p.paso), planilla: { paso: f.paso, parcial: f.parcial, bodega: f.bodega, retiro: f.retiro } }; });
  }
  function pedidosDe(sol) {
    const alias = [sol.nombre, ...(sol.alias || [])].map(norm).filter(Boolean);
    const ret = filasRetiro(), porOC = new Map(ret.map(f => [norm(f.oc), f])), usados = new Set();
    const lista = get('pedidos', []).filter(p => p.solicitante === sol.id).map(p => {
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
    return lista;
  }
  const codigoCentro = t => { const n = norm(t); const m = n.match(/^(\d{4}[A-Z]?)\b/); return m ? m[1] : n; };
  function listaCentros() {
    const M = new Map();
    for (const c of CENTROS) M.set(codigoCentro(c), c);
    for (const p of get('pedidos', [])) if (p.obra && !M.has(codigoCentro(p.obra))) M.set(codigoCentro(p.obra), p.obra);
    return [...M].map(([codigo, nombre]) => ({ codigo, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }
  const restringido = s => !total(s) && s.centros.length > 0;
  const veCentro = (s, texto) => total(s) || !s.centros.length || s.centros.includes(codigoCentro(texto));
  function armarResumen() {
    const sols = get('solicitantes', []).filter(x => !x.inactivo), fechaTxt = new Date().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
    const mensajes = []; let curso = 0;
    for (const sol of sols) {
      const L = pedidosDe(sol), c = L.filter(p => p.paso < 6); curso += c.length; if (!c.length) continue;
      mensajes.push({ para: sol.nombre, telefono: true, texto: `Hola ${sol.nombre.split(' ')[0]} 👋\nResumen de tus pedidos, ${fechaTxt}:\n\n*En curso (${c.length})*\n` + c.map(p => `*${p.id}* ${p.desc}\n     ${PASOS[p.paso]}`).join('\n') + '\n\n_Adquisiciones Design (demo)_' });
    }
    return { general: { para: 'Administrador', telefono: false, texto: `📋 *Resumen de Adquisiciones* · ${fechaTxt}\n\nPedidos en curso: *${curso}*\nMensajes a solicitantes: ${mensajes.length}` }, mensajes };
  }

  function atender(method, url, b) {
    const R = (status, obj) => ({ status, obj });
    let m = url.pathname.match(/\/api\/p\/([A-Za-z0-9_-]{16,40})$/);
    if (m) { const sol = get('solicitantes', []).find(x => x.token === m[1] && !x.inactivo); if (!sol) return R(404, { error: 'link' }); return R(200, { nombre: sol.nombre, pasos: PASOS, pedidos: pedidosDe(sol), sinPlanilla: false }); }
    if (url.pathname.endsWith('/api/login') && method === 'POST') {
      const u = usuarios().find(x => x.correo.toLowerCase() === String(b.correo || '').trim().toLowerCase());
      if (!u || u.inactivo || u.clave !== String(b.clave || '')) return R(401, { error: 'credenciales' });
      put('sesion', { correo: u.correo }); return R(200, { ok: true });
    }
    const s = sesion(); if (!s) return R(401, { error: 'sesion' });
    const p = url.pathname.replace(/^.*\/api\//, '/api/');
    const admin = puede(s, 'contactos') && !restringido(s), no = () => R(403, { error: 'sin_permiso' });
    if (p === '/api/admin/estado') {
      const todo = total(s) || !s.centros.length;
      return R(200, { pasos: PASOS, solicitantes: get('solicitantes', []).map(x => admin && todo ? x : { ...x, token: undefined, telefono: undefined }),
        pedidos: conPlanilla(get('pedidos', []).filter(q => veCentro(s, q.obra))), centros: s.centros });
    }
    if (p === '/api/admin/solicitante' && method === 'POST') {
      if (!puede(s, 'editar') || restringido(s)) return no();
      const L = get('solicitantes', []); let x = b.id && L.find(v => v.id === b.id);
      if (!x) { x = { id: 'S' + String(L.length + 1).padStart(3, '0'), token: token(), creado: new Date().toISOString() }; L.push(x); }
      if (b.nombre != null) x.nombre = String(b.nombre).trim().slice(0, 80);
      if (b.telefono != null) x.telefono = String(b.telefono).replace(/[^\d+]/g, '').slice(0, 16);
      if (b.alias != null) x.alias = String(b.alias).split(',').map(a => a.trim()).filter(Boolean).slice(0, 5);
      if (b.nuevoLink) x.token = token();
      if (b.inactivo != null) x.inactivo = !!b.inactivo;
      if (!x.nombre) return R(400, { error: 'nombre' });
      put('solicitantes', L); return R(200, x);
    }
    if (p === '/api/admin/pedido' && method === 'POST') {
      const L = get('pedidos', []), ahora = new Date().toISOString();
      const soloPrioridad = Object.keys(b).every(k => k === 'id' || k === 'prioridad'), soloNuevo = !b.id && puede(s, 'pedir');
      if (!puede(s, 'editar') && !soloNuevo && !(soloPrioridad && b.id && puede(s, 'priorizar'))) return no();
      if (!puede(s, 'editar')) {
        delete b.paso; delete b.pm; delete b.oc; b.canal = 'Plataforma';
        const SL = get('solicitantes', []); let yo = SL.find(v => v.correo === s.correo);
        if (!yo) { yo = { id: 'S' + String(SL.length + 1).padStart(3, '0'), token: token(), creado: ahora, nombre: s.nombre, correo: s.correo }; SL.push(yo); put('solicitantes', SL); }
        b.solicitante = yo.id;
      }
      if (b.prioridad != null && !puede(s, 'priorizar')) delete b.prioridad;
      let q = b.id && L.find(v => v.id === b.id);
      if (q && !veCentro(s, q.obra || '')) return no();
      if (q && restringido(s) && b.solicitante != null && b.solicitante !== q.solicitante) return no();
      if (!q) {
        if (!b.solicitante || !b.desc) return R(400, { error: 'datos' });
        const n = L.reduce((mx, v) => Math.max(mx, +v.id.slice(3) || 0), 0) + 1;
        q = { id: 'PD-' + String(n).padStart(4, '0'), creado: ahora, paso: 0, historial: [{ paso: 0, fecha: ahora, por: s.nombre }] }; L.push(q);
      }
      if (!veCentro(s, b.obra != null ? b.obra : (q.obra || ''))) return no();
      for (const k of ['solicitante', 'desc', 'canal', 'obra', 'pm', 'oc']) if (b[k] != null) q[k] = String(b[k]).trim().slice(0, 160);
      if (b.prioridad != null && ['normal', 'alta', 'urgente'].includes(b.prioridad)) q.prioridad = b.prioridad;
      if (b.paso != null && +b.paso !== q.paso && +b.paso >= 0 && +b.paso <= 6) { q.paso = +b.paso; q.historial.push({ paso: q.paso, fecha: ahora, por: s.nombre }); }
      put('pedidos', L); return R(200, q);
    }
    if (p.startsWith('/api/admin/resumen') && !puede(s, 'resumen')) return no();
    if (p.startsWith('/api/admin/usuario') && !puede(s, 'usuarios')) return no();
    if (p === '/api/admin/usuarios') return R(200, { roles: ROLES, usuarios: usuarios().map(u => ({ nombre: u.nombre, correo: u.correo, rol: rolDe(u.rol), centros: u.centros || [], inactivo: !!u.inactivo })) });
    if (p === '/api/admin/usuario' && method === 'POST') {
      const L = usuarios(), correo = String(b.correo || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return R(400, { error: 'correo' });
      let u = L.find(x => x.correo === correo);
      if (!u) { if (!b.clave || String(b.clave).length < 8) return R(400, { error: 'clave' }); u = { correo }; L.push(u); }
      if (correo === s.correo && ((b.rol != null && !['ADMINISTRADOR', 'GERENCIA'].includes(rolDe(b.rol))) || b.inactivo)) return R(400, { error: 'propia' });
      if (b.nombre != null) u.nombre = String(b.nombre).trim().slice(0, 80);
      if (b.rol) u.rol = rolDe(b.rol);
      if (b.inactivo != null) u.inactivo = !!b.inactivo;
      if (b.centros != null) u.centros = [...new Set((Array.isArray(b.centros) ? b.centros : String(b.centros).split(',')).map(codigoCentro).filter(Boolean))].slice(0, 60);
      if (b.clave) { if (String(b.clave).length < 8) return R(400, { error: 'clave' }); u.clave = String(b.clave); }
      if (!u.nombre) u.nombre = correo; if (!u.rol) u.rol = 'NORMAL';
      put('usuarios', L); return R(200, { ok: true });
    }
    if (p === '/api/admin/resumen') { const r = armarResumen(); return R(200, { whatsapp: false, hora: '18:00', admin: false, mensajes: [r.general, ...r.mensajes], ultimo: null }); }
    if (p === '/api/admin/resumen/enviar' && method === 'POST') return R(400, { error: 'sin_config' });
    if (p === '/api/centros') return R(200, { centros: listaCentros(), mios: total(s) ? [] : s.centros });
    if (p === '/api/yo') return R(200, { nombre: s.nombre, correo: s.correo, rol: s.rol, centros: total(s) ? [] : s.centros, permisos: Object.keys(PERMISOS).filter(a => puede(s, a) && !(a === 'contactos' && restringido(s))) });
    if (p === '/api/datos') {
      const v = hojaDemo((url.searchParams.get('hoja') || '').slice(0, 40));
      return v ? R(200, { values: v.filter(r => veCentro(s, r[2])) }) : R(404, { error: 'no_hoja' });
    }
    return R(404, { error: 'ruta' });
  }

  sembrar();
  window.demoAdq = {
    reset() { Object.keys(localStorage).filter(k => k.startsWith(K)).forEach(k => localStorage.removeItem(K + k.slice(K.length))); },
    salir() { try { localStorage.removeItem(K + 'sesion'); } catch {} }
  };
  const orig = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const u = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (!/\/api\//.test(u.pathname) || u.origin !== location.origin) return orig(input, init);
    let body = {}; try { body = init.body ? JSON.parse(init.body) : {}; } catch {}
    await new Promise(r => setTimeout(r, 120));
    const { status, obj } = atender((init.method || 'GET').toUpperCase(), u, body && typeof body === 'object' ? body : {});
    return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
  };
  // Páginas con sesión: sin sesión, al login (como hace server.js)
  const pag = location.pathname.split('/').pop() || 'index.html';
  if ((pag === 'index.html' || pag === 'admin.html') && !sesion()) location.replace('login.html');
  if (pag === 'login.html' && location.hash === '#salir') { window.demoAdq.salir(); history.replaceState(null, '', 'login.html'); }
  else if (pag === 'login.html' && sesion()) location.replace('index.html');
})();
