import { useEffect, useState } from 'react';
import { store, type Worker } from '../data';
import { formatPhone, normPhone, validPhone } from '../data/phone';
import { Brand } from '../components/ui';

const LAST = 'design-bodega-ultimo-celular';
const readLast = () => { try { return localStorage.getItem(LAST) ?? ''; } catch { return ''; } };
const saveLast = (v: string) => { try { localStorage.setItem(LAST, v); } catch { /* sin almacenamiento */ } };

/** Entrada: celular (se recuerda en el equipo) + PIN de 4 números. */
export function Login({ onLogin }: { onLogin: (w: Worker, pin: string) => void }) {
  const [phone, setPhone] = useState(() => normPhone(readLast()));
  const [step, setStep] = useState<'phone' | 'pin'>(() => (validPhone(readLast()) ? 'pin' : 'phone'));
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);

  const fail = (msg: string) => {
    setErr(msg);
    setShake(true);
    navigator.vibrate?.([60, 40, 60]);
    setTimeout(() => { setShake(false); setPin(''); }, 400);
  };

  const press = async (d: string) => {
    if (busy) return;
    setErr('');
    if (step === 'phone') { setPhone((p) => (p + d).slice(0, 9)); return; }
    const next = (pin + d).slice(0, 4);
    setPin(next);
    if (next.length === 4) {
      setBusy(true);
      try {
        const w = await store.loginPhone(phone, next);
        saveLast(phone);
        onLogin(w, next);
      } catch (e) {
        fail((e as Error).message);
      } finally {
        setBusy(false);
      }
    }
  };
  const back = () => (step === 'phone' ? setPhone((p) => p.slice(0, -1)) : setPin((p) => p.slice(0, -1)));
  const nextStep = () => {
    if (!validPhone(phone)) { setErr('El celular tiene 9 números y empieza con 9'); return; }
    setErr(''); setPin(''); setStep('pin');
  };
  const changePhone = () => { setStep('phone'); setPhone(''); setPin(''); setErr(''); };

  // teclado físico (útil en computador)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') back();
      else if (e.key === 'Enter' && step === 'phone') nextStep();
      else if (e.key === 'Escape' && step === 'pin') changePhone();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const shown = phone.padEnd(9, '·');
  return (
    <div className="login">
      <div className="login-card">
        <div className="login-head">
          <Brand size={34} />
          <span className="brand-bar" />
          <p>{step === 'phone' ? 'Escribe tu número de celular' : 'Escribe tu PIN de 4 números'}</p>
        </div>

        {step === 'phone' ? (
          <div className="phone-display" aria-live="polite" aria-label={`Celular ${phone}`}>
            <span className="cc">+56</span> {shown.slice(0, 1)} {shown.slice(1, 5)} {shown.slice(5)}
          </div>
        ) : (
          <>
            <button className="phone-chip" onClick={changePhone}>{formatPhone(phone)} <span>Cambiar</span></button>
            <div className={`pin-dots ${shake ? 'shake' : ''}`} aria-label={`${pin.length} de 4 números`}>
              {[0, 1, 2, 3].map((i) => <span key={i} className={i < pin.length ? 'on' : ''} />)}
            </div>
          </>
        )}
        <p className="error" role="alert">{err}</p>
        <div className="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button key={d} onClick={() => press(d)} disabled={busy}>{d}</button>
          ))}
          <button className="muted" onClick={back} aria-label="Borrar">⌫ Borrar</button>
          <button onClick={() => press('0')} disabled={busy}>0</button>
          {step === 'phone'
            ? <button className="go" onClick={nextStep} disabled={phone.length < 9}>Seguir ›</button>
            : <span />}
        </div>
        {busy && <p className="empty" style={{ margin: 0, textAlign: 'center' }}>Entrando…</p>}
      </div>

      {store.mode === 'demo' && (
        <p className="demo-note">
          <b>Modo demo</b>: los datos se guardan solo en este navegador. Usuario inicial: <b>Javier Segovia</b>, celular <b>9 1234 5678</b>, PIN <b>1111</b> (administrador).
        </p>
      )}
    </div>
  );
}
