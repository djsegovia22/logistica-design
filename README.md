# logistica-design

Proyectos reunidos en un solo repositorio, copiados sin cambios:

| Carpeta | Proyecto | Origen en el PC |
|---|---|---|
| `DESMAQ/` | DESMAQ (taller) | `Desktop/desmaq-taller` |
| `ADQUISICIONES/` | Adquisiciones / compras | `Desktop/logistica/compras-design` |
| `PROYECTO-BODEGA/` | Proyecto Bodega (React + Supabase) | `Desktop/logistica/design-bodega` y `Desktop/design-bodega-pc` |
| `APP-LOGISTICA/` | App Logística (Flask) | `Desktop/logistica-basica` |

No se incluyeron carpetas regenerables: `node_modules/`, `__pycache__/` y `.wrangler/`.
Para reinstalar dependencias: `npm install` (Node) o `pip install -r requirements.txt` (Python).

## Demo en línea

`index.html` (raíz) es el menú de las 4 apps y `demo/` tiene sus versiones de demostración, que funcionan
completas en el navegador con datos de ejemplo (GitHub Pages):

- `demo/desmaq/`: la misma página de DESMAQ en modo local, con informes de ejemplo.
- `demo/adquisiciones/`: las páginas de ADQUISICIONES con `api.js`, que hace en el navegador lo mismo que `server.js`. Se regeneran con `python3 demo/build_adquisiciones.py`.
- `demo/bodega/`: PROYECTO-BODEGA compilado sin Supabase (modo demo propio de la app).
- `demo/logistica/`: el `app.py` de APP-LOGISTICA corriendo con Python en el navegador (Pyodide, en `demo/pyodide/`), con una base SQLite de ejemplo creada por `seed.py`.

Las apps y datos reales de las carpetas de arriba no se usan ni se modifican en la demo.
