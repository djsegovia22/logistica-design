import { useEffect, useMemo, useRef, useState } from 'react';
import { store, type Delivery, type Employee, type Product, type Session } from '../data';
import { formatRut, validRut } from '../data/rut';
import { Dialog, fmt, Icon, toast } from '../components/ui';
import { SignaturePad, type SignatureHandle } from '../components/SignaturePad';
import { DECLARACION, folioText, openPdf, sharePdf } from '../pdf';
import { LowStockNotice } from '../components/LowStockNotice';

type Step = 'worker' | 'items' | 'sign' | 'photo' | 'done';
type Line = { product: Product; qty: number };

const CAT_ORDER = ['Cabeza', 'Ojos y cara', 'Auditiva', 'Respiratoria', 'Manos', 'Cuerpo', 'Pies', 'Otros'];
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function Entrega({ session, onExit }: { session: Session; onExit: () => void }) {
  const [step, setStep] = useState<Step>('worker');
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [emp, setEmp] = useState<Employee | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [signed, setSigned] = useState(false);
  const [signature, setSignature] = useState<Blob | null>(null);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Delivery | null>(null);
  const sigRef = useRef<SignatureHandle>(null);

  useEffect(() => {
    store.listEmployees().then(setEmployees).catch((e) => toast(e.message));
    store.listProducts().then((p) => setProducts(p)).catch((e) => toast(e.message));
  }, []);

  const back = () => {
    if (step === 'worker') onExit();
    else if (step === 'items') setStep('worker');
    else if (step === 'sign') setStep('items');
    else if (step === 'photo') setStep('sign');
  };

  const head = (title: string, n: number) => (
    <div className="step-head">
      <button className="back" onClick={back} aria-label="Volver">‹</button>
      <div>
        <h2>{title}</h2>
        <span className="tag epp">ENTREGA EPP · paso {n} de 4</span>
      </div>
    </div>
  );

  const save = async () => {
    if (!emp || !signature || !photo) return;
    setBusy(true);
    try {
      const d = await store.createDelivery(session, {
        employee_id: emp.id, items: lines.map((l) => ({ product_id: l.product.id, qty: l.qty })), signature, photo, note,
      });
      setSaved(d);
      setStep('done');
      navigator.vibrate?.(120);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (step === 'done' && saved) {
    return (
      <div className="page">
        <div className="done">
          <div className="check" style={{ background: 'var(--primary)', color: '#2b2b2b' }}>{Icon.check}</div>
          <h2>Entrega registrada</h2>
          <p style={{ fontSize: 20, color: 'var(--ink)' }}>Comprobante <b>{folioText(saved.folio)}</b></p>
          <p><b>{saved.employee_name}</b> recibió {saved.items.length} EPP.</p>
          <LowStockNotice productIds={saved.items.map((i) => i.product_id)} />
          <button className="btn xl block primary" onClick={() => openPdf(saved).catch((e) => toast(e.message))}>Descargar comprobante PDF</button>
          <button className="btn xl block" onClick={async () => { if (!(await sharePdf(saved))) { toast('Este navegador no permite compartir: se descargó el PDF'); openPdf(saved); } }}>
            Compartir (WhatsApp, correo…)
          </button>
          <button className="btn xl block dark" onClick={onExit}>Terminar</button>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      {step === 'worker' && (
        <>
          {head('¿A quién le entregas?', 1)}
          <WorkerPicker employees={employees} onPick={(e) => { setEmp(e); setStep('items'); }}
            onCreated={(e) => { setEmployees((l) => [...(l ?? []), e]); setEmp(e); setStep('items'); }} />
        </>
      )}

      {step === 'items' && emp && (
        <>
          {head('¿Qué EPP le entregas?', 2)}
          <p style={{ margin: 0, color: 'var(--muted)' }}>Toca cada EPP que se lleva. Si tiene tallas, elige la talla.</p>
          <div className="who-chip"><span className="avatar sm">{emp.name[0]}</span><div><b>{emp.name}</b><small>{[emp.rut, emp.cargo].filter(Boolean).join(' · ') || 'Sin RUT ni cargo'}</small></div></div>
          <ItemPicker products={products} lines={lines} setLines={setLines} />
          <div className="sticky-cta">
            <button className="btn xl block primary" disabled={!lines.length} onClick={() => setStep('sign')}>
              {lines.length ? `Seguir con ${lines.length} EPP ›` : 'Toca los EPP que vas a entregar'}
            </button>
          </div>
        </>
      )}

      {step === 'sign' && emp && (
        <>
          {head('Firma del trabajador', 3)}
          <details className="panel">
            <summary style={{ fontWeight: 700, cursor: 'pointer' }}>{emp.name} recibe {lines.length} EPP (ver detalle)</summary>
            <ul className="today-list" style={{ marginTop: 8 }}>
              {lines.map((l) => <li key={l.product.id}>✓ {l.product.family ?? l.product.name}{l.product.size && <b>&nbsp;· talla {l.product.size}</b>}</li>)}
            </ul>
            <p className="decl" style={{ marginTop: 10 }}>{DECLARACION}</p>
          </details>
          <div className="sign-wrap">
            <SignaturePad ref={sigRef} onChange={setSigned} />
            <span className="sign-hint">{emp.name} firma aquí con el dedo</span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => sigRef.current?.clear()}>Borrar firma</button>
          </div>
          <button className="btn xl block primary" disabled={!signed} onClick={async () => {
            const b = await sigRef.current?.toBlob();
            if (!b) return toast('Falta la firma');
            setSignature(b);
            setStep('photo');
          }}>Seguir ›</button>
        </>
      )}

      {step === 'photo' && emp && (
        <>
          {head('Foto de la entrega', 4)}
          <p style={{ margin: 0, fontSize: 18 }}>Saca una foto de <b>{emp.name}</b> con los EPP entregados.</p>
          <PhotoInput photo={photo} setPhoto={setPhoto} />
          <textarea className="note" placeholder="Observación (opcional, ej: reposición por desgaste)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} aria-label="Observación" />
          <button className="btn xl block primary" disabled={!photo || busy} onClick={save}>{busy ? 'Guardando…' : 'Guardar entrega y crear comprobante'}</button>
        </>
      )}
    </div>
  );
}

function WorkerPicker({ employees, onPick, onCreated }: { employees: Employee[] | null; onPick: (e: Employee) => void; onCreated: (e: Employee) => void }) {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const list = (employees ?? []).filter((e) => !q || norm(`${e.name} ${e.rut ?? ''} ${e.cargo ?? ''}`).includes(norm(q)));
  return (
    <>
      <input className="search" type="search" placeholder="Busca por nombre o RUT…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar trabajador" />
      <button className="btn xl block dark" onClick={() => setAdding(true)}>+ Trabajador nuevo</button>
      {employees === null ? <p className="empty">Cargando…</p> : (
        <div className="people">
          {list.map((e) => (
            <button key={e.id} className="person" onClick={() => onPick(e)}>
              <span className="avatar" aria-hidden="true">{e.name[0]}</span>
              <span style={{ textAlign: 'center', lineHeight: 1.2 }}>{e.name}</span>
              <small>{e.cargo ?? e.rut ?? ''}</small>
            </button>
          ))}
          {list.length === 0 && <p className="empty">No hay trabajadores con ese nombre. Toca “Trabajador nuevo”.</p>}
        </div>
      )}
      {adding && <EmployeeForm initial={{ name: q && !/\d/.test(q) ? q : '' }} onClose={() => setAdding(false)} onSaved={(e) => { setAdding(false); onCreated(e); }} />}
    </>
  );
}

export function EmployeeForm({ initial, onClose, onSaved }: { initial: Partial<Employee>; onClose: () => void; onSaved: (e: Employee) => void }) {
  const [e, setE] = useState(initial);
  const [busy, setBusy] = useState(false);
  const rutBad = !!e.rut && !validRut(e.rut);
  return (
    <Dialog title={initial.id ? `Editar · ${initial.name}` : 'Trabajador nuevo'} onClose={onClose}>
      <form style={{ display: 'contents' }} onSubmit={async (ev) => {
        ev.preventDefault();
        setBusy(true);
        try { onSaved(await store.saveEmployee({ ...e, name: (e.name ?? '').trim(), rut: e.rut?.trim() || null, cargo: e.cargo?.trim() || null })); }
        catch (x) { toast((x as Error).message); } finally { setBusy(false); }
      }}>
        <div className="field"><label htmlFor="en">Nombre y apellido</label><input id="en" required autoFocus value={e.name ?? ''} onChange={(x) => setE({ ...e, name: x.target.value })} /></div>
        <div className="row">
          <div className="field"><label htmlFor="er">RUT</label><input id="er" inputMode="text" placeholder="12.345.678-5" value={e.rut ?? ''} onChange={(x) => setE({ ...e, rut: formatRut(x.target.value) })} />
            {rutBad && <span className="hint" style={{ color: 'var(--danger)' }}>Revisa el RUT: el dígito verificador no calza</span>}</div>
          <div className="field"><label htmlFor="ec">Cargo / área</label><input id="ec" list="cargos" value={e.cargo ?? ''} onChange={(x) => setE({ ...e, cargo: x.target.value })} />
            <datalist id="cargos">{['Operario', 'Soldador', 'Mecánico', 'Maestro', 'Ayudante', 'Bodeguero', 'OOCC', 'Adquisiciones', 'Supervisor'].map((c) => <option key={c} value={c} />)}</datalist></div>
        </div>
        {initial.id && <label className="check-row"><input type="checkbox" checked={e.active ?? true} onChange={(x) => setE({ ...e, active: x.target.checked })} /> Activo</label>}
        <div className="actions"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy}>Guardar</button></div>
      </form>
    </Dialog>
  );
}

function ItemPicker({ products, lines, setLines }: { products: Product[]; lines: Line[]; setLines: (f: (l: Line[]) => Line[]) => void }) {
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Product[] | null>(null);

  const families = useMemo(() => {
    const m = new Map<string, Product[]>();
    for (const p of products) {
      const k = p.family ?? p.name;
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return [...m.entries()].map(([name, variants]) => ({ name, variants, category: variants[0].category ?? 'Otros' }));
  }, [products]);
  const cats = CAT_ORDER.filter((c) => families.some((f) => f.category === c));
  const shown = families.filter((f) => (!cat || f.category === cat) && (!q || norm(f.name).includes(norm(q))));
  const chosen = (f: { variants: Product[] }) => lines.find((l) => f.variants.some((v) => v.id === l.product.id))?.product ?? null;

  // Cada EPP se entrega de a 1 (un par de zapatos, un overol…). De cada tipo se elige una sola talla.
  const setFamily = (variants: Product[], p: Product | null) =>
    setLines((ls) => {
      const rest = ls.filter((l) => !variants.some((v) => v.id === l.product.id));
      return p ? [...rest, { product: p, qty: 1 }] : rest;
    });

  const tap = (variants: Product[]) => {
    if (variants.length === 1) setFamily(variants, chosen({ variants }) ? null : variants[0]);
    else setOpen(variants);
  };

  return (
    <>
      {lines.length > 0 && (
        <div className="cart">
          {lines.map((l) => (
            <div key={l.product.id} className="cart-line">
              <span className="check-dot" aria-hidden="true">✓</span>
              <span className="grow">{l.product.family ?? l.product.name}{l.product.size && <b> · talla {l.product.size}</b>}</span>
              <button className="btn" aria-label={`Quitar ${l.product.name}`} onClick={() => setLines((ls) => ls.filter((x) => x.product.id !== l.product.id))}>Quitar</button>
            </div>
          ))}
        </div>
      )}
      <div className="chips" role="tablist" aria-label="Tipo de EPP">
        <button role="tab" aria-selected={!cat} onClick={() => setCat('')}>Todos</button>
        {cats.map((c) => <button key={c} role="tab" aria-selected={cat === c} onClick={() => setCat(c)}>{c}</button>)}
      </div>
      <input className="search" type="search" placeholder="Buscar EPP…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar EPP" />
      <div className="epp-list">
        {shown.map((f) => {
          const stock = f.variants.reduce((a, v) => a + v.stock, 0);
          const sel = chosen(f);
          return (
            <button key={f.name} className={`epp-row ${sel ? 'on' : ''}`} onClick={() => tap(f.variants)} aria-pressed={!!sel}>
              <span className="epp-cat">{f.category}</span>
              <span className="grow">
                <b>{f.name}</b>
                <small className="num">{sel?.size ? `Talla ${sel.size} elegida` : f.variants.length > 1 ? `Tallas ${f.variants.map((v) => v.size).join(', ')}` : `Quedan ${fmt(stock)} ${f.variants[0].unit}`}</small>
              </span>
              {sel ? <span className="qty-pill" aria-hidden="true">✓</span> : <span className="plus" aria-hidden="true">+</span>}
            </button>
          );
        })}
      </div>
      {open && <SizeDialog variants={open} selected={chosen({ variants: open })} onClose={() => setOpen(null)}
        onPick={(p) => { setFamily(open, p); setOpen(null); }} />}
    </>
  );
}

function SizeDialog({ variants, selected, onClose, onPick }: { variants: Product[]; selected: Product | null; onClose: () => void; onPick: (p: Product | null) => void }) {
  return (
    <Dialog title={variants[0].family ?? variants[0].name} onClose={onClose}>
      <div style={{ fontWeight: 700 }}>Toca la talla</div>
      <div className="sizes">
        {variants.map((v) => (
          <button key={v.id} className={selected?.id === v.id ? 'on' : ''} onClick={() => onPick(v)}>
            <b>{v.size}</b><small className="num">{v.stock > 0 ? `quedan ${fmt(v.stock)}` : 'sin stock'}</small>
          </button>
        ))}
      </div>
      <div className="actions">
        {selected && <button className="btn danger" onClick={() => onPick(null)}>No entregar este EPP</button>}
        <button className="btn" onClick={onClose}>Cancelar</button>
      </div>
    </Dialog>
  );
}

function PhotoInput({ photo, setPhoto }: { photo: Blob | null; setPhoto: (b: Blob | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const url = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  return (
    <>
      <input ref={ref} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setPhoto(f); e.target.value = ''; }} />
      {url ? (
        <div className="photo-preview">
          <img src={url} alt="Foto de la entrega" />
          <button className="btn" onClick={() => ref.current?.click()}>Sacar otra</button>
        </div>
      ) : (
        <button className="photo-btn" style={{ minHeight: 160 }} onClick={() => ref.current?.click()}>{Icon.camera} Sacar foto</button>
      )}
    </>
  );
}
