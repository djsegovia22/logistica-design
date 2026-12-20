# DESIGN · Logística Básica

Versión reducida de la app de logística: dashboard, requerimientos, actividades, pendientes, calendario, retiros OC y, solo para
administradores, Configuración (usuarios, operadores, vehículos, destinos y proveedores, agenda e informe diario).
Es independiente de la app completa (carpeta `logistica`): tiene su propia base `design.db`.

Para usarla: doble clic en `Iniciar Logistica Basica.bat`, o `python app.py`, y abrir http://127.0.0.1:5001

## Informe diario

La tarea de Windows "Logistica Basica - Informe diario" ejecuta `informe_diario.py` cada 15 minutos. Lee la planilla de OC
una vez por hora y envía el informe una vez al día, desde la hora elegida en Configuración > Informe diario (la app no
necesita estar abierta; el PC sí encendido y con la sesión iniciada). Si el envío falla, reintenta hasta 3 veces ese día.
Los envíos y errores quedan en esa misma pantalla y en `informe_diario.log`. El correo (SMTP) se configura en `.env`.
Para crear la tarea de nuevo: `programar_informe.ps1`.
