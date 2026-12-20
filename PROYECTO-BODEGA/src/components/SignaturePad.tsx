import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export interface SignatureHandle {
  clear(): void;
  toBlob(): Promise<Blob | null>;
}

/** Recuadro para firmar con el dedo. Avisa con onChange(true) cuando ya hay una firma razonable. */
export const SignaturePad = forwardRef<SignatureHandle, { onChange: (signed: boolean) => void }>(function SignaturePad({ onChange }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const length = useRef(0);
  const last = useRef<{ x: number; y: number } | null>(null);

  const setup = () => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    c.width = Math.round(r.width * dpr);
    c.height = Math.round(r.height * dpr);
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.lineWidth = 2.6;
    g.strokeStyle = '#111827';
    length.current = 0;
    onChange(false);
  };

  useEffect(() => {
    setup();
    // si el teléfono se gira, el recuadro cambia de tamaño y hay que firmar de nuevo
    const ro = new ResizeObserver(() => { if (length.current === 0) setup(); });
    ro.observe(canvas.current!);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(ref, () => ({
    clear: setup,
    toBlob: () => new Promise((res) => {
      if (length.current === 0) return res(null);
      // exportamos con fondo blanco para que se vea bien en el PDF
      const c = canvas.current!;
      const out = document.createElement('canvas');
      out.width = c.width;
      out.height = c.height;
      const g = out.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, out.width, out.height);
      g.drawImage(c, 0, 0);
      out.toBlob((b) => res(b), 'image/png');
    }),
  }));

  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <canvas
      ref={canvas}
      className="sign-pad"
      aria-label="Recuadro para firmar"
      onPointerDown={(e) => {
        canvas.current!.setPointerCapture(e.pointerId);
        last.current = pos(e);
        const g = canvas.current!.getContext('2d')!;
        g.beginPath();
        g.arc(last.current.x, last.current.y, 1.2, 0, Math.PI * 2);
        g.fillStyle = '#111827';
        g.fill();
      }}
      onPointerMove={(e) => {
        if (!last.current) return;
        const p = pos(e);
        const g = canvas.current!.getContext('2d')!;
        g.beginPath();
        g.moveTo(last.current.x, last.current.y);
        g.lineTo(p.x, p.y);
        g.stroke();
        length.current += Math.hypot(p.x - last.current.x, p.y - last.current.y);
        last.current = p;
        if (length.current > 40) onChange(true);
      }}
      onPointerUp={() => { last.current = null; }}
      onPointerCancel={() => { last.current = null; }}
    />
  );
});
