"""Datos de ejemplo para la demo de App Logística. Todo es inventado.
Se ejecuta cuando el navegador no tiene base guardada: crea la base vacía con ensure_schema() de app.py
y la llena con usuarios, operadores, vehículos, destinos, requerimientos, actividades, pendientes y OC."""
import sqlite3, random
from datetime import date, datetime, timedelta
from werkzeug.security import generate_password_hash

DEMO_PASS = 'demo1234'

def seed(db_path, oc_tabs, month_abbr):
    rnd = random.Random(7)
    c = sqlite3.connect(db_path)
    today = date.today(); now = datetime.now().replace(microsecond=0)
    pw = generate_password_hash(DEMO_PASS, method='pbkdf2:sha256:30000')
    c.execute("UPDATE users SET name='Administrador Demo',password_hash=?", (pw,))
    users = [
        ('Gerencia Demo', 'gerencia@demo.cl', 'Gerencia/Dirección', '+56911110001', 0),
        ('Carla Rojas', 'crojas@demo.cl', 'Jefatura de área', '+56911110002', 0),
        ('Matías Fuentes', 'mfuentes@demo.cl', 'Supervisor/Coordinador', '+56911110003', 0),
        ('Usuario Demo', 'usuario@demo.cl', 'Usuario general', '+56911110004', 0),
        ('Pedro Soto', 'operador@demo.cl', 'Operador', '+56922220001', 1),
        ('Luis Araya', 'laraya@demo.cl', 'Operador', '+56922220002', 1),
        ('Jorge Muñoz', 'jmunoz@demo.cl', 'Operador', '+56922220003', 1),
        ('Andrés Pizarro', 'apizarro@demo.cl', 'Operador', '+56922220004', 1),
    ]
    c.execute("INSERT INTO users(name,email,password_hash,role,phone,can_receive_tasks) VALUES('Admin Demo','admin@demo.cl',?,'Administrador','',0)", (pw,))
    uid = {}
    for n, e, r, ph, rt in users:
        c.execute('INSERT INTO users(name,email,password_hash,role,phone,can_receive_tasks) VALUES(?,?,?,?,?,?)', (n, e, pw, r, ph, rt))
        uid[e] = c.execute('SELECT last_insert_rowid()').fetchone()[0]
    ops = ['operador@demo.cl', 'laraya@demo.cl', 'jmunoz@demo.cl', 'apizarro@demo.cl']
    patterns = ['7x7', '7x7', '14x14', '5x2']
    oid = {}
    for i, e in enumerate(ops):
        start = (today - timedelta(days=i * 3)).isoformat()
        c.execute("INSERT INTO operators(user_id,licenses,base,accredited_sites,shift_pattern,shift_cycle_start,score) VALUES(?,?,?,?,?,?,?)",
                  (uid[e], ['A4, B', 'A2, B', 'A5, B', 'B'][i], 'Base Antofagasta', 'Faena Norte, Puerto', patterns[i], start, round(4.5 + rnd.random() * 0.5, 1)))
        oid[e] = c.execute('SELECT last_insert_rowid()').fetchone()[0]
    vehicles = [
        ('Camioneta 01', 'Camioneta', 'DMO-101', 5, 'B', 'Toyota Hilux', '2022'),
        ('Camioneta 02', 'Camioneta', 'DMO-102', 5, 'B', 'Mitsubishi L200', '2021'),
        ('Camión pluma', 'Camión', 'DMO-201', 2, 'A4', 'Mercedes Atego', '2019'),
        ('Van personal', 'Van', 'DMO-301', 15, 'A2', 'Hyundai H350', '2023'),
        ('Retroexcavadora', 'Maquinaria', 'DMO-401', 1, 'A5', 'CAT 420F', '2018'),
    ]
    vid = []
    for v in vehicles:
        c.execute("INSERT INTO vehicles(name,type,plate,capacity,license_required,brand_model,year,base,status) VALUES(?,?,?,?,?,?,?,?,'Disponible')", (*v[:5], v[5], v[6], 'Base Antofagasta'))
        vid.append(c.execute('SELECT last_insert_rowid()').fetchone()[0])
    for i, e in enumerate(ops):
        c.execute('INSERT INTO operator_vehicles(operator_id,vehicle_id) VALUES(?,?)', (oid[e], vid[i]))
    c.execute("INSERT INTO vehicle_blocks(vehicle_id,block_date,start_time,end_time,type,label) VALUES(?,?,?,?,?,?)",
              (vid[4], (today + timedelta(days=2)).isoformat(), '08:00', '13:00', 'Mantención', 'Cambio de aceite'))
    c.execute("INSERT INTO operator_shifts(operator_id,shift_date,start_time,end_time,type) VALUES(?,?,?,?,?)",
              (oid['apizarro@demo.cl'], (today + timedelta(days=4)).isoformat(), '00:00', '23:59', 'Vacaciones'))
    places = [
        ('Base Antofagasta', 'Base', 'Av. Ejemplo 1000', 'Antofagasta'),
        ('Faena Norte', 'Faena', 'Camino a la Mina km 25', 'Antofagasta'),
        ('Puerto de embarque', 'Faena', 'Muelle 3', 'Mejillones'),
        ('Ferretería El Perno', 'Proveedor', 'Calle Comercio 455', 'Antofagasta'),
        ('Lubricantes del Norte', 'Proveedor', 'Parque Industrial lote 12', 'Antofagasta'),
        ('Oficina central', 'Base', 'Av. Principal 200, of. 501', 'Antofagasta'),
    ]
    for n, cat, adr, city in places:
        c.execute("INSERT INTO destinations(name,category,address,city,am_open,am_close,pm_open,pm_close,contact_phone) VALUES(?,?,?,?,?,?,?,?,?)",
                  (n, cat, adr, city, '08:30', '13:00', '14:30', '18:00', '+56955550000'))
    types = ['Traslado de pasajeros', 'Retiro o despacho camión', 'Retiro o compra de material', 'Traslado de personal', 'Solicitud de camioneta', 'Trámite administrativo']
    reqs = [
        (-3, 'Finalizado', 'Retiro o compra de material', 'Ferretería El Perno', 'Faena Norte', 'Retiro de pernos y golillas, OC 4500-1021'),
        (-2, 'Finalizado', 'Traslado de personal', 'Base Antofagasta', 'Faena Norte', 'Subida de cuadrilla eléctrica, 6 personas'),
        (-1, 'En ejecución', 'Retiro o despacho camión', 'Puerto de embarque', 'Base Antofagasta', 'Retiro de contenedor 20 pies'),
        (0, 'Asignado', 'Traslado de pasajeros', 'Oficina central', 'Faena Norte', 'Visita de inspección, 3 personas'),
        (0, 'Pendiente', 'Retiro o compra de material', 'Lubricantes del Norte', 'Base Antofagasta', 'Compra de aceite hidráulico, 4 tambores'),
        (1, 'Pendiente', 'Solicitud de camioneta', 'Base Antofagasta', 'Faena Norte', 'Camioneta por dos días para topografía'),
        (1, 'Revisión y confirme', 'Trámite administrativo', 'Oficina central', 'Oficina central', 'Revisión técnica Camioneta 02'),
        (2, 'Pendiente', 'Traslado de personal', 'Base Antofagasta', 'Puerto de embarque', 'Traslado de soldadores, turno noche'),
    ]
    requesters = [uid['crojas@demo.cl'], uid['mfuentes@demo.cl'], uid['usuario@demo.cl']]
    for i, (dd, st, t, o, d, desc) in enumerate(reqs):
        need = datetime.combine(today + timedelta(days=dd), datetime.min.time()) + timedelta(hours=8 + i % 6)
        op = oid[ops[i % 4]] if st in ('Asignado', 'En ejecución', 'Finalizado') else None
        vh = vid[i % 4] if op else None
        start = need.isoformat(timespec='minutes') if op else None
        end = (need + timedelta(minutes=150)).isoformat(timespec='minutes') if op else None
        c.execute('''INSERT INTO requirements(requester_id,type,need_at,origin,destination,duration_min,travel_min,travel_distance_km,description,priority,status,created_at,
                     operator_id,vehicle_id,assigned_start,assigned_end,started_at,finished_at,rating) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                  (requesters[i % 3], t, need.isoformat(timespec='minutes'), o, d, 90, 45, 32.5, desc, [3, 2, 1][i % 3], st,
                   (need - timedelta(days=1)).isoformat(timespec='seconds'), op, vh, start, end,
                   start if st in ('En ejecución', 'Finalizado') else None, end if st == 'Finalizado' else None, 5 if st == 'Finalizado' else None))
        rid = c.execute('SELECT last_insert_rowid()').fetchone()[0]
        c.execute('INSERT INTO audit(requirement_id,user_id,action,detail,created_at) VALUES(?,?,?,?,?)', (rid, requesters[i % 3], 'Creado', desc, (need - timedelta(days=1)).isoformat(timespec='seconds')))
    tasks = ['Cargar combustible', 'Revisión de neumáticos', 'Llevar documentos a oficina central', 'Retiro de EPP en bodega', 'Lavado de camioneta', 'Traslado de herramientas a faena']
    for day in range(-2, 4):
        d = (today + timedelta(days=day)).isoformat()
        for j, e in enumerate(ops[:3]):
            title = tasks[(day + j) % len(tasks)]
            done = day < 0 or (day == 0 and j == 0)
            c.execute('''INSERT INTO operator_tasks(user_id,task_date,vehicle_id,title,duration_min,start_time,sort_order,status,created_by,created_at,done_at)
                         VALUES(?,?,?,?,?,?,?,?,?,?,?)''', (uid[e], d, vid[j], title, [30, 45, 60][j], '', j, 'Hecha' if done else 'Pendiente', 1, now.isoformat(), now.isoformat() if done else None))
    todos = [('Cotizar arriendo de grúa para el viernes', 'Gerencia Demo', 'Matías Fuentes', 2), ('Renovar permiso de circulación Camioneta 01', 'Carla Rojas', 'Administrador Demo', 5),
             ('Confirmar horario de retiro con Lubricantes del Norte', 'Matías Fuentes', 'Pedro Soto', 0), ('Enviar planilla de horas extra', 'Gerencia Demo', 'Carla Rojas', -1)]
    for t, a, f, dd in todos:
        c.execute('INSERT INTO todos(text,asked_by,for_whom,due_date,created_at) VALUES(?,?,?,?,?)', (t, a, f, (today + timedelta(days=dd)).isoformat(), now.isoformat()))
    estados = ['En retiro', 'Sin retiro', 'Retiro Parcial', 'Retirado', 'Retirado', 'En retiro']
    provs = [('Ferretería El Perno', '76.111.111-1'), ('Lubricantes del Norte', '76.222.222-2'), ('Eléctrica Andina', '76.333.333-3'), ('Seguridad Industrial SpA', '76.444.444-4')]
    items = ['Pernos y golillas', 'Aceite hidráulico', 'Cable THHN 12 AWG', 'Guantes y lentes de seguridad', 'Discos de corte', 'Cinta aisladora', 'Tubería PVC 110 mm', 'Pintura epóxica']
    centros = ['3964A - MON - Proyecto Norte', '4120 - MAN - Mantención planta', 'EQUIPO SCRX90']
    n = 4500001000
    for k, tab in enumerate(oc_tabs):
        for i in range(8):
            n += 1; p = provs[(i + k) % 4]
            fc = today - timedelta(days=k * 30 + i * 2 + 1)
            c.execute('''INSERT INTO oc_retiros(periodo,oc_number,oc_name,centro_gestion,proveedor,rut_proveedor,solicitante,fecha_creacion,fecha_aprobacion,moneda,monto,estado,estado_retiro,pago)
                         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)''', (tab, str(n), 'RT - ' + items[(i + k) % len(items)], centros[i % 3], p[0], p[1], ['Carla Rojas', 'Matías Fuentes', 'Usuario Demo'][i % 3],
                         fc.isoformat(), (fc + timedelta(days=1)).isoformat(), 'CLP', rnd.randint(8, 90) * 10000, 'Aprobada', estados[(i + k) % len(estados)], 'Pendiente'))
    # Que la demo no intente leer la planilla real de Google: se marca como recién sincronizada hasta 2099
    y, m = today.year, today.month
    for i in range(-2, 30):
        mm = (m - 1 + i) % 12; yy = y + (m - 1 + i) // 12
        c.execute("INSERT OR REPLACE INTO app_settings(key,value) VALUES(?,?)", (f'oc_last_sync_{month_abbr[mm]} {yy % 100:02d}', '2099-01-01T00:00:00'))
    c.execute("INSERT OR REPLACE INTO app_settings(key,value) VALUES('informe_activo','0')")
    c.execute("INSERT OR REPLACE INTO app_settings(key,value) VALUES('informe_destinatarios','gerencia@demo.cl')")
    c.commit(); c.close()
