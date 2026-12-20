// Link fijo de "Adquisiciones Design" en Cloudflare Pages.
// La app sigue corriendo en el PC (server.js, puerto 8081) detrás de un túnel rápido de Cloudflare
// cuyo link (xxxx.trycloudflare.com) cambia cada vez que el túnel se reinicia.
// El PC avisa aquí el link nuevo (POST /__origen con la clave) y este worker reenvía todo hacia él,
// así los usuarios siempre entran por el mismo link de pages.dev.

const PATRON = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/;

function espera(msg) {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="20"><title>Adquisiciones Design</title>
<style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#f4f5f7;color:#222}
div{max-width:420px;padding:28px;text-align:center;background:#fff;border-radius:14px;box-shadow:0 2px 12px #0001}</style></head>
<body><div><h2>Adquisiciones Design</h2><p>${msg}</p><p style="color:#777;font-size:14px">Esta página se vuelve a intentar sola cada 20 segundos.</p></div></body></html>`;
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '20' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    // El PC registra el link nuevo del túnel
    if (url.pathname === '/__origen') {
      if (!env.CLAVE_ENLACE || req.headers.get('x-clave-enlace') !== env.CLAVE_ENLACE) return new Response('no', { status: 403 });
      if (req.method === 'GET') return new Response((await env.ENLACE.get('origen')) || '', { headers: { 'Cache-Control': 'no-store' } });
      if (req.method !== 'POST') return new Response('no', { status: 405 });
      const origen = String((await req.text()) || '').trim().replace(/\/$/, '');
      if (!PATRON.test(origen)) return new Response('link no válido', { status: 400 });
      await env.ENLACE.put('origen', origen);
      return new Response('ok');
    }

    const origen = await env.ENLACE.get('origen', { cacheTtl: 30 });
    if (!origen) return espera('La app todavía no está conectada. Revisa que el PC de la oficina esté encendido y con internet.');

    const destino = new URL(url.pathname + url.search, origen);
    const h = new Headers(req.headers);
    h.delete('host');
    h.set('x-clave-enlace', env.CLAVE_ENLACE || '');
    h.set('x-ip-cliente', req.headers.get('cf-connecting-ip') || '');
    h.set('x-forwarded-host', url.host);
    h.set('x-forwarded-proto', 'https');

    let r;
    try {
      r = await fetch(destino, {
        method: req.method, headers: h, redirect: 'manual',
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body,
      });
    } catch {
      return espera('No se pudo conectar con el PC de la oficina. Puede estar sin internet o reiniciándose.');
    }
    // 530/502/1033: el túnel no responde (PC apagado o link viejo mientras llega el nuevo)
    if ([502, 503, 504, 530].includes(r.status) && !(r.headers.get('content-type') || '').includes('application/json')) {
      return espera('La app se está reconectando. En un momento vuelve a estar disponible.');
    }

    const out = new Response(r.body, r);
    const loc = out.headers.get('location');
    if (loc && loc.startsWith(origen)) out.headers.set('location', loc.slice(origen.length) || '/');
    return out;
  },
};
