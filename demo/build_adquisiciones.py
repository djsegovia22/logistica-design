"""Copia las páginas de ADQUISICIONES/ a demo/adquisiciones/ con los cambios mínimos para la demo:
carga api.js (que hace de servidor en el navegador) y cambia las rutas del servidor por archivos .html.
Las páginas originales no se tocan. Uso: python3 demo/build_adquisiciones.py"""
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / 'ADQUISICIONES', ROOT / 'demo' / 'adquisiciones'
BANNER = ('<div style="background:#0a5cff;color:#fff;font:14px/1.4 system-ui,sans-serif;padding:8px 12px;text-align:center">'
          'Demo con datos de ejemplo · Entrar: <b>admin@demo.cl</b> / <b>demo1234</b> '
          '(también supervisor@, gerencia@ y usuario@demo.cl) · <a href="../" style="color:#fff">Volver al menú</a> · '
          '<a href="#" style="color:#fff" onclick="if(confirm(\'¿Volver a los datos de ejemplo?\')){demoAdq.reset();location.reload()}return false">Restablecer datos</a></div>')
SWAPS = [
    ("location.href='/login'", "location.href='login.html'"),
    ("location.href='/'", "location.href='index.html'"),
    ('"/admin#', '"admin.html#'),
    ('href="/"', 'href="index.html"'),
    ('"/salir"', '"login.html#salir"'),
    ("location.origin+'/p/'+s.token", "new URL('seguimiento.html#'+s.token,location.href).href"),
    ("tk=location.pathname.split('/').pop();", "tk=location.hash.slice(1);"),
    ('${esc(location.origin)}/login', '${esc(new URL("login.html",location.href).href)}'),
]
OUT.mkdir(parents=True, exist_ok=True)
for name in ['login.html', 'index.html', 'admin.html', 'seguimiento.html']:
    html = (SRC / name).read_text(encoding='utf-8')
    for a, b in SWAPS: html = html.replace(a, b)
    html = html.replace('<head>', '<head><script src="api.js"></script>', 1)
    if name == 'login.html': html = html.replace('<body>', '<body>' + BANNER, 1) if '<body>' in html else html.replace('<body', BANNER + '<body', 1)
    (OUT / name).write_text(html, encoding='utf-8')
    print('ok', name)
