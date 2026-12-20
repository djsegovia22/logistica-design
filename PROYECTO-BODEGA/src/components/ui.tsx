import { useEffect, useState, type ReactNode } from 'react';
import type { Product } from '../data/types';

export const Icon = {
  in: (
    <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 26 32 12l24 14v28H8z" /><path d="M32 22v20" /><path d="m23 34 9 9 9-9" />
    </svg>
  ),
  out: (
    <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 26 32 12l24 14v28H8z" /><path d="M32 46V26" /><path d="m23 34 9-9 9 9" />
    </svg>
  ),
  scan: (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" aria-hidden="true">
      <path d="M6 14V8a2 2 0 0 1 2-2h6M34 6h6a2 2 0 0 1 2 2v6M42 34v6a2 2 0 0 1-2 2h-6M14 42H8a2 2 0 0 1-2-2v-6" />
      <path d="M14 16v16M20 16v16M26 16v16M33 16v16" />
    </svg>
  ),
  camera: (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="4" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 16h8l4-6h12l4 6h8v24H6z" /><circle cx="24" cy="27" r="7" />
    </svg>
  ),
  helmet: (
    <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 42a22 22 0 0 1 44 0" /><path d="M6 42h52v6H6z" /><path d="M26 21v-5h12v5" /><path d="M32 16v12" />
    </svg>
  ),
  check: (
    <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m14 33 12 12 24-26" />
    </svg>
  ),
};

export function Brand({ size = 18 }: { size?: number }) {
  return <span className="brand" style={{ fontSize: size }}>DESIGN</span>;
}

/** Foto del producto o, si no tiene, sus iniciales. */
export function ProductPhoto({ p, url, className = '' }: { p: Pick<Product, 'name'>; url?: string | null; className?: string }) {
  const ini = p.name.split(/\s+/).filter((w) => /^[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <div className={`ph ${className}`}>
      {url ? <img src={url} alt="" loading="lazy" /> : <span className="ini" aria-hidden="true">{ini}</span>}
    </div>
  );
}

export function stockState(p: Product): 'zero' | 'low' | 'ok' {
  if (p.stock <= 0) return 'zero';
  if (p.stock <= p.min_stock) return 'low';
  return 'ok';
}

export const fmt = (n: number) => new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format(n);
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="dlg-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dlg" role="dialog" aria-modal="true" aria-label={title}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

let toastSet: ((s: string | null) => void) | null = null;
export function toast(msg: string) {
  toastSet?.(msg);
}
export function ToastHost() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    toastSet = setMsg;
    return () => { toastSet = null; };
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3200);
    return () => clearTimeout(t);
  }, [msg]);
  return msg ? <div className="toast" role="status">{msg}</div> : null;
}

/** Convierte rutas de fotos guardadas en URLs que se pueden mostrar. */
import { store } from '../data';
export function usePhotos(urls: (string | null | undefined)[]) {
  const [map, setMap] = useState<Record<string, string>>({});
  const key = urls.filter(Boolean).join('|');
  useEffect(() => {
    const list = urls.filter((u): u is string => !!u);
    if (!list.length) return;
    let alive = true;
    store.resolvePhotos(list).then((m) => alive && setMap((old) => ({ ...old, ...m })));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (u: string | null | undefined) => (u ? map[u] ?? null : null);
}
