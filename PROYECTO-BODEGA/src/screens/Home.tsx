import { useEffect, useState } from 'react';
import { store, type Movement, type Session } from '../data';
import { fmt, fmtTime, Icon } from '../components/ui';

export function Home({ session, onStart, onEpp }: { session: Session; onStart: (t: 'in' | 'out') => void; onEpp: () => void }) {
  const [today, setToday] = useState<Movement[] | null>(null);
  useEffect(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    store.listMovements({ from: start.toISOString(), worker_id: session.worker.id, limit: 20 }).then(setToday).catch(() => setToday([]));
  }, [session.worker.id]);

  return (
    <div className="page">
      <div className="hello">Hola,<b>{session.worker.name}</b></div>
      <button className="big epp" onClick={onEpp}>
        {Icon.helmet}
        <div><strong>ENTREGA EPP</strong><span>Entregar EPP a un trabajador, con firma y foto</span></div>
      </button>
      <button className="big in" onClick={() => onStart('in')}>
        {Icon.in}
        <div><strong>ENTRADA</strong><span>Llegó mercadería a la bodega</span></div>
      </button>
      <button className="big out" onClick={() => onStart('out')}>
        {Icon.out}
        <div><strong>SALIDA</strong><span>Sale algo de la bodega</span></div>
      </button>
      <div className="panel">
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Lo que registraste hoy</div>
        {today === null ? <div className="empty">Cargando…</div> : today.length === 0 ? (
          <div style={{ color: 'var(--muted)' }}>Todavía nada. Toca ENTRADA o SALIDA para empezar.</div>
        ) : (
          <ul className="today-list">
            {today.map((m) => (
              <li key={m.id}>
                <span className={`tag ${m.type}`}>{m.type === 'in' ? 'Entró' : m.type === 'out' ? 'Salió' : 'Ajuste'}</span>
                <span style={{ flex: 1 }}><b className="num">{fmt(Math.abs(m.qty))}</b> {m.unit} · {m.product_name}</span>
                <span className="num" style={{ color: 'var(--muted)' }}>{fmtTime(m.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
