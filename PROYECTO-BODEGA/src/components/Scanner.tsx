import { useEffect, useRef, useState } from 'react';

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

/** Escáner de código de barras con la cámara trasera. Usa el lector nativo si existe; si no, ZXing. */
export function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let stop = () => {};
    let alive = true;
    const done = (code: string) => {
      if (!alive) return;
      alive = false;
      navigator.vibrate?.(80);
      stop();
      onCode(code);
    };
    (async () => {
      try {
        const BD = (window as unknown as { BarcodeDetector?: new (o: object) => Detector }).BarcodeDetector;
        if (BD) {
          const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
          stop = () => stream.getTracks().forEach((t) => t.stop());
          if (!alive) return stop();
          const v = video.current!;
          v.srcObject = stream;
          await v.play();
          const det = new BD({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code', 'itf'] });
          const tick = async () => {
            if (!alive) return;
            try {
              const r = await det.detect(v);
              if (r[0]?.rawValue) return done(r[0].rawValue);
            } catch { /* cuadro vacío */ }
            setTimeout(tick, 180);
          };
          tick();
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          const reader = new BrowserMultiFormatReader();
          const ctl = await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video.current!, (res) => {
            if (res) done(res.getText());
          });
          stop = () => ctl.stop();
          if (!alive) stop();
        }
      } catch (e) {
        const name = (e as Error).name;
        setErr(name === 'NotAllowedError'
          ? 'No hay permiso para usar la cámara. Elige el producto por foto o búscalo por nombre.'
          : 'No se pudo abrir la cámara en este equipo. Elige el producto por foto o búscalo por nombre.');
      }
    })();
    return () => { alive = false; stop(); };
  }, [onCode]);

  return (
    <div className="scanner" role="dialog" aria-label="Escanear código">
      <video ref={video} playsInline muted />
      {!err && <div className="frame" />}
      <div className="bar">
        <div style={{ fontSize: 18, fontWeight: 700 }}>{err ?? 'Apunta al código de barras'}</div>
        <button className="btn primary xl block" onClick={onClose}>Volver</button>
      </div>
    </div>
  );
}
