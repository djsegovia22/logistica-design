import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatPhone, validPhone } from '../data/phone';
import { store, type Delivery, type Employee, type Movement, type Product, type Worker } from '../data';
import { EmployeeForm } from './Entrega';
import { folioText, openPdf } from '../pdf';
import { alertText, dailySummary, lowStock, mailLink, waLink } from '../report';
import { DEFAULT_CONFIG, type NotifyConfig } from '../data';
import { Brand, Dialog, fmt, fmtDateTime, ProductPhoto, stockState, toast, usePhotos } from '../components/ui';

type Tab = 'resumen' | 'entregas' | 'stock' | 'historial' | 'trabajadores' | 'personas' | 'avisos';
const TABS: [Tab, string][] = [
  ['resumen', 'Resumen'], ['entregas', 'Entregas EPP'], ['stock', 'Stock'], ['historial', 'Movimientos'],
  ['trabajadores', 'Trabajadores'], ['personas', 'Usuarios'], ['avisos', 'Avisos'],
];

export function Admin({ onExit }: { onExit: () => void }) {
  const [tab, setTab] = useState<Tab>('resumen');
  const [products, setProducts] = useState<Product[]>([]);
  const [moves, setMoves] = useState<Movement[]>([]);
  const reload = useCallback(async () => {
    const since = new Date(Date.now() - 90 * 864e5).toISOString();
    const [p, m] = await Promise.all([store.listProducts(true), store.listMovements({ from: since, limit: 5000 })]);
    setProducts(p);
    setMoves(m);
  }, []);
  useEffect(() => { reload().catch((e) => toast(e.message)); }, [reload]);

  return (
    <>
      <header className="topbar admin-top">
        <div><Brand /><div className="sub">Panel de bodega</div></div>
        <nav className="tabs" aria-label="Secciones">
          {TABS.map(([k, l]) => <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>{l}</button>)}
        </nav>
        <span className="spacer" />
        <button className="icon-btn" onClick={onExit}>Salir</button>
      </header>
      <main className="page wide">
        {tab === 'resumen' && <Resumen products={products} moves={moves} go={setTab} />}
        {tab === 'stock' && <Stock products={products} reload={reload} />}
        {tab === 'historial' && <Historial products={products} moves={moves} />}
        {tab === 'personas' && <Personas />}
        {tab === 'entregas' && <Entregas />}
        {tab === 'trabajadores' && <Trabajadores />}
        {tab === 'avisos' && <Avisos products={products} moves={moves} />}
      </main>
    </>
  );
}

/* ---------------- Resumen ---------------- */
function Resumen({ products, moves, go }: { products: Product[]; moves: Movement[]; go: (t: Tab) => void }) {
  const active = products.filter((p) => p.active);
  const alerts = active.filter((p) => stockState(p) !== 'ok').sort((a, b) => a.stock / (a.min_stock || 1) - b.stock / (b.min_stock || 1));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const todayMoves = moves.filter((m) => new Date(m.created_at) >= today && m.type !== 'adjust');
  const over = moves.filter((m) => m.over_stock && Date.now() - +new Date(m.created_at) < 7 * 864e5);
  const photoOf = usePhotos(alerts.map((p) => p.photo_url));

  return (
    <>
      <div className="kpis">
        <div className="kpi accent"><div className="v num">{active.length}</div><div className="l">Productos activos</div></div>
        <div className={`kpi ${alerts.length ? 'bad' : 'good'}`}><div className="v num">{alerts.length}</div><div className="l">Bajo el mínimo o sin stock</div></div>
        <div className="kpi good"><div className="v num">{todayMoves.filter((m) => m.type === 'in').length}</div><div className="l">Entradas hoy</div></div>
        <div className="kpi"><div className="v num">{todayMoves.filter((m) => m.type === 'out').length}</div><div className="l">Salidas hoy</div></div>
      </div>
      <div className="two">
        <div className="card">
          <div className="card-head"><h3>Movimientos de los últimos 14 días</h3><span className="spacer" />
            <div className="legend"><span><i style={{ background: 'var(--in)' }} />Entradas</span><span><i style={{ background: 'var(--primary)' }} />Salidas</span></div>
          </div>
          <Chart moves={moves} />
        </div>
        <div className="card">
          <div className="card-head"><h3>Alertas de stock</h3><span className="spacer" /><button className="btn" onClick={() => go('stock')}>Ver stock</button></div>
          {alerts.length === 0 ? <p className="empty">Todo sobre el mínimo 👍</p> : (
            <ul className="alert-list">
              {alerts.slice(0, 8).map((p) => (
                <li key={p.id}>
                  <ProductPhoto p={p} url={photoOf(p.photo_url)} className="thumb" />
                  <div className="grow"><b>{p.name}</b><div style={{ color: 'var(--muted)', fontSize: 14 }} className="num">Hay {fmt(p.stock)} · mínimo {fmt(p.min_stock)} {p.unit}</div></div>
                  <span className={`tag ${stockState(p)}`}>{stockState(p) === 'zero' ? 'Sin stock' : 'Bajo'}</span>
                </li>
              ))}
            </ul>
          )}
          {over.length > 0 && (
            <div className="warn-box">
              <b>{over.length} salida{over.length > 1 ? 's' : ''} mayor{over.length > 1 ? 'es' : ''} al stock esta semana</b>
              <span>Puede que el stock registrado no calce con lo que hay. Revisa el historial y haz un ajuste.</span>
              <button className="btn" onClick={() => go('historial')}>Ver historial</button>
            </div>
          )}
        </div>
      </div>
      <div className="card">
        <div className="card-head"><h3>Últimos movimientos</h3><span className="spacer" /><button className="btn" onClick={() => go('historial')}>Ver todo</button></div>
        <MoveTable moves={moves.slice(0, 8)} />
      </div>
    </>
  );
}

function Chart({ moves }: { moves: Movement[] }) {
  const days = useMemo(() => {
    const out: { d: Date; in: number; out: number }[] = [];
    for (let i = 13; i >= 0; i--) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i); out.push({ d, in: 0, out: 0 }); }
    for (const m of moves) {
      if (m.type === 'adjust') continue;
      const d = new Date(m.created_at); d.setHours(0, 0, 0, 0);
      const slot = out.find((x) => +x.d === +d);
      if (slot) slot[m.type]++;
    }
    return out;
  }, [moves]);
  const max = Math.max(1, ...days.flatMap((d) => [d.in, d.out]));
  const W = 640, H = 220, pad = 28, bw = (W - pad) / days.length;
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H + 24}`} role="img" aria-label="Gráfico de entradas y salidas por día">
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={pad} x2={W} y1={H - t * (H - 10)} y2={H - t * (H - 10)} stroke="var(--line-soft)" />
            <text x={pad - 6} y={H - t * (H - 10) + 4} textAnchor="end">{Math.round(max * t)}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const x = pad + i * bw;
          const hi = (d.in / max) * (H - 10), ho = (d.out / max) * (H - 10);
          const w = Math.max(4, bw / 2 - 4);
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={x} y={0} width={bw} height={H} fill={hover === i ? 'var(--primary-soft)' : 'transparent'} />
              <rect x={x + 3} y={H - hi} width={w} height={hi} rx="3" fill="var(--in)" />
              <rect x={x + 3 + w + 2} y={H - ho} width={w} height={ho} rx="3" fill="var(--primary)" />
              {(i % 2 === 1 || days.length < 8) && <text x={x + bw / 2} y={H + 16} textAnchor="middle">{d.d.getDate()}/{d.d.getMonth() + 1}</text>}
            </g>
          );
        })}
      </svg>
      <div style={{ minHeight: 22, fontSize: 14, color: 'var(--muted)' }}>
        {hover !== null ? <>{days[hover].d.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' })}: <b style={{ color: 'var(--in)' }}>{days[hover].in} entradas</b> · <b style={{ color: 'var(--ink)' }}>{days[hover].out} salidas</b></> : 'Pasa el dedo o el mouse sobre un día para ver el detalle'}
      </div>
    </div>
  );
}

function MoveTable({ moves, onPhoto }: { moves: Movement[]; onPhoto?: (url: string, m: Movement) => void }) {
  const photoOf = usePhotos(moves.map((m) => m.photo_url));
  if (!moves.length) return <p className="empty">Sin movimientos.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Fecha</th><th>Tipo</th><th>Producto</th><th className="r">Cantidad</th><th className="r">Quedó</th><th>Quién</th><th>Nota / foto</th></tr></thead>
        <tbody>
          {moves.map((m) => {
            const ph = photoOf(m.photo_url);
            return (
              <tr key={m.id}>
                <td className="num" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(m.created_at)}</td>
                <td><span className={`tag ${m.type}`}>{m.type === 'in' ? 'Entrada' : m.type === 'out' ? 'Salida' : 'Ajuste'}</span></td>
                <td>{m.product_name}{m.over_stock && <span className="tag zero" style={{ marginLeft: 6 }}>Sobre stock</span>}</td>
                <td className="r num">{m.type === 'adjust' && m.qty > 0 ? '+' : ''}{fmt(m.qty)} {m.unit}</td>
                <td className="r num">{fmt(m.stock_after)}</td>
                <td>{m.worker_name}</td>
                <td>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {ph && <button className="btn" style={{ padding: 0, minHeight: 0, border: 0 }} onClick={() => onPhoto?.(ph, m)} aria-label="Ver foto">
                      <img src={ph} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6, display: 'block' }} />
                    </button>}
                    <span style={{ color: 'var(--muted)', fontSize: 14 }}>{m.note}</span>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- Stock y productos ---------------- */
function Stock({ products, reload }: { products: Product[]; reload: () => Promise<void> }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'todos' | 'alerta' | 'inactivos'>('todos');
  const [edit, setEdit] = useState<Partial<Product> | null>(null);
  const [adjust, setAdjust] = useState<Product | null>(null);
  const photoOf = usePhotos(products.map((p) => p.photo_url));
  const list = products
    .filter((p) => (filter === 'inactivos' ? !p.active : p.active))
    .filter((p) => filter !== 'alerta' || stockState(p) !== 'ok')
    .filter((p) => !q || (p.name + ' ' + (p.code ?? '') + ' ' + (p.category ?? '')).toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="card">
      <div className="card-head">
        <h3>Stock de EPP y productos</h3><span className="spacer" />
        <div className="toolbar">
          <input type="search" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" />
          <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Filtro">
            <option value="todos">Todos</option><option value="alerta">Solo alertas</option><option value="inactivos">Desactivados</option>
          </select>
          <button className="btn primary" onClick={() => setEdit({ unit: 'un', min_stock: 0, active: true })}>+ Nuevo producto</button>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Producto</th><th>Código</th><th>Categoría</th><th className="r">Stock</th><th className="r">Mínimo</th><th>Estado</th><th></th></tr></thead>
          <tbody>
            {list.map((p) => {
              const s = stockState(p);
              return (
                <tr key={p.id}>
                  <td><div className="cell-prod"><ProductPhoto p={p} url={photoOf(p.photo_url)} className="thumb" /><b>{p.name}</b></div></td>
                  <td className="num" style={{ color: 'var(--muted)' }}>{p.code ?? '—'}</td>
                  <td>{p.category ?? '—'}</td>
                  <td className="r num"><b>{fmt(p.stock)}</b> {p.unit}</td>
                  <td className="r num">{fmt(p.min_stock)}</td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="bar-meter"><span className={s} style={{ width: `${Math.min(100, (p.stock / Math.max(1, p.min_stock * 2)) * 100)}%` }} /></div>
                      {s !== 'ok' && <span className={`tag ${s}`}>{s === 'zero' ? 'Sin stock' : 'Bajo'}</span>}
                    </div>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn" onClick={() => setAdjust(p)}>Ajustar</button>{' '}
                    <button className="btn" onClick={() => setEdit(p)}>Editar</button>
                  </td>
                </tr>
              );
            })}
            {list.length === 0 && <tr><td colSpan={7} className="empty">No hay productos.</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <ProductForm initial={edit} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); await reload(); }} />}
      {adjust && <AdjustForm p={adjust} onClose={() => setAdjust(null)} onSaved={async () => { setAdjust(null); await reload(); }} />}
    </div>
  );
}

function ProductForm({ initial, onClose, onSaved }: { initial: Partial<Product>; onClose: () => void; onSaved: () => void }) {
  const [p, setP] = useState(initial);
  const [initialStock, setInitialStock] = useState(0);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const isNew = !initial.id;
  const set = (k: keyof Product, v: unknown) => setP((o) => ({ ...o, [k]: v }));
  return (
    <Dialog title={isNew ? 'Nuevo producto' : 'Editar producto'} onClose={onClose}>
      <form style={{ display: 'contents' }} onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const saved = await store.saveProduct({ ...p, name: (p.name ?? '').trim(), code: p.code?.trim() || null, category: p.category?.trim() || null }, photo);
          if (isNew && initialStock > 0) await store.adjustStock(null, saved.id, initialStock, 'Stock inicial');
          toast('Producto guardado');
          onSaved();
        } catch (x) { toast((x as Error).message); } finally { setBusy(false); }
      }}>
        <div className="field"><label htmlFor="pn">Nombre</label><input id="pn" required value={p.name ?? ''} onChange={(e) => set('name', e.target.value)} /></div>
        <div className="row">
          <div className="field"><label htmlFor="pc">Código de barras</label><input id="pc" value={p.code ?? ''} onChange={(e) => set('code', e.target.value)} /><span className="hint">Opcional</span></div>
          <div className="field"><label htmlFor="pcat">Categoría</label><input id="pcat" value={p.category ?? ''} onChange={(e) => set('category', e.target.value)} /></div>
        </div>
        <div className="row">
          <div className="field"><label htmlFor="pfam">Tipo (para agrupar tallas)</label><input id="pfam" value={p.family ?? ''} onChange={(e) => set('family', e.target.value || null)} placeholder="Ej: Botín de seguridad Titan" /></div>
          <div className="field"><label htmlFor="psz">Talla / número</label><input id="psz" value={p.size ?? ''} onChange={(e) => set('size', e.target.value || null)} placeholder="Ej: 42 o M" /></div>
        </div>
        <div className="row">
          <div className="field"><label htmlFor="pu">Unidad</label>
            <input id="pu" list="units" required value={p.unit ?? ''} onChange={(e) => set('unit', e.target.value)} />
            <datalist id="units">{['un', 'caja', 'par', 'kg', 'm', 'L', 'balde', 'tarro', 'rollo'].map((u) => <option key={u} value={u} />)}</datalist>
          </div>
          <div className="field"><label htmlFor="pm">Stock mínimo</label><input id="pm" type="number" min="0" step="any" value={p.min_stock ?? 0} onChange={(e) => set('min_stock', Number(e.target.value))} /><span className="hint">Bajo esto se avisa</span></div>
        </div>
        {isNew && <div className="field"><label htmlFor="pi">Stock inicial</label><input id="pi" type="number" min="0" step="any" value={initialStock} onChange={(e) => setInitialStock(Number(e.target.value))} /><span className="hint">Lo que hay hoy en bodega</span></div>}
        <div className="field"><label htmlFor="pf">Foto del producto</label><input id="pf" type="file" accept="image/*" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} /><span className="hint">Ayuda a los bodegueros a reconocerlo</span></div>
        {!isNew && <label className="check-row"><input type="checkbox" checked={p.active ?? true} onChange={(e) => set('active', e.target.checked)} /> Activo (desmarca para ocultarlo sin borrar su historial)</label>}
        <div className="actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button></div>
      </form>
    </Dialog>
  );
}

function AdjustForm({ p, onClose, onSaved }: { p: Product; onClose: () => void; onSaved: () => void }) {
  const [n, setN] = useState(p.stock);
  const [note, setNote] = useState('Conteo físico');
  const [busy, setBusy] = useState(false);
  const diff = n - p.stock;
  return (
    <Dialog title={`Ajustar stock · ${p.name}`} onClose={onClose}>
      <p style={{ margin: 0, color: 'var(--muted)' }}>Úsalo cuando cuentes la bodega y el número no calce. Queda registrado en el historial.</p>
      <div className="row">
        <div className="field"><label>Stock registrado</label><input value={`${fmt(p.stock)} ${p.unit}`} disabled /></div>
        <div className="field"><label htmlFor="an">Stock real contado</label><input id="an" type="number" min="0" step="any" value={n} onChange={(e) => setN(Number(e.target.value))} autoFocus /></div>
      </div>
      <div className="field"><label htmlFor="ano">Motivo</label><input id="ano" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <p style={{ margin: 0 }} className="num">Diferencia: <b style={{ color: diff < 0 ? 'var(--danger)' : 'var(--in)' }}>{diff > 0 ? '+' : ''}{fmt(diff)} {p.unit}</b></p>
      <div className="actions">
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={busy || diff === 0} onClick={async () => {
          setBusy(true);
          try { await store.adjustStock(null, p.id, n, note); toast('Stock ajustado'); onSaved(); } catch (x) { toast((x as Error).message); } finally { setBusy(false); }
        }}>Guardar ajuste</button>
      </div>
    </Dialog>
  );
}

/* ---------------- Historial ---------------- */
function Historial({ products, moves }: { products: Product[]; moves: Movement[] }) {
  const iso = (d: Date) => d.toLocaleDateString('sv-SE'); // AAAA-MM-DD en hora local
  const [from, setFrom] = useState(iso(new Date(Date.now() - 13 * 864e5)));
  const [to, setTo] = useState(iso(new Date()));
  const [type, setType] = useState('');
  const [prod, setProd] = useState('');
  const [onlyPhoto, setOnlyPhoto] = useState(false);
  const [view, setView] = useState<{ url: string; m: Movement } | null>(null);
  const list = moves.filter((m) => {
    const d = iso(new Date(m.created_at));
    return d >= from && d <= to && (!type || m.type === type) && (!prod || m.product_id === prod) && (!onlyPhoto || m.photo_url);
  });
  const totIn = list.filter((m) => m.type === 'in').length;
  const totOut = list.filter((m) => m.type === 'out').length;

  const csv = () => {
    const rows = [['Fecha', 'Tipo', 'Producto', 'Cantidad', 'Unidad', 'Stock después', 'Persona', 'Nota', 'Sobre stock']];
    list.forEach((m) => rows.push([new Date(m.created_at).toLocaleString('es-CL'), m.type === 'in' ? 'Entrada' : m.type === 'out' ? 'Salida' : 'Ajuste',
      m.product_name, String(m.qty).replace('.', ','), m.unit, String(m.stock_after).replace('.', ','), m.worker_name, m.note ?? '', m.over_stock ? 'Sí' : '']));
    const text = '﻿' + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = `movimientos_${from}_a_${to}.csv`;
    a.click();
  };

  return (
    <div className="card">
      <div className="card-head">
        <h3>Historial</h3>
        <span style={{ color: 'var(--muted)' }} className="num">{list.length} movimientos · {totIn} entradas · {totOut} salidas</span>
        <span className="spacer" />
        <button className="btn" onClick={csv}>Descargar Excel (CSV)</button>
      </div>
      <div className="toolbar">
        <label className="field">Desde<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field">Hasta<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="field">Tipo<select value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos</option><option value="in">Entradas</option><option value="out">Salidas</option><option value="adjust">Ajustes</option></select></label>
        <label className="field">Producto<select value={prod} onChange={(e) => setProd(e.target.value)}><option value="">Todos</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="check-row" style={{ alignSelf: 'end', minHeight: 42 }}><input type="checkbox" checked={onlyPhoto} onChange={(e) => setOnlyPhoto(e.target.checked)} /> Solo con foto</label>
      </div>
      <MoveTable moves={list.slice(0, 500)} onPhoto={(url, m) => setView({ url, m })} />
      {view && (
        <Dialog title={`${view.m.type === 'in' ? 'Entrada' : 'Salida'} · ${view.m.product_name}`} onClose={() => setView(null)}>
          <img className="big-photo" src={view.url} alt="Foto del movimiento" />
          <p style={{ margin: 0 }}>{fmt(view.m.qty)} {view.m.unit} · {view.m.worker_name} · {fmtDateTime(view.m.created_at)}</p>
          {view.m.note && <p style={{ margin: 0, color: 'var(--muted)' }}>{view.m.note}</p>}
          <div className="actions"><button className="btn" onClick={() => setView(null)}>Cerrar</button></div>
        </Dialog>
      )}
    </div>
  );
}

/* ---------------- Personas ---------------- */
function Personas() {
  const [list, setList] = useState<Worker[]>([]);
  const [edit, setEdit] = useState<Partial<Worker> | null>(null);
  const load = () => store.listWorkers(true).then(setList).catch((e) => toast(e.message));
  useEffect(() => { load(); }, []);
  return (
    <div className="card">
      <div className="card-head"><h3>Usuarios de la app</h3><span className="spacer" /><button className="btn primary" onClick={() => setEdit({ role: 'bodeguero', active: true })}>+ Nuevo usuario</button></div>
      <p style={{ margin: 0, color: 'var(--muted)' }}>Quienes usan la app. Entran escribiendo su celular y una clave (PIN) de 4 números, sin correo.
        <br /><b>Usuario normal:</b> registra entradas, salidas y entregas de EPP. <b>Administrador:</b> además entra al Panel (stock, historial, avisos, usuarios).
        <br />Los trabajadores que solo reciben EPP van en la pestaña Trabajadores.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Nombre</th><th>Celular</th><th>Rol</th><th></th></tr></thead>
          <tbody>
            {list.map((w) => (
              <tr key={w.id}>
                <td><div className="cell-prod" style={{ minWidth: 0 }}><span className="avatar" style={{ width: 36, height: 36, fontSize: 16 }}>{w.name[0]}</span><b>{w.name}</b></div></td>
                <td>{formatPhone(w.phone) || <span className="tag adjust">Sin celular</span>}</td>
                <td>{w.role === 'admin' ? <span className="tag epp">Administrador</span> : 'Usuario normal'}{!w.active && <span className="tag adjust" style={{ marginLeft: 6 }}>Inactivo</span>}</td>
                <td className="r"><button className="btn" onClick={() => setEdit(w)}>Editar / cambiar PIN</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && <PersonForm initial={edit} admins={list.filter((x) => x.role === 'admin' && x.active).length} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}

function PersonForm({ initial, admins, onClose, onSaved }: { initial: Partial<Worker>; admins: number; onClose: () => void; onSaved: () => void }) {
  const [w, setW] = useState(initial);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const isNew = !initial.id;
  return (
    <Dialog title={isNew ? 'Nueva persona' : `Editar · ${initial.name}`} onClose={onClose}>
      <form style={{ display: 'contents' }} onSubmit={async (e) => {
        e.preventDefault();
        if (pin && !/^\d{4}$/.test(pin)) return toast('El PIN debe tener 4 números');
        if (!validPhone(w.phone ?? '')) return toast('El celular debe tener 9 números y empezar con 9');
        if (!initial.phone && !pin) return toast('Escribe un PIN para este usuario');
        const wasAdmin = initial.role === 'admin' && initial.active !== false;
        if (wasAdmin && admins <= 1 && (w.role !== 'admin' || w.active === false)) return toast('Debe quedar al menos un administrador activo');
        setBusy(true);
        try { await store.saveWorker({ ...w, name: (w.name ?? '').trim() }, pin || undefined); toast('Guardado'); onSaved(); }
        catch (x) { toast((x as Error).message); } finally { setBusy(false); }
      }}>
        <div className="field"><label htmlFor="wn">Nombre</label><input id="wn" required value={w.name ?? ''} onChange={(e) => setW({ ...w, name: e.target.value })} /></div>
        <div className="field"><label htmlFor="wc">Celular (con este número entra a la app)</label><input id="wc" type="tel" inputMode="numeric" required placeholder="9 1234 5678" value={w.phone ?? ''} onChange={(e) => setW({ ...w, phone: e.target.value.replace(/[^\d+ ]/g, '') })} /></div>
        <div className="row">
          <div className="field"><label htmlFor="wr">Rol</label><select id="wr" value={w.role} onChange={(e) => setW({ ...w, role: e.target.value as Worker['role'] })}><option value="bodeguero">Usuario normal</option><option value="admin">Administrador</option></select></div>
          <div className="field"><label htmlFor="wp">{isNew ? 'PIN (4 números)' : 'Nuevo PIN'}</label><input id="wp" inputMode="numeric" maxLength={4} required={isNew || !initial.phone} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder={isNew ? '' : 'Dejar vacío para no cambiar'} /></div>
        </div>
        {!isNew && <label className="check-row"><input type="checkbox" checked={w.active ?? true} onChange={(e) => setW({ ...w, active: e.target.checked })} /> Activo (desmarca si ya no trabaja en bodega)</label>}
        <div className="actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy}>Guardar</button></div>
      </form>
    </Dialog>
  );
}

/* ---------------- Entregas EPP ---------------- */
function Entregas() {
  const [list, setList] = useState<Delivery[] | null>(null);
  const [q, setQ] = useState('');
  const [view, setView] = useState<Delivery | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { store.listDeliveries({ limit: 500 }).then(setList).catch((e) => toast(e.message)); }, []);
  const photoOf = usePhotos((list ?? []).flatMap((d) => [d.photo_url, d.signature_url]));
  const shown = (list ?? []).filter((d) => !q || `${d.employee_name} ${d.employee_rut ?? ''} ${d.employee_cargo ?? ''} ${d.folio}`.toLowerCase().includes(q.toLowerCase()));
  const pdf = async (d: Delivery) => {
    setBusy(d.id);
    try { await openPdf(d); } catch (e) { toast((e as Error).message); } finally { setBusy(null); }
  };
  const csv = () => {
    const rows = [['Folio', 'Fecha', 'Trabajador', 'RUT', 'Cargo', 'EPP', 'Talla', 'Cantidad', 'Unidad', 'Entregado por', 'Observación']];
    shown.forEach((d) => d.items.forEach((it) => rows.push([String(d.folio), new Date(d.created_at).toLocaleString('es-CL'), d.employee_name, d.employee_rut ?? '',
      d.employee_cargo ?? '', it.name, it.size ?? '', String(it.qty), it.unit, d.worker_name, d.note ?? ''])));
    const text = '\ufeff' + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = 'entregas_epp.csv';
    a.click();
  };
  return (
    <div className="card">
      <div className="card-head">
        <h3>Entregas de EPP</h3>
        <span style={{ color: 'var(--muted)' }} className="num">{shown.length} comprobantes</span>
        <span className="spacer" />
        <div className="toolbar">
          <input type="search" placeholder="Buscar trabajador, RUT o folio…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" />
          <button className="btn" onClick={csv}>Descargar Excel (CSV)</button>
        </div>
      </div>
      {list === null ? <p className="empty">Cargando…</p> : shown.length === 0 ? <p className="empty">Aún no hay entregas. Se registran desde el botón ENTREGA EPP.</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Folio</th><th>Fecha</th><th>Trabajador</th><th>EPP entregados</th><th>Entregó</th><th>Firma / foto</th><th></th></tr></thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id} className="clickable" onClick={() => setView(d)}>
                  <td className="num"><b>{folioText(d.folio)}</b></td>
                  <td className="num" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(d.created_at)}</td>
                  <td><b>{d.employee_name}</b><div style={{ color: 'var(--muted)', fontSize: 13 }}>{[d.employee_rut, d.employee_cargo].filter(Boolean).join(' · ')}</div></td>
                  <td style={{ fontSize: 14 }}>{d.items.map((it) => it.name).join(', ')}{d.items.some((i) => i.over_stock) && <span className="tag zero" style={{ marginLeft: 6 }}>Sobre stock</span>}</td>
                  <td>{d.worker_name}</td>
                  <td><div style={{ display: 'flex', gap: 6 }}>
                    {photoOf(d.signature_url) && <img src={photoOf(d.signature_url)!} alt="Firma" style={{ width: 64, height: 40, objectFit: 'contain', background: '#fff', borderRadius: 6, border: '1px solid var(--line-soft)' }} />}
                    {photoOf(d.photo_url) && <img src={photoOf(d.photo_url)!} alt="Foto" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6 }} />}
                  </div></td>
                  <td><button className="btn primary" disabled={busy === d.id} onClick={(e) => { e.stopPropagation(); pdf(d); }}>{busy === d.id ? 'Generando…' : 'PDF'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {view && (
        <Dialog title={`Entrega ${folioText(view.folio)} · ${view.employee_name}`} onClose={() => setView(null)}>
          <p style={{ margin: 0, color: 'var(--muted)' }}>{fmtDateTime(view.created_at)} · entregó {view.worker_name}{view.employee_rut ? ` · RUT ${view.employee_rut}` : ''}</p>
          <ul className="today-list">{view.items.map((it) => <li key={it.product_id}>✓ {it.name}</li>)}</ul>
          {view.note && <p style={{ margin: 0 }}>{view.note}</p>}
          <div className="row">
            {photoOf(view.signature_url) && <img src={photoOf(view.signature_url)!} alt="Firma" style={{ width: '100%', background: '#fff', borderRadius: 10, border: '1px solid var(--line-soft)' }} />}
            {photoOf(view.photo_url) && <img src={photoOf(view.photo_url)!} alt="Foto de la entrega" style={{ width: '100%', borderRadius: 10 }} />}
          </div>
          <div className="actions"><button className="btn" onClick={() => setView(null)}>Cerrar</button><button className="btn primary" onClick={() => pdf(view)}>Descargar PDF</button></div>
        </Dialog>
      )}
    </div>
  );
}

/* ---------------- Trabajadores (reciben EPP) ---------------- */
function Trabajadores() {
  const [list, setList] = useState<Employee[]>([]);
  const [counts, setCounts] = useState<Record<string, { n: number; last: string }>>({});
  const [edit, setEdit] = useState<Partial<Employee> | null>(null);
  const [q, setQ] = useState('');
  const load = () => {
    store.listEmployees(true).then(setList).catch((e) => toast(e.message));
    store.listDeliveries({ limit: 2000 }).then((ds) => {
      const c: Record<string, { n: number; last: string }> = {};
      ds.forEach((d) => { const x = (c[d.employee_id] ??= { n: 0, last: d.created_at }); x.n++; if (d.created_at > x.last) x.last = d.created_at; });
      setCounts(c);
    }).catch(() => {});
  };
  useEffect(load, []);
  const shown = list.filter((e) => !q || `${e.name} ${e.rut ?? ''} ${e.cargo ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="card">
      <div className="card-head"><h3>Trabajadores</h3><span className="spacer" />
        <div className="toolbar">
          <input type="search" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" />
          <button className="btn primary" onClick={() => setEdit({ active: true })}>+ Nuevo trabajador</button>
        </div>
      </div>
      <p style={{ margin: 0, color: 'var(--muted)' }}>Personas que reciben EPP. No usan la app; también se pueden crear al momento de la entrega.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Nombre</th><th>RUT</th><th>Cargo</th><th className="r">Entregas</th><th>Última entrega</th><th></th></tr></thead>
          <tbody>
            {shown.map((e) => (
              <tr key={e.id} style={{ opacity: e.active ? 1 : 0.55 }}>
                <td><b>{e.name}</b>{!e.active && <span className="tag adjust" style={{ marginLeft: 6 }}>Inactivo</span>}</td>
                <td className="num">{e.rut ?? '—'}</td>
                <td>{e.cargo ?? '—'}</td>
                <td className="r num">{counts[e.id]?.n ?? 0}</td>
                <td className="num">{counts[e.id] ? fmtDateTime(counts[e.id].last) : '—'}</td>
                <td className="r"><button className="btn" onClick={() => setEdit(e)}>Editar</button></td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={6} className="empty">No hay trabajadores.</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <EmployeeForm initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}

/* ---------------- Avisos (resumen diario y alertas) ---------------- */
function Avisos({ products, moves }: { products: Product[]; moves: Movement[] }) {
  const [cfg, setCfg] = useState<NotifyConfig>(DEFAULT_CONFIG);
  const [loaded, setLoaded] = useState(false);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [waText, setWaText] = useState('');
  const [mailText, setMailText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    store.getConfig().then((c) => { setCfg(c); setWaText(c.whatsapp.join('\n')); setMailText(c.emails.join('\n')); setLoaded(true); }).catch((e) => toast(e.message));
    const since = new Date(); since.setHours(0, 0, 0, 0);
    store.listDeliveries({ from: since.toISOString() }).then(setDeliveries).catch(() => {});
  }, []);
  const summary = useMemo(() => dailySummary(new Date(), moves, deliveries, products), [moves, deliveries, products]);
  const { zero, low } = lowStock(products);
  const alert = alertText([...zero, ...low]);
  const phones = waText.split(/[\n,;]+/).map((x) => x.replace(/[^\d+]/g, '')).filter((x) => x.replace(/\D/g, '').length >= 8);
  const emails = mailText.split(/[\n,;\s]+/).map((x) => x.trim()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));

  const saveCfg = async () => {
    setBusy(true);
    try { const c = { ...cfg, whatsapp: phones, emails }; await store.saveConfig(c); setCfg(c); toast('Avisos guardados'); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="two">
        <div className="card">
          <h3>¿A quién avisar?</h3>
          {!loaded ? <p className="empty">Cargando…</p> : <>
          <div className="field"><label htmlFor="wa">WhatsApp (un número por línea, con +56)</label>
            <textarea id="wa" className="note" rows={3} placeholder="+56912345678" value={waText} onChange={(e) => setWaText(e.target.value)} /></div>
          <div className="field"><label htmlFor="em">Correos (uno por línea)</label>
            <textarea id="em" className="note" rows={3} placeholder="bodega@empresa.cl" value={mailText} onChange={(e) => setMailText(e.target.value)} /></div>
          <label className="check-row"><input type="checkbox" checked={cfg.daily_on} onChange={(e) => setCfg({ ...cfg, daily_on: e.target.checked })} /> Enviar <b>resumen del día</b> a las
            <input type="time" value={cfg.daily_hour} onChange={(e) => setCfg({ ...cfg, daily_hour: e.target.value })} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '4px 8px' }} /></label>
          <label className="check-row"><input type="checkbox" checked={cfg.alerts_on} onChange={(e) => setCfg({ ...cfg, alerts_on: e.target.checked })} /> Avisar <b>al momento</b> cuando un producto quede bajo el mínimo o sin stock</label>
          <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="btn primary" disabled={busy} onClick={saveCfg}>Guardar</button></div>
          </>}
          <div className="warn-box" style={{ borderColor: 'var(--primary)', background: 'var(--warn-soft)' }}>
            <b style={{ color: 'var(--ink)' }}>Envío automático</b>
            <span>El bot que envía solo (a la hora indicada y apenas falte algo) funciona cuando la app esté conectada a la base de datos en internet y a las cuentas de WhatsApp y correo. Mientras tanto puedes enviar el mismo mensaje con un toque desde aquí.</span>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Alerta de stock ahora</h3><span className="spacer" /><span className={`tag ${zero.length ? 'zero' : low.length ? 'low' : 'in'}`}>{zero.length + low.length} producto(s)</span></div>
          {zero.length + low.length === 0 ? <p className="empty">No hay nada bajo el mínimo.</p> : (
            <>
              <pre className="msg-preview">{alert}</pre>
              <div className="toolbar">
                {phones.map((p) => <a key={p} className="btn" href={waLink(p, alert)} target="_blank" rel="noreferrer">WhatsApp {p}</a>)}
                {emails.length > 0 && <a className="btn" href={mailLink(emails, 'DESIGN · Alerta de stock', alert)}>Enviar por correo</a>}
                {!phones.length && !emails.length && <span style={{ color: 'var(--muted)' }}>Agrega un número o correo para enviar.</span>}
              </div>
            </>
          )}
        </div>
      </div>
      <div className="card">
        <div className="card-head"><h3>Resumen de hoy (así llega el mensaje)</h3><span className="spacer" />
          <div className="toolbar">
            {phones.map((p) => <a key={p} className="btn" href={waLink(p, summary)} target="_blank" rel="noreferrer">WhatsApp {p}</a>)}
            {emails.length > 0 && <a className="btn" href={mailLink(emails, 'DESIGN · Resumen de bodega', summary)}>Enviar por correo</a>}
            <button className="btn" onClick={() => navigator.clipboard?.writeText(summary).then(() => toast('Copiado'))}>Copiar</button>
          </div>
        </div>
        <pre className="msg-preview">{summary}</pre>
      </div>
    </>
  );
}
