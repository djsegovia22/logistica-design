"""Lo ejecuta el Programador de tareas de Windows cada 15 minutos (tarea "Logistica Basica - Informe diario").
Envía el informe una vez al día a la hora elegida en Configuración > Informe diario. Deja registro en informe_diario.log."""
import sys, traceback
from datetime import datetime
from pathlib import Path

def log(text):
    with open(Path(__file__).with_name('informe_diario.log'),'a',encoding='utf-8') as f:
        f.write(f"{datetime.now().isoformat(timespec='seconds')} {text}\n")

try:
    import app
    # test_request_context: los datos del informe usan url_for, que necesita un contexto de página.
    with app.app.test_request_context(): result=app.run_scheduled_report()
    if result: log(result[1])
except Exception:
    log('ERROR '+traceback.format_exc()); sys.exit(1)
