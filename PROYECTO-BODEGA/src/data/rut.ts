/** RUT chileno: formato 12.345.678-5 y validación del dígito verificador. */
export function cleanRut(v: string) {
  return v.replace(/[^0-9kK]/g, '').toUpperCase();
}
export function formatRut(v: string) {
  const c = cleanRut(v);
  if (c.length < 2) return c;
  const body = c.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${body}-${c.slice(-1)}`;
}
export function validRut(v: string) {
  const c = cleanRut(v);
  if (!/^\d{7,8}[0-9K]$/.test(c)) return false;
  let sum = 0;
  let mul = 2;
  for (let i = c.length - 2; i >= 0; i--) {
    sum += Number(c[i]) * mul;
    mul = mul === 7 ? 2 : mul + 1;
  }
  const r = 11 - (sum % 11);
  const dv = r === 11 ? '0' : r === 10 ? 'K' : String(r);
  return dv === c.slice(-1);
}
