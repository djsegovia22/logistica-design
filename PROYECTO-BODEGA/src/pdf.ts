// Comprobante formal de entrega de EPP en PDF (tamaño carta/A4, se puede imprimir o enviar por WhatsApp).
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { store, type Delivery } from './data';
import { blobToDataUrl } from './data/image';

const AMBER: [number, number, number] = [250, 179, 27];
const INK: [number, number, number] = [43, 43, 43];
const MUTED: [number, number, number] = [108, 117, 125];

export const DECLARACION =
  'Declaro haber recibido de la empresa, en forma gratuita, los elementos de protección personal (EPP) detallados en este comprobante, ' +
  'nuevos o en buen estado y adecuados a mi talla. Me comprometo a usarlos correctamente durante toda mi jornada de trabajo, a cuidarlos ' +
  'y a solicitar su reposición cuando se deterioren o pierdan, conforme al Reglamento Interno de Orden, Higiene y Seguridad, ' +
  'al artículo 53 del D.S. N° 594 y a la Ley N° 16.744.';

async function toDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  const resolved = (await store.resolvePhotos([url]))[url] ?? url;
  try {
    const r = await fetch(resolved);
    return await blobToDataUrl(await r.blob());
  } catch {
    return null;
  }
}

function size(dataUrl: string): Promise<{ w: number; h: number }> {
  return new Promise((res) => {
    const i = new Image();
    i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight });
    i.onerror = () => res({ w: 4, h: 3 });
    i.src = dataUrl;
  });
}

/** Encaja una imagen dentro de un recuadro, centrada y sin deformar. */
async function fit(doc: jsPDF, data: string, x: number, y: number, w: number, h: number) {
  const s = await size(data);
  const k = Math.min(w / s.w, h / s.h);
  const iw = s.w * k, ih = s.h * k;
  const fmt = data.startsWith('data:image/png') ? 'PNG' : 'JPEG';
  doc.addImage(data, fmt, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih, undefined, 'FAST');
}

export const folioText = (n: number) => `N° ${String(n).padStart(6, '0')}`;

export async function deliveryPdf(d: Delivery): Promise<Blob> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const W = doc.internal.pageSize.getWidth();
  const M = 16;
  const date = new Date(d.created_at);

  // Encabezado
  doc.setFillColor(...INK);
  doc.rect(0, 0, W, 26, 'F');
  doc.setFillColor(...AMBER);
  doc.rect(0, 26, W, 1.6, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setCharSpace(2.2);
  doc.text('DESIGN', M, 16);
  doc.setCharSpace(0);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(220, 220, 220);
  doc.text('CONTROL DE BODEGA · EPP', M, 21);
  doc.setTextColor(...AMBER);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(folioText(d.folio), W - M, 14, { align: 'right' });
  doc.setTextColor(220, 220, 220);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(date.toLocaleString('es-CL', { dateStyle: 'long', timeStyle: 'short' }), W - M, 20, { align: 'right' });

  // Título
  doc.setTextColor(...INK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('COMPROBANTE DE ENTREGA DE ELEMENTOS', W / 2, 40, { align: 'center' });
  doc.text('DE PROTECCIÓN PERSONAL (EPP)', W / 2, 46.5, { align: 'center' });

  // Datos
  let y = 54;
  doc.setDrawColor(209, 213, 219);
  doc.setFillColor(248, 249, 250);
  doc.roundedRect(M, y, W - 2 * M, 30, 2, 2, 'FD');
  const field = (label: string, value: string, x: number, yy: number) => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
    doc.text(label.toUpperCase(), x, yy);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...INK);
    doc.text(value || '-', x, yy + 5.5);
  };
  const col2 = M + (W - 2 * M) / 2 + 4;
  field('Trabajador', d.employee_name, M + 5, y + 8);
  field('RUT', d.employee_rut ?? '', col2, y + 8);
  field('Cargo / área', d.employee_cargo ?? '', M + 5, y + 21);
  field('Entregado por', d.worker_name, col2, y + 21);
  y += 38;

  // Detalle
  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M },
    head: [['#', 'Elemento de protección personal', 'Talla']],
    body: d.items.map((it, i) => [String(i + 1), it.size ? it.name.replace(/\s+(talla\s+\S+|n°\s*\d+)$/i, '') : it.name, it.size ?? '-']),
    styles: { font: 'helvetica', fontSize: 10, cellPadding: 2.6, textColor: INK, lineColor: [229, 231, 235], lineWidth: 0.2 },
    headStyles: { fillColor: INK, textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 249, 250] },
    columnStyles: { 0: { cellWidth: 10, halign: 'center' }, 2: { cellWidth: 28, halign: 'center' } },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  const ensure = (need: number) => {
    if (y + need > doc.internal.pageSize.getHeight() - 18) { doc.addPage(); y = 20; }
  };

  if (d.note) {
    ensure(14);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...MUTED);
    doc.text('OBSERVACIÓN', M, y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...INK);
    const lines = doc.splitTextToSize(d.note, W - 2 * M);
    doc.text(lines, M, y + 5);
    y += 6 + lines.length * 4.6;
  }

  // Declaración
  ensure(30);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...MUTED);
  doc.text('DECLARACIÓN DEL TRABAJADOR', M, y);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...INK);
  const decl = doc.splitTextToSize(DECLARACION, W - 2 * M);
  doc.text(decl, M, y + 5, { lineHeightFactor: 1.35 });
  y += 8 + decl.length * 4.5;

  // Firma y foto
  ensure(72);
  const [sig, photo] = await Promise.all([toDataUrl(d.signature_url), toDataUrl(d.photo_url)]);
  const boxW = (W - 2 * M - 8) / 2;
  const boxH = 52;
  doc.setDrawColor(209, 213, 219);
  doc.roundedRect(M, y, boxW, boxH + 16, 2, 2, 'S');
  doc.roundedRect(M + boxW + 8, y, boxW, boxH + 16, 2, 2, 'S');
  if (sig) await fit(doc, sig, M + 4, y + 3, boxW - 8, boxH - 8);
  doc.setDrawColor(...INK);
  doc.line(M + 8, y + boxH - 3, M + boxW - 8, y + boxH - 3);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...INK);
  doc.text('Firma del trabajador', M + boxW / 2, y + boxH + 3, { align: 'center' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
  doc.text(`${d.employee_name}${d.employee_rut ? ' · RUT ' + d.employee_rut : ''}`, M + boxW / 2, y + boxH + 8, { align: 'center' });
  if (photo) await fit(doc, photo, M + boxW + 12, y + 3, boxW - 8, boxH + 2);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...INK);
  doc.text('Registro fotográfico de la entrega', M + boxW + 8 + boxW / 2, y + boxH + 10, { align: 'center' });

  // Pie
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    const H = doc.internal.pageSize.getHeight();
    doc.setDrawColor(...AMBER);
    doc.setLineWidth(0.6);
    doc.line(M, H - 13, W - M, H - 13);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    doc.text(`Comprobante ${folioText(d.folio)} · generado por DESIGN Control de Bodega · ${date.toLocaleString('es-CL')}`, M, H - 8);
    doc.text(`Página ${i} de ${pages}`, W - M, H - 8, { align: 'right' });
  }
  return doc.output('blob');
}

export const pdfName = (d: Delivery) =>
  `Entrega_EPP_${String(d.folio).padStart(6, '0')}_${d.employee_name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_')}.pdf`;

/** Abre el PDF (o lo descarga si el navegador no puede mostrarlo). */
export async function openPdf(d: Delivery) {
  const blob = await deliveryPdf(d);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = pdfName(d);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Comparte el PDF con las apps del teléfono (WhatsApp, correo…) si el navegador lo permite. */
export async function sharePdf(d: Delivery): Promise<boolean> {
  const blob = await deliveryPdf(d);
  const file = new File([blob], pdfName(d), { type: 'application/pdf' });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: `Entrega EPP ${folioText(d.folio)}` });
      return true;
    } catch { return true; /* el usuario canceló */ }
  }
  return false;
}
