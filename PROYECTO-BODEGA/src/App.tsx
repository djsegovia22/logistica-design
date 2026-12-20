import { useCallback, useEffect, useState } from 'react';
import { store, type Session } from './data';
import { Brand, ToastHost } from './components/ui';
import { Login } from './screens/Login';
import { Home } from './screens/Home';
import { Move } from './screens/Move';
import { Admin } from './screens/Admin';
import { Entrega } from './screens/Entrega';

type View = { k: 'login' } | { k: 'home' } | { k: 'move'; t: 'in' | 'out' } | { k: 'entrega' } | { k: 'adminLogin' } | { k: 'admin' };

const IDLE_MS = 5 * 60 * 1000; // en un equipo compartido, se cierra la sesión sola tras 5 min sin uso

export default function App() {
  const [view, setView] = useState<View>({ k: 'login' });
  const [session, setSession] = useState<Session | null>(null);

  // al abrir la app siempre se entra con celular + PIN (no queda nadie conectado de antes)
  useEffect(() => { store.logout().catch(() => {}); }, []);

  const logout = useCallback(() => { setSession(null); setView({ k: 'login' }); store.logout().catch(() => {}); }, []);

  // cierre automático por inactividad (no en medio de guardar: solo cuenta toques/teclas)
  useEffect(() => {
    if (!session) return;
    let t = setTimeout(logout, IDLE_MS);
    const bump = () => { clearTimeout(t); t = setTimeout(logout, IDLE_MS); };
    const evs = ['pointerdown', 'keydown', 'scroll'];
    evs.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    return () => { clearTimeout(t); evs.forEach((e) => window.removeEventListener(e, bump)); };
  }, [session, logout]);

  // El panel lo abre un usuario con rol Administrador (entra con su celular y PIN, y toca "Panel").
  const openAdmin = () => setView({ k: session?.worker.role === 'admin' ? 'admin' : 'adminLogin' });

  let body;
  switch (view.k) {
    case 'adminLogin':
      body = <AdminGate onBack={() => setView({ k: session ? 'home' : 'login' })} />;
      break;
    case 'admin':
      body = <Admin onExit={() => setView({ k: session ? 'home' : 'login' })} />;
      break;
    case 'login':
      body = <Login onLogin={(worker, pin) => { setSession({ worker, pin }); setView({ k: 'home' }); }} />;
      break;
    default:
      body = session && (
        <>
          <header className="topbar">
            <div><Brand /><div className="sub">Bodega</div></div>
            <span className="spacer" />
            <div className="who">{session.worker.name}<small>{session.worker.role === 'admin' ? 'Administrador' : 'Usuario'}</small></div>
            {session.worker.role === 'admin' && <button className="icon-btn" onClick={openAdmin}>Panel</button>}
            <button className="icon-btn" onClick={logout}>Salir</button>
          </header>
          {view.k === 'home' && <Home session={session} onStart={(t) => setView({ k: 'move', t })} onEpp={() => setView({ k: 'entrega' })} />}
          {view.k === 'entrega' && <Entrega session={session} onExit={() => setView({ k: 'home' })} />}
          {view.k === 'move' && <Move session={session} type={view.t} onExit={() => setView({ k: 'home' })} />}
        </>
      );
  }

  return <>{body}<ToastHost /></>;
}

function AdminGate({ onBack }: { onBack: () => void }) {
  return (
    <div className="login">
      <div className="login-card" style={{ textAlign: 'center' }}>
        <div className="login-head"><Brand size={30} /><span className="brand-bar" /></div>
        <p style={{ margin: 0 }}>Para ver el panel, entra con tu celular y PIN de <b>administrador</b> y toca <b>Panel</b> arriba.</p>
        <p style={{ margin: 0, color: 'var(--muted)', fontSize: 14 }}>Si tu usuario no es administrador, pídele a un administrador que te cambie el rol en Panel → Usuarios.</p>
        <button className="btn primary block" onClick={onBack}>Volver</button>
      </div>
    </div>
  );
}
