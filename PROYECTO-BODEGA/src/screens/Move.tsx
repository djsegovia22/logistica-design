import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { store, type Movement, type Product, type Session } from '../data';
import { fmt, Icon, ProductPhoto, toast, usePhotos } from '../components/ui';
import { Scanner } from '../components/Scanner';
import { LowStockNotice } from '../components/LowStockNotice';

type Step = 'product' | 'qty' | 'photo' | 'done';

export function Move({ session, type, onExit }: { session: Session; type: 'in' | 'out'; onExit: () => void }) {
  const [step, setStep] = useState<Step>('product');
  const [products, setProducts] = useState<Product[] | null>(null);
  const [q, setQ] = useState('');
  const [scan, setScan] = useState(false);
  const [prod, setProd] = useState<Product | null>(null);
  const [qty, setQty] = useState(1);
  const [overOk, setOverOk] = useState(false);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Movement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  const isIn = type === 'in';
  const label = isIn ? 'ENTRADA' : 'SALIDA';

  useEffect(() => { store.listProducts().then(setProducts).catch((e) => toast(e.message)); }, []);
  const photoOf = usePhotos(products?.map((p) => p.photo_url) ?? []);

  const filtered = useMemo(() => {
    if (!products) return [];
    const t = q.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (!t) return products;
    return products.filter((p) =>
      (p.name + ' ' + (p.code ?? '') + ' ' + (p.category ?? '')).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(t));
  }, [products, q]);

  const choose = (p: Product) => { setProd(p); setQty(1); setOverOk(false); setStep('qty'); };

  const onCode = useCallback((code: string) => {
    setScan(false);
    const p = products?.find((x) => x.code === code);
    if (p) choose(p);
    else { setQ(code); toast(`No encontré el código ${code}. Búscalo por foto o nombre.`); }
  }, [products]);

  const back = () => {
    if (step === 'product') onExit();
    else if (step === 'qty') setStep('product');
    else if (step === 'photo') setStep('qty');
  };

  const over = !isIn && prod ? qty > prod.stock : false;

  const save = async () => {
    if (!prod) return;
    setBusy(true);
    try {
      const m = await store.createMovement(session, { type, product_id: prod.id, qty, note, photo });
      setSaved(m);
      setStep('done');
      navigator.vibrate?.(120);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const again = () => {
    setProd(null); setQty(1); setPhoto(null); setNote(''); setQ(''); setSaved(null); setOverOk(false);
    setStep('product');
    store.listProducts().then(setProducts);
  };

  // volver solo al inicio después de un rato en la pantalla de "listo"
  useEffect(() => {
    if (step !== 'done') return;
    const t = setTimeout(onExit, 15000);
    return () => clearTimeout(t);
  }, [step, onExit]);

  const head = (title: string, n: number) => (
    <div className="step-head">
      <button className="back" onClick={back} aria-label="Volver">‹</button>
      <div>
        <h2>{title}</h2>
        <span className={`tag ${type}`}>{label} · paso {n} de 3</span>
      </div>
    </div>
  );

  if (step === 'done' && saved && prod) {
    return (
      <div className="page">
        <div className="done">
          <div className="check" style={{ background: isIn ? 'var(--in)' : '#2b2b2b', color: isIn ? '#fff' : 'var(--primary)' }}>{Icon.check}</div>
          <h2>¡Listo!</h2>
          <p style={{ fontSize: 20, color: 'var(--ink)' }}>
            {isIn ? 'Entraron' : 'Salieron'} <b className="num">{fmt(saved.qty)} {saved.unit}</b> de <b>{saved.product_name}</b>
          </p>
          <p>Ahora quedan <b className="num">{fmt(saved.stock_after)} {saved.unit}</b> en bodega.</p>
          {saved.over_stock && <p style={{ color: 'var(--danger)', fontWeight: 700 }}>Quedó registrado que salió más de lo que había.</p>}
          {!isIn && <LowStockNotice productIds={[saved.product_id]} />}
          <button className={`btn xl block ${isIn ? 'dark' : 'primary'}`} onClick={again}>Registrar otra {isIn ? 'entrada' : 'salida'}</button>
          <button className="btn xl block" onClick={onExit}>Terminar</button>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      {step === 'product' && (
        <>
          {head('¿Qué producto?', 1)}
          <button className="scan-btn" onClick={() => setScan(true)}>{Icon.scan} Escanear código</button>
          <div className="or">o búscalo por foto o nombre</div>
          <input className="search" type="search" placeholder="Escribe parte del nombre…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar producto" />
          {products === null ? <p className="empty">Cargando productos…</p> : (
            <div className="grid-products">
              {filtered.map((p) => (
                <button key={p.id} className="pcard" onClick={() => choose(p)}>
                  <ProductPhoto p={p} url={photoOf(p.photo_url)} />
                  <div className="body">
                    <span className="name">{p.name}</span>
                    <span className="stock num">Hay {fmt(p.stock)} {p.unit}</span>
                  </div>
                </button>
              ))}
              {filtered.length === 0 && <p className="empty">No hay productos con ese nombre.</p>}
            </div>
          )}
          {scan && <Scanner onCode={onCode} onClose={() => setScan(false)} />}
        </>
      )}

      {step === 'qty' && prod && (
        <>
          {head('¿Cuántos?', 2)}
          <div className="chosen">
            <ProductPhoto p={prod} url={photoOf(prod.photo_url)} />
            <div><div className="name">{prod.name}</div><div className="stock num">Hay {fmt(prod.stock)} {prod.unit}</div></div>
          </div>
          <div className="qty">
            <button onClick={() => { setQty((n) => Math.max(1, n - 1)); setOverOk(false); }} aria-label="Uno menos">−</button>
            <input className="num" inputMode="numeric" value={qty} aria-label="Cantidad"
              onChange={(e) => { const n = parseInt(e.target.value.replace(/\D/g, ''), 10); setQty(Number.isFinite(n) ? Math.max(1, n) : 1); setOverOk(false); }} />
            <button onClick={() => { setQty((n) => n + 1); setOverOk(false); }} aria-label="Uno más">+</button>
          </div>
          <div className="qty-unit">{prod.unit}</div>
          <div className="quick">
            {[5, 10, 20, 50].map((n) => <button key={n} onClick={() => { setQty(n); setOverOk(false); }}>{n}</button>)}
          </div>
          {over && (
            <div className="warn-box" role="alert">
              <b>¡Ojo! Solo hay {fmt(prod.stock)} {prod.unit} registrados.</b>
              <span>Estás sacando {fmt(qty)}. Revisa la cantidad. Si de verdad salen {fmt(qty)}, quedará marcado para que el administrador revise el stock.</span>
              <label className="check-row" style={{ fontWeight: 700 }}>
                <input type="checkbox" checked={overOk} onChange={(e) => setOverOk(e.target.checked)} style={{ width: 26, height: 26 }} />
                Sí, salen {fmt(qty)} igual
              </label>
            </div>
          )}
          <button className={`btn xl block ${isIn ? 'dark' : 'primary'}`} disabled={over && !overOk} onClick={() => setStep('photo')}>Seguir ›</button>
        </>
      )}

      {step === 'photo' && prod && (
        <>
          {head('Foto (opcional)', 3)}
          <p className="summary">
            {isIn ? 'Entran' : 'Salen'} <b className="num">{fmt(qty)} {prod.unit}</b><br />de <b>{prod.name}</b>
          </p>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) setPhoto(f); e.target.value = ''; }} />
          {photoUrl ? (
            <div className="photo-preview">
              <img src={photoUrl} alt="Foto del movimiento" />
              <button className="btn" onClick={() => setPhoto(null)}>Quitar</button>
            </div>
          ) : (
            <button className="photo-btn" onClick={() => fileRef.current?.click()}>{Icon.camera} Sacar foto</button>
          )}
          <textarea className="note" placeholder={isIn ? 'Nota (ej: guía de despacho, proveedor)' : 'Nota (ej: para qué máquina u obra)'}
            value={note} onChange={(e) => setNote(e.target.value)} rows={2} aria-label="Nota" />
          <button className={`btn xl block ${isIn ? 'dark' : 'primary'}`} disabled={busy} onClick={save}>
            {busy ? 'Guardando…' : `Guardar ${label.toLowerCase()}`}
          </button>
        </>
      )}
    </div>
  );
}
