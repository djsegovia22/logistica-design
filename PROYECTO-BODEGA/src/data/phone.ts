// Celulares de Chile: se guardan como 9 dígitos (ej. 912345678).
export function normPhone(s: string): string {
  let d = (s ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('56')) d = d.slice(2);
  return d;
}
export const validPhone = (s: string) => /^9\d{8}$/.test(normPhone(s));
export function formatPhone(s: string | null | undefined): string {
  const d = normPhone(s ?? '');
  if (!d) return '';
  return `+56 ${d.slice(0, 1)} ${d.slice(1, 5)} ${d.slice(5, 9)}`.trim();
}
