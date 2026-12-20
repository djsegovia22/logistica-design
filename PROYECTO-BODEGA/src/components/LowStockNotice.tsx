import { useEffect, useState } from 'react';
import { store, type NotifyConfig, type Product } from '../data';
import { alertText, mailLink, waLink } from '../report';

/** Después de una salida o entrega: si algo quedó bajo el mínimo, lo muestra y permite avisar con un toque. */
export function LowStockNotice({ productIds }: { productIds: string[] }) {
  const [low, setLow] = useState<Product[]>([]);
  const [cfg, setCfg] = useState<NotifyConfig | null>(null);
  const key = productIds.join('|');
  useEffect(() => {
    store.listProducts().then((ps) => setLow(ps.filter((p) => productIds.includes(p.id) && p.stock <= p.min_stock))).catch(() => {});
    store.getConfig().then(setCfg).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!low.length) return null;
  const text = alertText(low);
  return (
    <div className="warn-box" role="status" style={{ textAlign: 'left', width: '100%' }}>
      <b>Quedó poco stock</b>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {low.map((p) => <li key={p.id}>{p.name}: {p.stock <= 0 ? 'sin stock' : `quedan ${p.stock}`}</li>)}
      </ul>
      {cfg?.alerts_on && (cfg.whatsapp.length > 0 || cfg.emails.length > 0) ? (
        <div className="toolbar">
          {cfg.whatsapp.map((ph) => <a key={ph} className="btn" href={waLink(ph, text)} target="_blank" rel="noreferrer">Avisar por WhatsApp</a>)}
          {cfg.emails.length > 0 && <a className="btn" href={mailLink(cfg.emails, 'DESIGN · Alerta de stock', text)}>Avisar por correo</a>}
        </div>
      ) : <span style={{ fontSize: 14 }}>Avísale al administrador para reponer.</span>}
    </div>
  );
}
