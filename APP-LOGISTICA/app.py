"""DESIGN · Logística Básica: requerimientos, actividades, calendario, retiros OC, configuración e informe diario.
Versión reducida de la app de logística, con su propia base de datos. El único correo que envía es el informe diario."""
from __future__ import annotations
import os, re, sqlite3, json, csv, io, ssl, smtplib, calendar, secrets, unicodedata, urllib.request, urllib.error, urllib.parse
from datetime import datetime, timedelta, date
from email.message import EmailMessage
from functools import wraps
from pathlib import Path
from flask import Flask, flash, g, redirect, render_template, request, session, url_for, send_from_directory
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

BASE_DIR=Path(__file__).resolve().parent
DB_PATH=Path(os.environ.get('DB_PATH', str(BASE_DIR/'design.db')))
UPLOAD_DIR=Path(os.environ.get('UPLOAD_DIR', str(BASE_DIR/'uploads')))

def load_local_env():
    env_path=BASE_DIR/'.env'
    if not env_path.exists(): return
    for raw in env_path.read_text(encoding='utf-8').splitlines():
        line=raw.strip()
        if not line or line.startswith('#') or '=' not in line: continue
        key,value=line.split('=',1)
        os.environ.setdefault(key.strip(),value.strip().strip('\"').strip("'"))

load_local_env()
app=Flask(__name__); app.config['SECRET_KEY']=os.environ.get('SECRET_KEY') or secrets.token_hex(32)
# Nombre de cookie propio: en el mismo equipo las cookies se comparten entre puertos, y así la sesión
# de esta app no pisa la de la app completa (puerto 5000).
app.config['SESSION_COOKIE_NAME']='logistica_basica'
app.config['SESSION_COOKIE_SAMESITE']='Lax'
app.config['MAX_CONTENT_LENGTH']=16*1024*1024

USER_ROLES=['Administrador','Gerencia/Dirección','Jefatura de área','Supervisor/Coordinador','Usuario general','Operador']
PRIORITY_LABEL={3:'Alta',2:'Media',1:'Baja'}
PRIORITY_BY_ROLE={'Administrador':3,'Gerencia/Dirección':3,'Jefatura de área':3,'Supervisor/Coordinador':2,'Usuario general':1,'Solicitante':1}
REQUEST_TYPES=[
    {'label':'Traslado de pasajeros','icon':'🚌','hint':'Traslado en camioneta o van'},
    {'label':'Retiro o despacho camión','icon':'🚛','hint':'Traslado de material pesado'},
    {'label':'Retiro o compra de material','icon':'🛒','hint':'Indicar OC'},
    {'label':'Traslado de personal','icon':'👷','hint':'Subida de personal a faena'},
    {'label':'Solicitud de camioneta','icon':'🚙','hint':'Camioneta para faena o caso excepcional'},
    {'label':'Solicitud de camión o maquinaria','icon':'🚚','hint':'Equipo solicitado en faena'},
    {'label':'Traslado de m11aquinaria','icon':'🚜','hint':'Equipo solicitado en faena'},
    {'label':'Trámite administrativo','icon':'👨‍💼','hint':'Movilización y gestión de trámite'},
    {'label':'Otra gestión operacional','icon':'👨‍💼','hint':'Todo tipo de servicio'},
    {'label':'Urgencia','icon':'🚨','hint':'Atención inmediata'},
]
TYPE_ICON={t['label']:t['icon'] for t in REQUEST_TYPES}
ORS_GEOCODE_URL='https://api.openrouteservice.org/geocode/search'
ORS_REVERSE_URL='https://api.openrouteservice.org/geocode/reverse'
ORS_DIRECTIONS_URL='https://api.openrouteservice.org/v2/directions/driving-car'
STATUS_CLASS={'Revisión y confirme':'status-review','Pendiente':'status-pending','Asignado':'status-assigned','En ejecución':'status-running','Finalizado':'status-done','Concluido':'status-done','Cancelado':'status-cancelled','Rechazado':'status-cancelled','Con actividades':'status-assigned','Hecha':'status-done','Disponible':'status-available','Descanso':'status-resting','Vacaciones':'status-vacation','Licencia':'status-leave','Exámenes':'status-exam','En uso':'status-assigned','Mantención':'status-running','Fuera de servicio':'status-resting'}
VEHICLE_EXCEPTION_TYPES=['Mantención','Fuera de servicio']
VEHICLE_TYPES=['Camioneta','Camión','Bus','Maquinaria','Auto','Van','Equipo']
EXCEPTION_TYPES=['Vacaciones','Licencia','Exámenes']
SHIFT_PRESETS=['7x7','14x14','20x10','5x2']
ESTADO_OPTIONS=['Disponible','Con actividades','Descanso','Vacaciones','Licencia','Exámenes']
MONTHS_ES=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre']
WEEKDAYS_SHORT_ES=['Lun','Mar','Mié','Jue','Vie','Sáb','Dom']
WEEKDAYS_LONG_ES=['Lunes','Martes','Miércoles','Jueves','Viernes','Sábado','Domingo']
AVATAR_COLORS=['#ffb511','#1976d2','#2e9d50','#6f42c1','#c2185b','#ef8b17','#0c8599']
ACCOUNT_EMAIL_DOMAIN='dsg.cl'
PROTECTED_ADMIN_EMAIL='jsegovia@dsg.cl'  # cuenta fija: no se puede eliminar ni degradar de Administrador
TASK_DAY_START_MIN=8*60  # las actividades sin hora fija se encadenan desde las 08:00
TASK_STYLE={'bg':'#fff4d6','fg':'#8a5a00'}
REQ_STYLE={'bg':'#e8f1fc','fg':'#1976d2'}
TASK_DONE_STYLE={'bg':'#e6f4ea','fg':'#1e7b3a'}

# ============================================================
# Base de datos
# ============================================================
def db():
    if 'db' not in g:
        g.db=sqlite3.connect(DB_PATH); g.db.row_factory=sqlite3.Row; g.db.execute('PRAGMA foreign_keys=ON')
    return g.db
@app.teardown_appcontext
def close_db(_):
    c=g.pop('db',None)
    if c: c.close()

def ensure_schema():
    """Crea las tablas que usa la versión básica si no existen. Las tablas de módulos retirados
    que vengan en la base copiada se dejan intactas."""
    c=sqlite3.connect(DB_PATH)
    c.executescript('''
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT,email TEXT UNIQUE,password_hash TEXT,role TEXT,phone TEXT DEFAULT '',can_receive_tasks INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS operators(id INTEGER PRIMARY KEY,user_id INTEGER UNIQUE,status TEXT DEFAULT 'Habilitado',detail TEXT DEFAULT '',licenses TEXT DEFAULT 'B',base TEXT DEFAULT '',accredited_sites TEXT DEFAULT '',score REAL DEFAULT 4.8,shift_pattern TEXT DEFAULT '7x7',shift_cycle_start TEXT DEFAULT '',FOREIGN KEY(user_id) REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS operator_shifts(id INTEGER PRIMARY KEY,operator_id INTEGER,shift_date TEXT,start_time TEXT,end_time TEXT,shift_name TEXT DEFAULT '',type TEXT DEFAULT 'Vacaciones',FOREIGN KEY(operator_id) REFERENCES operators(id));
    CREATE TABLE IF NOT EXISTS vehicles(id INTEGER PRIMARY KEY,name TEXT,type TEXT,plate TEXT,capacity INTEGER DEFAULT 0,license_required TEXT,status TEXT DEFAULT 'Disponible',maintenance_due TEXT DEFAULT '',brand_model TEXT DEFAULT '',year TEXT DEFAULT '',base TEXT DEFAULT '',accredited_sites TEXT DEFAULT '',category TEXT DEFAULT '',serial_number TEXT DEFAULT '',documents INTEGER DEFAULT 0,notes TEXT DEFAULT '');
    CREATE TABLE IF NOT EXISTS vehicle_blocks(id INTEGER PRIMARY KEY,vehicle_id INTEGER,block_date TEXT,start_time TEXT,end_time TEXT,type TEXT DEFAULT 'Mantención',label TEXT DEFAULT '',FOREIGN KEY(vehicle_id) REFERENCES vehicles(id));
    CREATE TABLE IF NOT EXISTS operator_vehicles(id INTEGER PRIMARY KEY,operator_id INTEGER NOT NULL,vehicle_id INTEGER NOT NULL,FOREIGN KEY(operator_id) REFERENCES operators(id),FOREIGN KEY(vehicle_id) REFERENCES vehicles(id));
    CREATE TABLE IF NOT EXISTS operator_tasks(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL,task_date TEXT NOT NULL,vehicle_id INTEGER,title TEXT NOT NULL,note TEXT DEFAULT '',duration_min INTEGER DEFAULT 30,start_time TEXT DEFAULT '',sort_order INTEGER DEFAULT 0,status TEXT DEFAULT 'Pendiente',source TEXT DEFAULT 'manual',source_ref TEXT DEFAULT '',created_by INTEGER,created_at TEXT,done_at TEXT,FOREIGN KEY(user_id) REFERENCES users(id),FOREIGN KEY(vehicle_id) REFERENCES vehicles(id));
    CREATE TABLE IF NOT EXISTS operator_task_days(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL,task_date TEXT NOT NULL,vehicle_id INTEGER,UNIQUE(user_id,task_date));
    CREATE TABLE IF NOT EXISTS requirements(id INTEGER PRIMARY KEY,requester_id INTEGER,type TEXT,need_at TEXT,origin TEXT,destination TEXT,duration_min INTEGER,travel_min INTEGER,travel_distance_km REAL DEFAULT 0,travel_source TEXT DEFAULT '',description TEXT,dimensions TEXT DEFAULT '',weight_kg REAL DEFAULT 0,priority INTEGER,status TEXT DEFAULT 'Pendiente',created_at TEXT,operator_id INTEGER,vehicle_id INTEGER,assigned_start TEXT,assigned_end TEXT,controller_note TEXT DEFAULT '',rejection_reason TEXT DEFAULT '',rating INTEGER,feedback TEXT DEFAULT '',started_at TEXT,finished_at TEXT,incident TEXT DEFAULT '',document_path TEXT DEFAULT '',document_name TEXT DEFAULT '',FOREIGN KEY(requester_id) REFERENCES users(id),FOREIGN KEY(operator_id) REFERENCES operators(id),FOREIGN KEY(vehicle_id) REFERENCES vehicles(id));
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,requirement_id INTEGER,user_id INTEGER,action TEXT,detail TEXT,created_at TEXT,FOREIGN KEY(requirement_id) REFERENCES requirements(id),FOREIGN KEY(user_id) REFERENCES users(id));
    CREATE TABLE IF NOT EXISTS destinations(id INTEGER PRIMARY KEY,name TEXT UNIQUE,address TEXT DEFAULT '',maps_url TEXT DEFAULT '',category TEXT DEFAULT 'Faena',active INTEGER DEFAULT 1,lat REAL,lng REAL,city TEXT DEFAULT '',legal_name TEXT DEFAULT '',sector TEXT DEFAULT '',am_open TEXT DEFAULT '',am_close TEXT DEFAULT '',pm_open TEXT DEFAULT '',pm_close TEXT DEFAULT '',weekend TEXT DEFAULT '',phone_branch TEXT DEFAULT '',contact_phone TEXT DEFAULT '',seller TEXT DEFAULT '',notes TEXT DEFAULT '');
    CREATE TABLE IF NOT EXISTS app_settings(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE IF NOT EXISTS oc_retiros(id INTEGER PRIMARY KEY,periodo TEXT,oc_number TEXT,oc_name TEXT,centro_gestion TEXT,proveedor TEXT,rut_proveedor TEXT,solicitante TEXT,fecha_creacion TEXT,fecha_aprobacion TEXT,moneda TEXT,monto REAL DEFAULT 0,estado TEXT,estado_retiro TEXT DEFAULT '',pago TEXT DEFAULT '',observacion TEXT DEFAULT '',estafeta TEXT DEFAULT '',equipo TEXT DEFAULT '');
    CREATE TABLE IF NOT EXISTS oc_admin_notes(oc_number TEXT PRIMARY KEY,note TEXT DEFAULT '',updated_by TEXT DEFAULT '',updated_at TEXT DEFAULT '',estafeta TEXT DEFAULT '',equipo TEXT DEFAULT '');
    CREATE TABLE IF NOT EXISTS oc_retiro_solicitudes(id INTEGER PRIMARY KEY,oc_number TEXT,requested_by TEXT,requested_by_email TEXT,created_at TEXT);
    CREATE TABLE IF NOT EXISTS oc_retiro_log(id INTEGER PRIMARY KEY,oc_number TEXT,periodo TEXT,estado TEXT,detected_at TEXT);
    CREATE TABLE IF NOT EXISTS report_log(id INTEGER PRIMARY KEY,sent_at TEXT,kind TEXT,recipients TEXT,ok INTEGER,error TEXT DEFAULT '');
    CREATE TABLE IF NOT EXISTS todos(id INTEGER PRIMARY KEY,text TEXT NOT NULL,asked_by TEXT DEFAULT '',for_whom TEXT DEFAULT '',due_date TEXT DEFAULT '',created_at TEXT,done_at TEXT,task_id INTEGER);
    CREATE INDEX IF NOT EXISTS idx_operator_tasks_user_day ON operator_tasks(user_id,task_date);
    ''')
    # Cuenta de administrador fija: se crea si falta y siempre conserva el rol Administrador.
    admin=c.execute('SELECT id,role FROM users WHERE email=?',(PROTECTED_ADMIN_EMAIL,)).fetchone()
    if not admin:
        c.execute('INSERT INTO users(name,email,password_hash,role,phone) VALUES(?,?,?,?,?)',
            ('Javier Segovia',PROTECTED_ADMIN_EMAIL,generate_password_hash('CAMBIAR_CLAVE_ADMIN'),'Administrador',''))
    elif admin[1]!='Administrador':
        c.execute("UPDATE users SET role='Administrador' WHERE id=?",(admin[0],))
    c.commit(); c.close()

def detach(table,row_id,owned=()):
    """Antes de borrar una fila: elimina sus registros propios (`owned`) y deja en NULL cualquier otra
    referencia, incluidas las de tablas de módulos retirados que sigan en la base copiada."""
    for (name,) in db().execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
        for fk in db().execute(f'PRAGMA foreign_key_list("{name}")').fetchall():
            if fk['table']!=table: continue
            if name in owned: db().execute(f'DELETE FROM "{name}" WHERE "{fk["from"]}"=?',(row_id,))
            else: db().execute(f'UPDATE "{name}" SET "{fk["from"]}"=NULL WHERE "{fk["from"]}"=?',(row_id,))

def remove_operator_profile(operator_id):
    detach('operators',operator_id,owned=('operator_shifts','operator_vehicles'))
    db().execute('DELETE FROM operators WHERE id=?',(operator_id,))

# ============================================================
# Sesión y permisos
# ============================================================
def current_user():
    if not session.get('user_id'): return None
    if 'user' not in g: g.user=db().execute('SELECT * FROM users WHERE id=?',(session['user_id'],)).fetchone()
    return g.user

def controller_only():
    u=current_user()
    return bool(u and u['role']=='Administrador')

def is_operator():
    u=current_user()
    return bool(u and u['role']=='Operador')

def home_url():
    """Página de inicio según el tipo de usuario."""
    if controller_only(): return url_for('dashboard')
    return url_for('my_tasks_view') if is_operator() else url_for('my_requests')

def login_required(fn):
    @wraps(fn)
    def w(*a,**k):
        if current_user(): return fn(*a,**k)
        session.clear(); return redirect(url_for('login'))
    return w

def admin_required(fn):
    """Páginas solo para administradores; a los demás los devuelve a su inicio."""
    @wraps(fn)
    @login_required
    def w(*a,**k):
        if controller_only(): return fn(*a,**k)
        flash('Esa página es solo para administradores.','danger'); return redirect(home_url())
    return w

@app.context_processor
def globals_(): return {'todo_badge':todo_badge() if controller_only() else None,'current_user':current_user(),'USER_ROLES':USER_ROLES,'STATUS_CLASS':STATUS_CLASS,
    'PRIORITY_LABEL':PRIORITY_LABEL,'TYPE_ICON':TYPE_ICON}

@app.template_filter('clp')
def clp_filter(value):
    try: value=int(round(float(value or 0)))
    except (TypeError,ValueError): return '0'
    return f'{value:,}'.replace(',','.')

@app.route('/')
@login_required
def index(): return redirect(home_url())

@app.route('/login',methods=['GET','POST'])
def login():
    if request.method=='POST':
        raw=request.form.get('email','').strip()
        u=db().execute('SELECT * FROM users WHERE email=?',(raw.lower(),)).fetchone()
        digits=''.join(ch for ch in raw if ch.isdigit())
        if not u and digits:
            u=next((c for c in db().execute("SELECT * FROM users WHERE phone!=''")
                if ''.join(ch for ch in c['phone'] if ch.isdigit())==digits),None)
        if u and check_password_hash(u['password_hash'],request.form.get('password','')):
            session.clear(); session['user_id']=u['id']
            return redirect(home_url())
        flash('Correo o contraseña incorrectos.','danger')
    elif current_user(): return redirect(home_url())
    return render_template('login.html')

@app.route('/logout')
def logout(): session.clear(); return redirect(url_for('login'))

# ============================================================
# Utilidades de fechas, turnos y calendario
# ============================================================
def time_to_minutes(hhmm):
    try: h,m=hhmm.split(':')[:2]; return int(h)*60+int(m)
    except (AttributeError,ValueError): return None

def format_duration(minutes):
    minutes=max(0,int(minutes or 0))
    return f'{minutes//60}h {minutes%60:02d}m'

def minutes_to_hhmm(m):
    m=max(0,min(int(m),24*60-1)); return f'{m//60:02d}:{m%60:02d}'

def parse_day(raw):
    """'AAAA-MM-DD' -> date; hoy si viene vacío o inválido."""
    try: return date.fromisoformat(raw or '')
    except ValueError: return date.today()

def normalize_shift_pattern(raw):
    """Valida un patrón de turno tipo "NxM" (días en turno x días de descanso)."""
    parts=(raw or '').strip().lower().split('x')
    if len(parts)==2 and parts[0].isdigit() and parts[1].isdigit():
        on,off=int(parts[0]),int(parts[1])
        if 1<=on<=60 and 1<=off<=60:
            return f'{on}x{off}'
    return None

def build_period(view,anchor):
    if view=='dia':
        dates=[anchor]
        d=dates[0]; label=f'{WEEKDAYS_LONG_ES[d.weekday()]} {d.day} de {MONTHS_ES[d.month-1]} de {d.year}'
    elif view=='mes':
        first=anchor.replace(day=1)
        days_in_month=calendar.monthrange(first.year,first.month)[1]
        dates=[first+timedelta(days=i) for i in range(days_in_month)]
        label=f'{MONTHS_ES[first.month-1].capitalize()} {first.year}'
    else:
        view='semana'
        dates=[anchor+timedelta(days=i) for i in range(7)]
        a,b=dates[0],dates[-1]
        if a.month==b.month: label=f'{a.day} – {b.day} {MONTHS_ES[b.month-1].capitalize()} {b.year}'
        else: label=f'{a.day} {MONTHS_ES[a.month-1][:3].capitalize()} – {b.day} {MONTHS_ES[b.month-1][:3].capitalize()} {b.year}'
    return view,dates,label

def period_nav(view,dates):
    """Fechas ancla del período anterior y siguiente."""
    if view=='mes': prev,nxt=dates[0]-timedelta(days=1),dates[-1]+timedelta(days=1)
    else: prev,nxt=dates[0]-timedelta(days=len(dates)),dates[0]+timedelta(days=len(dates))
    return prev.isoformat(),nxt.isoformat()

def period_columns(dates):
    today=date.today()
    return [{'iso':d.isoformat(),'day_num':d.day,'weekday_short':WEEKDAYS_SHORT_ES[d.weekday()],'is_today':d==today} for d in dates]

def pattern_is_on(shift_pattern,cycle_start_iso,d):
    """True/False si el día es de turno u descanso según el ciclo; None si no hay ciclo configurado."""
    if not cycle_start_iso: return None
    normalized=normalize_shift_pattern(shift_pattern)
    on,off=(int(x) for x in normalized.split('x')) if normalized else (7,7)
    idx=(d-date.fromisoformat(cycle_start_iso)).days % (on+off)
    return idx<on

def layout_calendar_blocks(blocks,window_start,window_end):
    """Ubica bloques que se superponen en columnas lado a lado dentro del mismo día (estilo agenda semanal)."""
    span=max(1,window_end-window_start)
    items=sorted(blocks,key=lambda b:(b['start_min'],b['end_min']))
    clusters=[]; cur=[]; cur_end=None
    for b in items:
        if cur and b['start_min']>=cur_end:
            clusters.append(cur); cur=[]
        cur.append(b); cur_end=b['end_min'] if cur_end is None else max(cur_end,b['end_min'])
    if cur: clusters.append(cur)
    for cl in clusters:
        col_end=[]
        for b in cl:
            placed=False
            for ci,end in enumerate(col_end):
                if b['start_min']>=end: col_end[ci]=b['end_min']; b['col']=ci; placed=True; break
            if not placed: col_end.append(b['end_min']); b['col']=len(col_end)-1
        total=len(col_end)
        for b in cl: b['total_cols']=total
    for b in items:
        s=max(window_start,b['start_min']); e=min(window_end,b['end_min'])
        b['top_pct']=round((s-window_start)/span*100,2)
        b['height_pct']=max(3.0,round((e-s)/span*100,2))
        width=100/b['total_cols']
        b['left_pct']=round(b['col']*width,2)
        b['width_pct']=round(max(0.0,width-1.2),2)
    return items

def safe_next(default):
    nxt=request.form.get('next') or request.args.get('next') or ''
    return nxt if nxt.startswith('/') and not nxt.startswith('//') else default

# ============================================================
# Actividades
# ============================================================
def load_operator_tasks(date_from,date_to,user_id=None,vehicle_id=None):
    """Actividades en el rango, con hora de inicio/fin calculada: las que no tienen hora fija
    se encadenan una tras otra (en su orden) desde las 08:00 o desde el fin de la anterior."""
    conditions=['t.task_date BETWEEN ? AND ?']; params=[date_from,date_to]
    if user_id: conditions.append('t.user_id=?'); params.append(user_id)
    rows=db().execute(f"""SELECT t.*,u.name operator_name,v.name vehicle_name FROM operator_tasks t
        JOIN users u ON u.id=t.user_id LEFT JOIN vehicles v ON v.id=t.vehicle_id
        WHERE {' AND '.join(conditions)} ORDER BY t.user_id,t.task_date,t.sort_order,t.id""",params).fetchall()
    out=[]; cursor={}
    for r in rows:
        key=(r['user_id'],r['task_date'])
        fixed=time_to_minutes(r['start_time'])
        start=fixed if fixed is not None else cursor.get(key,TASK_DAY_START_MIN)
        end=start+max(5,int(r['duration_min'] or 30))
        cursor[key]=end
        # El filtro por vehículo va después de encadenar, para que las horas no cambien al filtrar.
        if vehicle_id and r['vehicle_id']!=vehicle_id: continue
        out.append(dict(r,start_min=start,end_min=end,start_label=minutes_to_hhmm(start),end_label=minutes_to_hhmm(end),
            fixed_time=fixed is not None,done=r['status']=='Hecha',kind='task',supplier=task_supplier(r['title']),
            status_label='Hecha' if r['status']=='Hecha' else 'Pendiente',link=url_for('operator_tasks_view',user_id=r['user_id'],fecha=r['task_date'])))
    return out

def load_assigned_requirements(date_from,date_to,user_id=None,vehicle_id=None):
    """Requerimientos con operador en el rango, con la misma forma que las actividades para mostrarlos juntos."""
    conditions=["substr(COALESCE(r.assigned_start,r.need_at),1,10) BETWEEN ? AND ?"]; params=[date_from,date_to]
    if user_id: conditions.append('o.user_id=?'); params.append(user_id)
    if vehicle_id: conditions.append('r.vehicle_id=?'); params.append(vehicle_id)
    out=[]
    for r in db().execute(f"""SELECT r.*,o.user_id,u.name operator_name,v.name vehicle_name FROM requirements r JOIN operators o ON o.id=r.operator_id
        JOIN users u ON u.id=o.user_id LEFT JOIN vehicles v ON v.id=r.vehicle_id
        WHERE r.status IN ('Asignado','En ejecución','Finalizado','Concluido') AND {' AND '.join(conditions)} ORDER BY r.assigned_start""",params).fetchall():
        when=r['assigned_start'] or r['need_at']
        start=time_to_minutes(when[11:16]) or 0; end=start+max(5,(r['duration_min'] or 30)+(r['travel_min'] or 0))
        done=r['status'] in ('Finalizado','Concluido')
        out.append(dict(r,kind='req',title=r['type'],note=f"{r['origin']} → {r['destination']}",task_date=when[:10],start_min=start,end_min=end,
            start_label=minutes_to_hhmm(start),end_label=minutes_to_hhmm(end),done=done,supplier=None,status_label=r['status'],
            link=url_for('agenda_view',user_id=r['user_id']) if done else url_for('requirements_panel',_anchor=f"req-{r['id']}")))
    return out

def load_work(*args,**kw):
    """Todo el trabajo asignado en el rango: actividades y requerimientos."""
    return load_operator_tasks(*args,**kw)+load_assigned_requirements(*args,**kw)

def default_task_vehicle(user_id):
    """Vehículo sugerido: el primero que la persona tiene habilitado como operador."""
    row=db().execute("""SELECT ov.vehicle_id FROM operator_vehicles ov JOIN operators o ON o.id=ov.operator_id
        WHERE o.user_id=? ORDER BY ov.id LIMIT 1""",(user_id,)).fetchone()
    return row['vehicle_id'] if row else None

def task_day_vehicle(user_id,day_iso,tasks=None):
    """Vehículo del día de una persona: el elegido en "Vehículo del día" (aunque aún no tenga actividades),
    si no el de sus actividades, y si no el sugerido por sus vehículos habilitados."""
    row=db().execute('SELECT vehicle_id FROM operator_task_days WHERE user_id=? AND task_date=?',(user_id,day_iso)).fetchone()
    if row: return row['vehicle_id']
    if tasks is None: tasks=load_operator_tasks(day_iso,day_iso,user_id=user_id)
    return next((t['vehicle_id'] for t in tasks if t['vehicle_id']),None) or default_task_vehicle(user_id)

def task_assignees():
    """Quienes pueden recibir actividades: los Operadores y los usuarios marcados como colaboradores."""
    return db().execute("""SELECT u.id,u.name,u.role,
        CASE WHEN EXISTS(SELECT 1 FROM operators o WHERE o.user_id=u.id) THEN 0 ELSE 1 END is_collaborator
        FROM users u WHERE EXISTS(SELECT 1 FROM operators o WHERE o.user_id=u.id) OR COALESCE(u.can_receive_tasks,0)=1
        ORDER BY is_collaborator,u.name""").fetchall()

def task_summary_text(operator_name,vehicle_name,tasks):
    """Resumen para pegar en WhatsApp, con el formato que usa coordinación."""
    lines=['*COORDINACIÓN LOGISTICA*',(operator_name or '').upper()]
    if vehicle_name: lines.append(vehicle_name.upper())
    for t in tasks:
        line=t['title'].upper()
        if t['note']: line+=f" ({t['note']})"
        if t['status']=='Hecha': line+=' ✅'
        lines.append(line)
    return '\n'.join(lines)

def personnel_status(day,assignees):
    """Estado de cada persona para el día: disponibles (en turno y sin actividades), ocupados (con actividades)
    y no_disponibles (descanso por turno, vacaciones, licencia, exámenes o ausente, con el motivo)."""
    day_iso=day.isoformat(); load={}
    for t in load_work(day_iso,day_iso):
        l=load.setdefault(t['user_id'],{'n':0,'min':0,'done':0}); l['n']+=1; l['min']+=t['end_min']-t['start_min']; l['done']+=t['done']
    ops={o['user_id']:o for o in db().execute('SELECT * FROM operators')}
    exc={s['operator_id']:(s['shift_name'] or s['type']) for s in db().execute('SELECT * FROM operator_shifts WHERE shift_date=?',(day_iso,))}
    groups={'disponibles':[],'ocupados':[],'no_disponibles':[]}
    for a in assignees:
        o=ops.get(a['id']); reason=''
        if o:
            if o['id'] in exc: reason=exc[o['id']]
            elif (o['status'] or '').startswith('Ausente'): reason='Ausente'
            elif pattern_is_on(o['shift_pattern'],o['shift_cycle_start'],day) is False: reason=f"Descanso ({o['shift_pattern']})"
        item={'id':a['id'],'name':a['name'],'is_operator':bool(o),'label':'Operador' if o else 'Colaborador','reason':reason}
        if a['id'] in load:
            l=load[a['id']]; item.update({'n_tasks':l['n'],'hours':format_duration(l['min']),'done':l['done']})
            groups['ocupados'].append(item)
        else: groups['no_disponibles' if reason else 'disponibles'].append(item)
    return groups

def build_day_list(day_iso,tasks):
    """Lista del día: un bloque por persona con su vehículo, carga total y una fila por actividad.
    Acompañantes: otras personas con una actividad del mismo nombre ese día."""
    def norm(s): return ' '.join((s or '').upper().split())
    same_title={}; people={}
    for t in tasks:
        if t['kind']=='task': same_title.setdefault(norm(t['title']),[]).append(t)
    for t in tasks:
        p=people.setdefault(t['user_id'],{'name':t['operator_name'],'user_id':t['user_id'],'rows':[],'minutes':0})
        mates=[m['operator_name'].split()[0] for m in same_title.get(norm(t['title']),[]) if t['kind']=='task' and m['user_id']!=t['user_id']]
        p['rows'].append(dict(t,mates=mates)); p['minutes']+=t['end_min']-t['start_min']
    vehicle_names={v['id']:v['name'] for v in db().execute('SELECT id,name FROM vehicles')}
    groups=sorted(people.values(),key=lambda p:p['name'].lower()); summaries=[]
    for p in groups:
        p['rows'].sort(key=lambda x:x['start_min'])
        p['vehicle']=vehicle_names.get(task_day_vehicle(p['user_id'],day_iso)) or next((x['vehicle_name'] for x in p['rows'] if x['vehicle_name']),'')
        p['n_tasks']=len(p['rows']); p['hours']=format_duration(p['minutes'])
        lines=[p['name'].upper()]+([p['vehicle'].upper()] if p['vehicle'] else [])
        for x in p['rows']:
            lines.append(x['title'].upper()+(f" ({x['note']})" if x['note'] else '')
                +(' + '+', '.join(x['mates']) if x['mates'] else '')+(' ✅' if x['done'] else ''))
        summaries.append('\n'.join(lines))
    return groups,('*COORDINACIÓN LOGISTICA*\n'+'\n\n'.join(summaries) if summaries else '')

@app.route('/actividades')
@admin_required
def operator_tasks_view():
    people=task_assignees()
    # Si se entra sin parámetros (ej. desde el menú), se retoma la última persona y día que se estaba editando.
    if 'user_id' not in request.args and 'fecha' not in request.args and session.get('tasks_last'):
        return redirect(url_for('operator_tasks_view',**session['tasks_last']))
    selected=next((o for o in people if o['id']==request.args.get('user_id',type=int)),None)
    day=parse_day(request.args.get('fecha')); day_iso=day.isoformat()
    session['tasks_last']={'user_id':selected['id'] if selected else None,'fecha':day_iso}
    vehicles=db().execute('SELECT id,name FROM vehicles ORDER BY name').fetchall()
    tasks=[]; summary=''; day_vehicle_id=None
    if selected:
        tasks=load_operator_tasks(day_iso,day_iso,user_id=selected['id'])
        day_vehicle_id=task_day_vehicle(selected['id'],day_iso,tasks)
        summary=task_summary_text(selected['name'],next((v['name'] for v in vehicles if v['id']==day_vehicle_id),''),tasks)
    return render_template('operator_tasks.html',todo=open_todo(request.args.get('pendiente',type=int)),operators=people,selected=selected,day_iso=day_iso,staff=personnel_status(day,people),
        day_label=f'{WEEKDAYS_LONG_ES[day.weekday()]} {day.day} de {MONTHS_ES[day.month-1]}',
        prev_day=(day-timedelta(days=1)).isoformat(),next_day=(day+timedelta(days=1)).isoformat(),today_iso=date.today().isoformat(),
        vehicles=vehicles,day_vehicle_id=day_vehicle_id,tasks=tasks,summary=summary,
        assigned_reqs=load_assigned_requirements(day_iso,day_iso,user_id=selected['id']) if selected else [],
        total_label=format_duration(sum(t['end_min']-t['start_min'] for t in tasks)))

@app.route('/actividades/agregar',methods=['POST'])
@admin_required
def add_operator_task():
    user_id=request.form.get('user_id',type=int); day_iso=parse_day(request.form.get('fecha')).isoformat()
    title=(request.form.get('title') or '').strip(); todo=open_todo(request.form.get('pendiente',type=int))
    back=url_for('operator_tasks_view',user_id=user_id,fecha=day_iso)
    if not title or not any(a['id']==user_id for a in task_assignees()):
        flash('Elige una persona y escribe el nombre de la actividad.','danger')
        return redirect(url_for('operator_tasks_view',user_id=user_id,fecha=day_iso,pendiente=todo['id']) if todo else back)
    start_time=(request.form.get('start_time') or '').strip()
    if time_to_minutes(start_time) is None: start_time=''
    duration=max(5,min(request.form.get('duration_min',type=int) or 30,12*60))
    vehicle_id=request.form.get('vehicle_id',type=int) or task_day_vehicle(user_id,day_iso)
    next_order=db().execute('SELECT COALESCE(MAX(sort_order),0)+1 FROM operator_tasks WHERE user_id=? AND task_date=?',(user_id,day_iso)).fetchone()[0]
    cur=db().execute("""INSERT INTO operator_tasks(user_id,task_date,vehicle_id,title,note,duration_min,start_time,sort_order,status,created_by,created_at)
        VALUES(?,?,?,?,?,?,?,?,'Pendiente',?,?)""",(user_id,day_iso,vehicle_id,title[:160],(request.form.get('note') or '').strip()[:160],
        duration,start_time,next_order,current_user()['id'],datetime.now().isoformat(timespec='seconds')))
    if todo: db().execute('UPDATE todos SET done_at=?,task_id=? WHERE id=?',(datetime.now().isoformat(timespec='seconds'),cur.lastrowid,todo['id']))
    db().commit(); flash(f'Actividad "{title}" guardada.'+(' El pendiente quedó como hecho.' if todo else ''),'success')
    return redirect(back)

def _task_or_404(task_id):
    t=db().execute('SELECT * FROM operator_tasks WHERE id=?',(task_id,)).fetchone()
    if not t: return None
    if controller_only(): return t
    return t if t['user_id']==current_user()['id'] else None

@app.route('/actividades/<int:task_id>/estado',methods=['POST'])
@login_required
def toggle_operator_task(task_id):
    t=_task_or_404(task_id)
    if not t: return redirect(home_url())
    done=t['status']!='Hecha'
    db().execute('UPDATE operator_tasks SET status=?,done_at=? WHERE id=?',('Hecha' if done else 'Pendiente',
        datetime.now().isoformat(timespec='seconds') if done else None,task_id))
    db().commit()
    return redirect(safe_next(url_for('my_tasks_view')))

@app.route('/actividades/<int:task_id>/editar',methods=['POST'])
@login_required
def edit_operator_task(task_id):
    t=_task_or_404(task_id)
    if not t or not controller_only(): return redirect(home_url())
    back=url_for('operator_tasks_view',user_id=t['user_id'],fecha=t['task_date'])
    action=request.form.get('action')
    if action=='eliminar':
        if release_todos('id=?',task_id): flash('La actividad venía de un pendiente: volvió a tu lista de pendientes.','success')
        db().execute('DELETE FROM operator_tasks WHERE id=?',(task_id,))
    elif action in ('subir','bajar'):
        siblings=[r['id'] for r in db().execute('SELECT id FROM operator_tasks WHERE user_id=? AND task_date=? ORDER BY sort_order,id',(t['user_id'],t['task_date']))]
        i=siblings.index(task_id); j=i-1 if action=='subir' else i+1
        if 0<=j<len(siblings):
            siblings[i],siblings[j]=siblings[j],siblings[i]
            for order,sid in enumerate(siblings,1): db().execute('UPDATE operator_tasks SET sort_order=? WHERE id=?',(order,sid))
    else:
        title=(request.form.get('title') or '').strip() or t['title']
        start_time=(request.form.get('start_time') or '').strip()
        if start_time and time_to_minutes(start_time) is None: start_time=''
        duration=max(5,min(request.form.get('duration_min',type=int) or t['duration_min'] or 30,12*60))
        db().execute('UPDATE operator_tasks SET title=?,note=?,duration_min=?,start_time=? WHERE id=?',
            (title[:160],(request.form.get('note') or '').strip()[:160],duration,start_time,task_id))
    db().commit()
    return redirect(back)

@app.route('/actividades/vehiculo',methods=['POST'])
@admin_required
def set_operator_task_vehicle():
    user_id=request.form.get('user_id',type=int); day_iso=parse_day(request.form.get('fecha')).isoformat()
    vehicle_id=request.form.get('vehicle_id',type=int)
    db().execute('UPDATE operator_tasks SET vehicle_id=? WHERE user_id=? AND task_date=?',(vehicle_id,user_id,day_iso))
    db().execute('INSERT OR REPLACE INTO operator_task_days(user_id,task_date,vehicle_id) VALUES(?,?,?)',(user_id,day_iso,vehicle_id))
    db().commit(); flash('Vehículo del día guardado.','success')
    return redirect(url_for('operator_tasks_view',user_id=user_id,fecha=day_iso))

# ============================================================
# Pendientes: lo que le van pidiendo al coordinador
# ============================================================
def open_todo(todo_id): return db().execute('SELECT * FROM todos WHERE id=? AND done_at IS NULL',(todo_id,)).fetchone() if todo_id else None

def todo_badge():
    """Pendientes abiertos y cuántos ya vencieron, para el contador del menú."""
    return db().execute('SELECT COUNT(*) n,COALESCE(SUM(due_date<>"" AND due_date<?),0) late FROM todos WHERE done_at IS NULL'.replace('"',"'"),(date.today().isoformat(),)).fetchone()

def release_todos(where,value):
    """Antes de borrar actividades: los pendientes que salieron de ellas se reabren si la actividad no alcanzó a hacerse."""
    tasks=f'SELECT id FROM operator_tasks WHERE {where}'
    reopened=db().execute(f"UPDATE todos SET done_at=NULL,task_id=NULL WHERE task_id IN ({tasks} AND status!='Hecha')",(value,)).rowcount
    db().execute(f'UPDATE todos SET task_id=NULL WHERE task_id IN ({tasks})',(value,))
    return reopened

def load_todos():
    """Pendientes abiertos, del más urgente al menos (los sin fecha al final), con su etiqueta de fecha."""
    today=date.today(); out=[]
    for r in db().execute("SELECT * FROM todos WHERE done_at IS NULL ORDER BY due_date='',due_date,id"):
        days=(date.fromisoformat(r['due_date'])-today).days if r['due_date'] else None
        dm=f"{r['due_date'][8:10]}-{r['due_date'][5:7]}"
        state,label=('none','Sin fecha') if days is None else ('late','Venció ayer' if days==-1 else f'Venció el {dm}') if days<0 else ('today','Hoy') if days==0 else ('next','Mañana' if days==1 else dm)
        out.append(dict(r,state=state,due_label=label))
    return out

def todo_form():
    """Lee y limpia el formulario; None si falta el texto. Un nombre escrito distinto (tildes, mayúsculas) usa el ya conocido."""
    f=lambda k,n: ' '.join((request.form.get(k) or '').split())[:n]
    text=f('text',160)
    if not text: flash('Escribe qué hay que hacer.','danger'); return None
    names={_place_key(n):n for n in todo_names()}
    person=lambda k: names.get(_place_key(f(k,60)),f(k,60))
    try: due=date.fromisoformat(request.form.get('due_date') or '').isoformat()
    except ValueError: due=''
    return text,person('asked_by'),person('for_whom'),due

def todo_names():
    """Nombres sugeridos: usuarios de la app y personas escritas antes."""
    rows=db().execute("SELECT asked_by name FROM todos UNION SELECT for_whom FROM todos UNION ALL SELECT name FROM users").fetchall()
    return sorted({_place_key(r['name']):r['name'] for r in rows if r['name']}.values(),key=str.lower)

@app.route('/pendientes',methods=['GET','POST'])
@admin_required
def todos_view():
    por='para' if request.args.get('por')=='para' else 'pidio'
    if request.method=='POST':
        data=todo_form()
        if data:
            db().execute('INSERT INTO todos(text,asked_by,for_whom,due_date,created_at) VALUES(?,?,?,?,?)',(*data,datetime.now().isoformat(timespec='seconds')))
            db().commit(); flash('Pendiente guardado.','success')
        return redirect(url_for('todos_view',por=por if por=='para' else None))
    history=request.args.get('ver')=='historial'; groups={}; rows=[]
    if history:
        rows=db().execute("""SELECT d.*,t.status task_status,t.user_id task_user,t.task_date,u.name task_person FROM todos d LEFT JOIN operator_tasks t ON t.id=d.task_id
            LEFT JOIN users u ON u.id=t.user_id WHERE d.done_at IS NOT NULL ORDER BY d.done_at DESC LIMIT 300""").fetchall()
    else:
        for t in load_todos(): groups.setdefault(t['for_whom' if por=='para' else 'asked_by'],[]).append(t)
    just_done=db().execute('SELECT * FROM todos WHERE id=? AND done_at IS NOT NULL',(request.args.get('hecho',type=int),)).fetchone()
    return render_template('todos.html',history=history,groups=groups,rows=rows,por=por,names=todo_names(),just_done=just_done,
        done_total=db().execute('SELECT COUNT(*) FROM todos WHERE done_at IS NOT NULL').fetchone()[0])

@app.route('/pendientes/<int:todo_id>/estado',methods=['POST'])
@admin_required
def toggle_todo(todo_id):
    back=safe_next(url_for('todos_view')); t=db().execute('SELECT * FROM todos WHERE id=?',(todo_id,)).fetchone()
    if not t: return redirect(back)
    if t['done_at']:
        db().execute('UPDATE todos SET done_at=NULL,task_id=NULL WHERE id=?',(todo_id,))
        flash('El pendiente volvió a la lista.'+(' La actividad que se creó sigue en Actividades.' if t['task_id'] else ''),'success')
    else:
        db().execute('UPDATE todos SET done_at=? WHERE id=?',(datetime.now().isoformat(timespec='seconds'),todo_id))
        if back.startswith(url_for('todos_view')): back=url_for('todos_view',hecho=todo_id,por='para' if 'por=para' in back else None)
    db().commit()
    return redirect(back)

@app.route('/pendientes/<int:todo_id>/editar',methods=['POST'])
@admin_required
def edit_todo(todo_id):
    if request.form.get('action')=='eliminar':
        db().execute('DELETE FROM todos WHERE id=?',(todo_id,)); db().commit(); flash('Pendiente eliminado.','success')
    else:
        data=todo_form()
        if data: db().execute('UPDATE todos SET text=?,asked_by=?,for_whom=?,due_date=? WHERE id=?',(*data,todo_id)); db().commit(); flash('Cambios guardados.','success')
    return redirect(safe_next(url_for('todos_view')))

@app.route('/pendientes/<int:todo_id>/actividad')
@admin_required
def todo_to_task(todo_id):
    """Abre Asignar actividades con el texto y la persona cargados; el pendiente se marca hecho al guardar la actividad."""
    t=open_todo(todo_id)
    if not t: flash('Ese pendiente ya no está abierto.','danger'); return redirect(url_for('todos_view'))
    person=next((p['id'] for p in task_assignees() if t['for_whom'] and _place_key(p['name'])==_place_key(t['for_whom'])),None)
    return redirect(url_for('operator_tasks_view',user_id=person,fecha=max(t['due_date'],date.today().isoformat()),pendiente=todo_id))

# ============================================================
# Dashboard y calendario
# ============================================================
@app.route('/dashboard')
@admin_required
def dashboard():
    today=date.today(); today_iso=today.isoformat()
    staff=personnel_status(today,task_assignees())
    on_shift=sorted((p for p in staff['disponibles']+staff['ocupados'] if p['is_operator'] and not p['reason']),key=lambda p:p['name'].lower())
    tasks=load_work(today_iso,today_iso)
    groups,summary=build_day_list(today_iso,tasks)
    vehicles=vehicle_rows([today])
    pending=db().execute("SELECT * FROM requirements WHERE status IN ('Pendiente','Revisión y confirme') ORDER BY priority DESC,need_at").fetchall()
    return render_template('dashboard.html',todos=load_todos(),today_iso=today_iso,pending_reqs=pending,
        today_label=f'{WEEKDAYS_LONG_ES[today.weekday()]} {today.day} de {MONTHS_ES[today.month-1]}',
        on_shift=on_shift,operators_total=db().execute('SELECT COUNT(*) FROM operators').fetchone()[0],
        vehicles_total=len(vehicles),vehicles_available=sum(v['current_status']=='Disponible' for v in vehicles),
        vehicles_in_use=[v for v in vehicles if v['current_status']=='En uso'],
        tasks_total=len(tasks),tasks_done=sum(t['done'] for t in tasks),list_groups=groups,list_summary=summary,list_day=today_iso)

def block_style(t): return TASK_DONE_STYLE if t['done'] else REQ_STYLE if t['kind']=='req' else TASK_STYLE

@app.route('/calendario')
@admin_required
def calendar_view():
    today=date.today(); today_iso=today.isoformat()
    view=request.args.get('view','semana')
    if view not in ('dia','semana','mes','lista'): view='semana'
    anchor=parse_day(request.args.get('anchor'))
    if view=='semana': anchor-=timedelta(days=anchor.weekday())
    _,dates,period_label=build_period('dia' if view=='lista' else view,anchor)
    prev_anchor,next_anchor=period_nav(view,dates)
    user_filter=request.args.get('user_id',type=int); vehicle_filter=request.args.get('vehicle_id',type=int)
    tasks_by_day={}
    for t in load_work(dates[0].isoformat(),dates[-1].isoformat(),user_id=user_filter,vehicle_id=vehicle_filter):
        tasks_by_day.setdefault(t['task_date'],[]).append(t)

    hour_marks=[]; cal_days=[]; month_days=[]; lead=trail=0; groups=[]; summary=''
    if view in ('dia','semana'):
        blocks_by_day={}
        for d in dates:
            blocks_by_day[d.isoformat()]=[dict(t,icon='✅' if t['done'] else '📋' if t['kind']=='req' else '📝',**block_style(t))
                for t in tasks_by_day.get(d.isoformat(),[])]
        every=[b for blocks in blocks_by_day.values() for b in blocks]
        window_start=min([7*60]+[b['start_min']//60*60 for b in every])
        window_end=max([19*60]+[-(-b['end_min']//60)*60 for b in every])
        for blocks in blocks_by_day.values(): layout_calendar_blocks(blocks,window_start,window_end)
        hour_marks=[{'label':f'{h//60:02d}:00','top_pct':round((h-window_start)/(window_end-window_start)*100,2)} for h in range(window_start,window_end+1,60)]
        cal_days=[{'weekday':WEEKDAYS_SHORT_ES[d.weekday()].upper(),'label':f'{d.day} {MONTHS_ES[d.month-1][:3].upper()}',
            'is_today':d==today,'blocks':blocks_by_day[d.isoformat()]} for d in dates]
    elif view=='lista':
        groups,summary=build_day_list(dates[0].isoformat(),tasks_by_day.get(dates[0].isoformat(),[]))
    else:
        lead=dates[0].weekday(); trail=-(lead+len(dates))%7
        for d in dates:
            ts=tasks_by_day.get(d.isoformat(),[])
            month_days.append({'iso':d.isoformat(),'day_num':d.day,'is_today':d==today,'count':len(ts),
                'colors':[block_style(t)['fg'] for t in ts[:4]]})
    return render_template('calendar.html',view=view,anchor=anchor.isoformat(),period_label=period_label,today_iso=today_iso,
        prev_anchor=prev_anchor,next_anchor=next_anchor,user_filter=user_filter,vehicle_filter=vehicle_filter,
        people=task_assignees(),cal_vehicles=db().execute('SELECT id,name FROM vehicles ORDER BY name').fetchall(),
        hour_marks=hour_marks,cal_days=cal_days,month_days=month_days,month_lead_blanks=lead,month_trail_blanks=trail,
        list_groups=groups,list_summary=summary,list_day=dates[0].isoformat())

# ============================================================
# Operadores
# ============================================================
@app.route('/operadores',methods=['GET','POST'])
@admin_required
def operators_day():
    if request.method=='POST':
        action=request.form.get('action','update')
        if action=='create':
            name=request.form.get('name','').strip(); email=request.form.get('email','').strip().lower()
            if not name or not email:
                flash('Nombre y correo son obligatorios.','danger')
            elif not email.endswith('@'+ACCOUNT_EMAIL_DOMAIN):
                flash(f'Solo se permiten correos del dominio @{ACCOUNT_EMAIL_DOMAIN}.','danger')
            elif db().execute('SELECT 1 FROM users WHERE email=?',(email,)).fetchone():
                flash('Ya existe un usuario con ese correo.','danger')
            else:
                pattern=request.form.get('shift_pattern','7x7')
                if pattern=='__custom__':
                    pattern=normalize_shift_pattern(request.form.get('shift_pattern_custom','')) or '7x7'
                elif not normalize_shift_pattern(pattern):
                    pattern='7x7'
                cur=db().execute('INSERT INTO users(name,email,password_hash,role,phone) VALUES(?,?,?,?,?)',(
                    name,email,generate_password_hash(request.form.get('password') or '1234'),'Operador',request.form.get('phone','').strip()))
                op_cur=db().execute('INSERT INTO operators(user_id,status,detail,licenses,base,accredited_sites,score,shift_pattern,shift_cycle_start) VALUES(?,?,?,?,?,?,?,?,?)',(
                    cur.lastrowid,'Habilitado',request.form.get('detail',''),request.form.get('licenses','B'),
                    request.form.get('base','Antofagasta Centro'),request.form.get('accredited_sites',''),4.8,
                    pattern,request.form.get('shift_cycle_start','')))
                for vid in request.form.getlist('vehicle_ids'):
                    db().execute('INSERT INTO operator_vehicles(operator_id,vehicle_id) VALUES(?,?)',(op_cur.lastrowid,int(vid)))
                db().commit(); flash('Operador creado correctamente.','success')
            return redirect(url_for('operators_day'))
        if action=='exception':
            exc_type=request.form.get('type','Vacaciones')
            if exc_type not in EXCEPTION_TYPES: exc_type='Vacaciones'
            label=request.form.get('shift_name','').strip() or exc_type
            oid=int(request.form['operator_id'])
            try:
                start=date.fromisoformat(request.form['start_date']); end=date.fromisoformat(request.form['end_date'])
            except ValueError:
                flash('Fechas de excepción inválidas.','danger')
                return redirect(url_for('operators_day'))
            if end<start: start,end=end,start
            n=0; d=start
            while d<=end and n<366:
                db().execute('INSERT INTO operator_shifts(operator_id,shift_date,start_time,end_time,shift_name,type) VALUES(?,?,?,?,?,?)',
                    (oid,d.isoformat(),'00:00','23:59',label,exc_type))
                d+=timedelta(days=1); n+=1
            db().commit(); flash(f'{exc_type} registrada del {start.isoformat()} al {end.isoformat()}.','success')
        else:
            oid=int(request.form['operator_id'])
            pattern=request.form.get('shift_pattern','7x7')
            if pattern=='__custom__':
                pattern=normalize_shift_pattern(request.form.get('shift_pattern_custom','')) or '7x7'
            elif not normalize_shift_pattern(pattern):
                pattern='7x7'
            db().execute('UPDATE operators SET status=?,detail=?,licenses=?,base=?,accredited_sites=?,shift_pattern=?,shift_cycle_start=? WHERE id=?',(
                request.form['status'],request.form['detail'],request.form['licenses'],request.form['base'],
                request.form.get('accredited_sites',''),pattern,request.form.get('shift_cycle_start',''),oid))
            db().execute('DELETE FROM operator_vehicles WHERE operator_id=?',(oid,))
            for vid in request.form.getlist('vehicle_ids'):
                db().execute('INSERT INTO operator_vehicles(operator_id,vehicle_id) VALUES(?,?)',(oid,int(vid)))
            db().commit(); flash('Operador actualizado.','success')
        return redirect(url_for('operators_day',view=request.form.get('view','semana'),anchor=request.form.get('anchor',''),
            operator=request.form.get('operator_filter',''),estado=request.form.get('estado_filter','')))

    view=request.args.get('view','semana')
    if view not in ('dia','semana','mes'): view='semana'
    raw_anchor=request.args.get('anchor') or ''
    anchor=parse_day(raw_anchor+'-01' if len(raw_anchor)==7 else raw_anchor)  # <input type="month"> envía AAAA-MM
    view,dates,period_label=build_period(view,anchor)
    today=date.today(); needed={*dates,today}  # hoy siempre, para el estado actual aunque se mire otra semana
    lo,hi=min(needed).isoformat(),max(needed).isoformat()
    all_rows=db().execute('SELECT o.*,u.name,u.email,u.phone FROM operators o JOIN users u ON u.id=o.user_id ORDER BY u.name').fetchall()
    exceptions={(s['operator_id'],s['shift_date']):s for s in db().execute('SELECT * FROM operator_shifts WHERE shift_date BETWEEN ? AND ?',(lo,hi))}
    tasks={}
    for t in load_work(lo,hi): tasks.setdefault((t['user_id'],t['task_date']),[]).append(t)

    def block(status,label,start='',end='',link=''):
        return {'start':start,'end':end,'label':label,'status':status,'status_class':STATUS_CLASS.get(status,''),'link':link}
    def day_blocks_for(o,d):
        iso=d.isoformat(); blocks=[]
        exc=exceptions.get((o['id'],iso))
        if exc: blocks.append(block(exc['type'],exc['shift_name'] or exc['type']))
        for t in sorted(tasks.get((o['user_id'],iso),[]),key=lambda t:t['start_min']):
            blocks.append(block('Hecha' if t['done'] else 'Con actividades',t['title'],t['start_label'],t['end_label'],t['link']))
        if blocks: return blocks
        if pattern_is_on(o['shift_pattern'],o['shift_cycle_start'],d) is False: return [block('Descanso','Descanso')]
        return [block('Disponible','Disponible')]

    vehicles_of={}
    for row in db().execute('SELECT ov.operator_id,v.id,v.name FROM operator_vehicles ov JOIN vehicles v ON v.id=ov.vehicle_id ORDER BY ov.id'):
        vehicles_of.setdefault(row['operator_id'],[]).append(row)
    operators=[]
    for i,o in enumerate(all_rows):
        now=day_blocks_for(o,today)[0]; n_tasks=len(tasks.get((o['user_id'],today.isoformat()),[]))
        status,sub=now['status'],now['label']
        if status in ('Con actividades','Hecha'): status,sub='Con actividades',f"{n_tasks} actividad{'es' if n_tasks!=1 else ''} hoy"
        elif status=='Disponible': sub='Sin actividades'
        sites=[x.strip() for x in (o['accredited_sites'] or '').split(',') if x.strip()]
        operators.append(dict(o,vehicle_ids=[v['id'] for v in vehicles_of.get(o['id'],[])],vehicle_names=[v['name'] for v in vehicles_of.get(o['id'],[])],
            sites_shown=sites[:2],sites_extra=max(0,len(sites)-2),
            avatar_letter=(o['name'] or '?').strip()[:1].upper(),avatar_color=AVATAR_COLORS[i%len(AVATAR_COLORS)],
            current_status=status,current_sub=sub,current_status_class=STATUS_CLASS.get(status,''),
            days={d.isoformat():day_blocks_for(o,d) for d in dates}))
    operator_filter=request.args.get('operator',type=int); estado_filter=request.args.get('estado','')
    visible=[o for o in operators if (not operator_filter or o['id']==operator_filter) and (not estado_filter or o['current_status']==estado_filter)]
    prev_anchor,next_anchor=period_nav(view,dates)
    return render_template('operators.html',operators=visible,all_operators=operators,view=view,anchor=anchor.isoformat(),period_label=period_label,
        period_dates=period_columns(dates),operator_filter=operator_filter,estado_filter=estado_filter,estado_options=ESTADO_OPTIONS,
        exception_types=EXCEPTION_TYPES,shift_patterns=sorted(set(SHIFT_PRESETS)|{o['shift_pattern'] for o in all_rows if o['shift_pattern']}),
        prev_anchor=prev_anchor,next_anchor=next_anchor,domain=ACCOUNT_EMAIL_DOMAIN,
        all_vehicles=db().execute('SELECT id,name,type,license_required FROM vehicles ORDER BY type,name').fetchall())

# ============================================================
# Usuarios
# ============================================================
@app.route('/usuarios',methods=['GET','POST'])
@admin_required
def users_view():
    if request.method=='POST':
        email=request.form['email'].strip().lower()
        role=request.form['role']
        name=request.form['name'].strip()
        if role not in USER_ROLES:
            flash('Tipo de usuario no válido.','danger')
            return redirect(url_for('users_view'))
        if role=='Operador':
            flash('Los operadores se crean desde la página de Operadores, no aquí.','danger')
            return redirect(url_for('operators_day'))
        if not email.endswith('@'+ACCOUNT_EMAIL_DOMAIN):
            flash(f'Solo se permiten correos del dominio @{ACCOUNT_EMAIL_DOMAIN}.','danger')
        elif db().execute('SELECT 1 FROM users WHERE email=?',(email,)).fetchone():
            flash('Ya existe un usuario con ese correo.','danger')
        else:
            db().execute('INSERT INTO users(name,email,password_hash,role,phone) VALUES(?,?,?,?,?)',(
                name,email,generate_password_hash(request.form.get('password') or '1234'),role,request.form.get('phone','').strip()))
            db().commit(); flash('Usuario creado correctamente.','success')
    rows=db().execute('''SELECT u.*,o.status operator_status,o.licenses,o.base,o.accredited_sites,o.detail operator_detail FROM users u LEFT JOIN operators o ON o.user_id=u.id ORDER BY u.name COLLATE NOCASE''').fetchall()
    # Agrupa por tipo; los Operadores se separan en operadores y choferes según el cargo guardado en el detalle.
    icons={'Administrador':'🛡️','Operador':'👷','Chofer':'🚚','Gerencia/Dirección':'🏢','Jefatura de área':'📋','Supervisor/Coordinador':'🧭'}
    labels={'Administrador':'Administradores','Operador':'Operadores','Chofer':'Choferes'}
    buckets={k:[] for k in ['Administrador','Operador','Chofer',*USER_ROLES]}
    for u in rows:
        chofer=u['role']=='Operador' and (u['operator_detail'] or '').strip().upper().startswith('CHOFER')
        buckets.setdefault('Chofer' if chofer else u['role'],[]).append(u)
    return render_template('users.html',user_groups=[{'key':k,'label':labels.get(k,k),'icon':icons.get(k,'👤'),'rows':v} for k,v in buckets.items() if v])

@app.route('/usuarios/<int:user_id>/editar',methods=['GET','POST'])
@admin_required
def edit_user(user_id):
    user=db().execute("""SELECT u.*,o.id operator_id,o.status operator_status,o.detail,o.licenses,o.base,o.accredited_sites
                         FROM users u LEFT JOIN operators o ON o.user_id=u.id WHERE u.id=?""",(user_id,)).fetchone()
    if not user:
        flash('Usuario no encontrado.','danger'); return redirect(url_for('users_view'))
    if request.method=='POST':
        email=request.form['email'].strip().lower(); role=request.form['role']
        if role not in USER_ROLES:
            flash('Tipo de usuario no válido.','danger'); return redirect(url_for('edit_user',user_id=user_id))
        if user['email']==PROTECTED_ADMIN_EMAIL and (role!='Administrador' or email!=PROTECTED_ADMIN_EMAIL):
            flash('Esta cuenta de administrador está protegida: no se puede cambiar su rol ni su correo.','danger')
            return redirect(url_for('edit_user',user_id=user_id))
        duplicate=db().execute('SELECT id FROM users WHERE email=? AND id<>?',(email,user_id)).fetchone()
        if not email.endswith('@'+ACCOUNT_EMAIL_DOMAIN):
            flash(f'Solo se permiten correos del dominio @{ACCOUNT_EMAIL_DOMAIN}.','danger')
        elif duplicate:
            flash('El correo ya está registrado por otro usuario.','danger')
        else:
            db().execute('UPDATE users SET name=?,email=?,role=?,phone=?,can_receive_tasks=? WHERE id=?',(request.form['name'].strip(),email,role,request.form.get('phone','').strip(),
                1 if (role!='Operador' and request.form.get('can_receive_tasks')) else 0,user_id))
            if request.form.get('password','').strip():
                db().execute('UPDATE users SET password_hash=? WHERE id=?',(generate_password_hash(request.form['password']),user_id))
            op=db().execute('SELECT id FROM operators WHERE user_id=?',(user_id,)).fetchone()
            if role=='Operador':
                if op:
                    db().execute('UPDATE operators SET status=?,detail=?,licenses=?,base=?,accredited_sites=? WHERE user_id=?',(request.form.get('operator_status','Habilitado'),request.form.get('detail',''),request.form.get('licenses','B'),request.form.get('base','Antofagasta Centro'),request.form.get('accredited_sites',''),user_id))
                else:
                    db().execute('INSERT INTO operators(user_id,status,detail,licenses,base,accredited_sites,score) VALUES(?,?,?,?,?,?,?)',(user_id,request.form.get('operator_status','Habilitado'),request.form.get('detail',''),request.form.get('licenses','B'),request.form.get('base','Antofagasta Centro'),request.form.get('accredited_sites',''),4.8))
            elif op: remove_operator_profile(op['id'])
            db().commit(); flash('Usuario actualizado correctamente.','success'); return redirect(url_for('users_view'))
    return render_template('user_edit.html',user=user)

@app.route('/usuarios/<int:user_id>/eliminar',methods=['POST'])
@admin_required
def delete_user(user_id):
    if user_id==current_user()['id']:
        flash('No puede eliminar su propia cuenta mientras tiene la sesión iniciada.','danger'); return redirect(url_for('users_view'))
    user=db().execute('SELECT * FROM users WHERE id=?',(user_id,)).fetchone()
    if not user:
        flash('Usuario no encontrado.','danger'); return redirect(url_for('users_view'))
    if user['email']==PROTECTED_ADMIN_EMAIL:
        flash('Esta cuenta de administrador está protegida y no se puede eliminar.','danger'); return redirect(url_for('users_view'))
    op=db().execute('SELECT id FROM operators WHERE user_id=?',(user_id,)).fetchone()
    if op: remove_operator_profile(op['id'])
    release_todos('user_id=?',user_id)
    detach('users',user_id,owned=('operator_tasks','notifications','password_resets'))
    db().execute('DELETE FROM operator_task_days WHERE user_id=?',(user_id,))
    db().execute('DELETE FROM users WHERE id=?',(user_id,))
    db().commit(); flash('Usuario eliminado.','success')
    return redirect(url_for('users_view'))

# ============================================================
# Vehículos
# ============================================================
def vehicle_rows(dates):
    """Vehículos con sus bloques por día (mantención, uso según actividades o disponible) y su estado de hoy."""
    today=date.today(); needed={*dates,today}; lo,hi=min(needed).isoformat(),max(needed).isoformat()
    blocks={}
    def add(vehicle_id,day,**b): blocks.setdefault((vehicle_id,day),[]).append(dict(b,status_class=STATUS_CLASS.get(b['status'],'')))
    for s in db().execute('SELECT * FROM vehicle_blocks WHERE block_date BETWEEN ? AND ?',(lo,hi)):
        add(s['vehicle_id'],s['block_date'],start=s['start_time'],end=s['end_time'],status=s['type'],operator_name='',type=s['label'] or s['type'])
    for t in load_work(lo,hi):
        if t['vehicle_id']: add(t['vehicle_id'],t['task_date'],start=t['start_label'],end=t['end_label'],status='En uso',operator_name=t['operator_name'],type=t['title'])
    def day_blocks(v,d):
        found=blocks.get((v['id'],d.isoformat()))
        if found: return sorted((dict(b) for b in found),key=lambda b:b['start'] or '')
        status=v['status'] if v['status'] in VEHICLE_EXCEPTION_TYPES else 'Disponible'
        return [{'start':'','end':'','status':status,'status_class':STATUS_CLASS[status],'operator_name':'','type':status}]
    out=[]
    for v in db().execute('SELECT * FROM vehicles ORDER BY type,name').fetchall():
        today_blocks=day_blocks(v,today); now=today_blocks[0]
        sites=[x.strip() for x in (v['accredited_sites'] or '').split(',') if x.strip()]
        out.append(dict(v,sites_shown=sites[:3],sites_extra=max(0,len(sites)-3),current_status=now['status'],current_status_class=now['status_class'],
            current_people=sorted({b['operator_name'] for b in today_blocks if b['operator_name']}),
            days={d.isoformat():day_blocks(v,d) for d in dates}))
    return out

@app.route('/vehiculos',methods=['GET','POST'])
@admin_required
def vehicles_view():
    if request.method=='POST':
        action=request.form.get('action','update')
        if action=='create':
            db().execute('''INSERT INTO vehicles(name,type,plate,capacity,license_required,status,maintenance_due,brand_model,year,base,accredited_sites)
                VALUES(?,?,?,?,?,?,?,?,?,?,?)''',(
                request.form['name'],request.form['type'],request.form['plate'],int(request.form.get('capacity') or 0),
                request.form['license_required'],request.form['status'],request.form.get('maintenance_due',''),
                request.form.get('brand_model',''),request.form.get('year',''),request.form.get('base',''),request.form.get('accredited_sites','')))
            db().commit(); flash('Vehículo agregado.','success')
        elif action=='exception':
            vid=int(request.form['vehicle_id']); exc_type=request.form.get('type','Mantención')
            if exc_type not in VEHICLE_EXCEPTION_TYPES: exc_type='Mantención'
            label=request.form.get('label','').strip() or exc_type
            try:
                start=date.fromisoformat(request.form['start_date']); end=date.fromisoformat(request.form['end_date'])
            except ValueError:
                flash('Fechas inválidas.','danger'); return redirect(url_for('vehicles_view'))
            if end<start: start,end=end,start
            d=start; n=0
            while d<=end and n<366:
                db().execute('INSERT INTO vehicle_blocks(vehicle_id,block_date,start_time,end_time,type,label) VALUES(?,?,?,?,?,?)',
                    (vid,d.isoformat(),request.form.get('start_time','00:00'),request.form.get('end_time','23:59'),exc_type,label))
                d+=timedelta(days=1); n+=1
            db().commit(); flash(f'{exc_type} registrada del {start.isoformat()} al {end.isoformat()}.','success')
        else:
            vid=int(request.form['vehicle_id'])
            db().execute('''UPDATE vehicles SET name=?,type=?,plate=?,capacity=?,license_required=?,status=?,maintenance_due=?,
                brand_model=?,year=?,base=?,accredited_sites=? WHERE id=?''',(
                request.form['name'],request.form['type'],request.form['plate'],int(request.form.get('capacity') or 0),
                request.form['license_required'],request.form['status'],request.form.get('maintenance_due',''),
                request.form.get('brand_model',''),request.form.get('year',''),request.form.get('base',''),request.form.get('accredited_sites',''),vid))
            db().commit(); flash('Vehículo actualizado.','success')
        return redirect(url_for('vehicles_view',view=request.form.get('view','semana'),anchor=request.form.get('anchor','')))

    view=request.args.get('view','semana')
    if view not in ('dia','semana','mes'): view='semana'
    anchor=parse_day(request.args.get('anchor'))
    view,dates,period_label=build_period(view,anchor)
    vehicles=vehicle_rows(dates)
    type_filter=request.args.get('tipo',''); estado_filter=request.args.get('estado','')
    visible=[v for v in vehicles if (not type_filter or v['type']==type_filter) and (not estado_filter or v['current_status']==estado_filter)]

    window_start,window_end=7*60,19*60
    if view=='dia':
        iso=dates[0].isoformat()
        spans=[(b,time_to_minutes(b['start']),time_to_minutes(b['end'])) for v in visible for b in v['days'][iso]]
        # Los bloques sin horario o de día completo (mantención 00:00-23:59) ocupan toda la ventana sin estirarla.
        def full_day(s,e): return s is None or e is None or e<=s or e-s>=23*60
        timed=[(s,e) for _,s,e in spans if not full_day(s,e)]
        window_start=min([window_start]+[s//60*60 for s,_ in timed]); window_end=max([window_end]+[-(-e//60)*60 for _,e in timed])
        for b,s,e in spans:
            if full_day(s,e): s,e=window_start,window_end
            b['slot_start']=round((s-window_start)/30)+1
            b['slot_end']=max(b['slot_start']+1,round((e-window_start)/30)+1)
    hour_marks=[{'label':f'{h//60:02d}:00','slot':(h-window_start)//30+1} for h in range(window_start,window_end+1,60)]
    selected_id=request.args.get('selected_vehicle_id',type=int)
    selected=next((v for v in vehicles if v['id']==selected_id),None) or (visible[0] if visible else None)
    prev_anchor,next_anchor=period_nav(view,dates)
    return render_template('vehicles.html',vehicles=visible,all_vehicles=vehicles,view=view,anchor=anchor.isoformat(),period_label=period_label,
        period_dates=period_columns(dates),type_filter=type_filter,estado_filter=estado_filter,vehicle_types=VEHICLE_TYPES,
        estado_options=['En uso','Disponible','Mantención','Fuera de servicio'],exception_types=VEHICLE_EXCEPTION_TYPES,
        hour_marks=hour_marks,total_slots=(window_end-window_start)//30,single_date=dates[0].isoformat() if view=='dia' else None,
        selected_vehicle=selected,prev_anchor=prev_anchor,next_anchor=next_anchor)

@app.route('/vehiculos/<int:vehicle_id>/eliminar',methods=['POST'])
@admin_required
def delete_vehicle(vehicle_id):
    detach('vehicles',vehicle_id,owned=('vehicle_blocks','operator_vehicles','vehicle_site_assignments'))
    db().execute('DELETE FROM operator_task_days WHERE vehicle_id=?',(vehicle_id,))
    deleted=db().execute('DELETE FROM vehicles WHERE id=?',(vehicle_id,)).rowcount
    db().commit(); flash('Vehículo eliminado.' if deleted else 'Vehículo no encontrado.','success' if deleted else 'danger')
    return redirect(url_for('vehicles_view'))

# ============================================================
# Requerimientos
# ============================================================
def audit(req_id,action,detail=''):
    """Historial interno de cada requerimiento (no tiene pantalla propia en la versión básica)."""
    db().execute('INSERT INTO audit(requirement_id,user_id,action,detail,created_at) VALUES(?,?,?,?,?)',
        (req_id,current_user()['id'],action,detail,datetime.now().isoformat(timespec='seconds')))

def full_address(place):
    """Dirección con su ciudad: muchas solo traen calle y número, y sin ciudad el mapa puede ubicarlas en otra parte."""
    address=(place['address'] or '').strip(); city=(place['city'] or '').strip()
    return f'{address}, {city}' if address and city and _place_key(city) not in _place_key(address) else address

def geocode_address(address):
    """Convierte una dirección de texto en (lat,lng) usando el geocodificador de OpenRouteService."""
    api_key=os.environ.get('ORS_API_KEY','').strip()
    address=(address or '').strip()
    if not api_key or not address: return None
    params=urllib.parse.urlencode({'api_key':api_key,'text':address,'size':1,'boundary.country':'CL'})
    try:
        with urllib.request.urlopen(f'{ORS_GEOCODE_URL}?{params}',timeout=10) as response:
            data=json.loads(response.read().decode('utf-8'))
    except (urllib.error.URLError,TimeoutError):
        return None
    features=data.get('features') or []
    if not features: return None
    lng,lat=features[0]['geometry']['coordinates']
    return (lat,lng)

def reverse_geocode(lat,lng):
    """Convierte coordenadas en una dirección legible usando el geocodificador inverso de OpenRouteService."""
    api_key=os.environ.get('ORS_API_KEY','').strip()
    if not api_key: return None
    params=urllib.parse.urlencode({'api_key':api_key,'point.lat':lat,'point.lon':lng,'size':1})
    try:
        with urllib.request.urlopen(f'{ORS_REVERSE_URL}?{params}',timeout=10) as response:
            data=json.loads(response.read().decode('utf-8'))
    except (urllib.error.URLError,TimeoutError):
        return None
    features=data.get('features') or []
    if not features: return None
    return features[0]['properties'].get('label','')

def estimate_route(origin, destination):
    """Obtiene duración y distancia usando OpenRouteService (Directions API).

    origin/destination son filas de la tabla destinations (con name/address/lat/lng).
    Requiere ORS_API_KEY en las variables de entorno.
    """
    if origin['name'].strip()==destination['name'].strip():
        return {'minutes':0,'distance_km':0.0,'source':'Mismo lugar'}
    api_key=os.environ.get('ORS_API_KEY','').strip()
    if not api_key:
        raise RuntimeError('Falta configurar ORS_API_KEY.')

    def coords_for(place):
        if place['lat'] is not None and place['lng'] is not None:
            return (place['lat'],place['lng'])
        found=geocode_address(full_address(place) or place['name'])
        if not found:
            raise RuntimeError(f"No se pudo ubicar la dirección de \"{place['name']}\".")
        db().execute('UPDATE destinations SET lat=?,lng=? WHERE id=?',(found[0],found[1],place['id'])); db().commit()
        return found

    o_lat,o_lng=coords_for(origin)
    d_lat,d_lng=coords_for(destination)
    payload={'coordinates':[[o_lng,o_lat],[d_lng,d_lat]]}
    req=urllib.request.Request(
        ORS_DIRECTIONS_URL,
        data=json.dumps(payload).encode('utf-8'),
        headers={'Authorization':api_key,'Content-Type':'application/json'},
        method='POST'
    )
    try:
        with urllib.request.urlopen(req,timeout=12) as response:
            data=json.loads(response.read().decode('utf-8'))
    except urllib.error.HTTPError as exc:
        detail=exc.read().decode('utf-8',errors='ignore')
        raise RuntimeError(f'OpenRouteService respondió {exc.code}: {detail[:180]}') from exc
    except (urllib.error.URLError,TimeoutError) as exc:
        raise RuntimeError('No fue posible conectarse al servicio de rutas.') from exc
    routes=data.get('routes') or []
    if not routes:
        raise RuntimeError('No se encontró una ruta entre las direcciones seleccionadas.')
    summary=routes[0]['summary']
    return {
        'minutes':max(1,round(summary['duration']/60)),
        'distance_km':round(summary['distance']/1000,1),
        'source':'OpenRouteService'
    }

@app.route('/nuevo',methods=['GET','POST'])
@login_required
def new_requirement():
    if is_operator(): return redirect(home_url())
    locations=db().execute('SELECT * FROM destinations WHERE active=1 ORDER BY category,name').fetchall()
    if request.method=='POST':
        typ=request.form.get('type','').strip()
        try: dur=max(10,int(request.form.get('duration_min') or 60))
        except ValueError: dur=60
        try: need=datetime.fromisoformat(request.form['need_at'])
        except (KeyError,ValueError): need=datetime.now()+timedelta(days=1)
        o=request.form.get('origin','').strip(); de=request.form.get('destination','').strip()
        try: weight=float(request.form.get('weight_kg') or 0)
        except ValueError: weight=0
        if typ not in TYPE_ICON:
            flash('Seleccione un tipo de requerimiento.','danger'); return redirect(url_for('new_requirement'))
        by_name={row['name']:row for row in locations}

        review_reason=''
        travel=0; distance=0.0; travel_source=''
        if o not in by_name or de not in by_name:
            review_reason='El origen o destino seleccionado ya no está disponible; debe validarse manualmente.'
        else:
            origin_row=by_name[o]; destination_row=by_name[de]
            try:
                route=estimate_route(origin_row,destination_row)
                travel=route['minutes']; distance=route['distance_km']; travel_source=route['source']
            except RuntimeError as exc:
                review_reason=f'No se pudo calcular el tiempo de traslado: {exc}'
        if not review_reason and need-datetime.now()<timedelta(minutes=dur*3) and typ!='Urgencia':
            review_reason=f'La solicitud fue registrada con menos de {dur*3} minutos de anticipación.'

        p=3 if typ=='Urgencia' else PRIORITY_BY_ROLE.get(current_user()['role'],1)
        status='Revisión y confirme' if review_reason else 'Pendiente'
        cur=db().execute('''INSERT INTO requirements(requester_id,type,need_at,origin,destination,duration_min,travel_min,travel_distance_km,travel_source,description,dimensions,weight_kg,priority,status,created_at,controller_note)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',(current_user()['id'],typ,need.isoformat(timespec='minutes'),o,de,dur,travel,distance,travel_source,
            request.form.get('description',''),request.form.get('dimensions',''),weight,p,status,datetime.now().isoformat(timespec='seconds'),review_reason))
        audit(cur.lastrowid,'Creación','Requerimiento creado en revisión: '+review_reason if review_reason else 'Requerimiento creado')
        db().commit()
        return redirect(url_for('requirement_created',req_id=cur.lastrowid))
    return render_template('new.html',types=REQUEST_TYPES,locations=locations)

@app.route('/api/tiempo-viaje')
@login_required
def route_estimate_api():
    origin=request.args.get('origin','').strip(); destination=request.args.get('destination','').strip()
    if not origin or not destination:
        return {'ok':False,'error':'Seleccione origen y destino.'},400
    rows=db().execute('SELECT * FROM destinations WHERE active=1 AND name IN (?,?)',(origin,destination)).fetchall()
    by_name={row['name']:row for row in rows}
    if origin not in by_name or destination not in by_name:
        return {'ok':False,'error':'Una de las direcciones ya no está activa.'},400
    try:
        result=estimate_route(by_name[origin],by_name[destination])
        return {'ok':True,**result}
    except RuntimeError as exc:
        return {'ok':False,'error':str(exc)},503

@app.route('/requerimiento-creado/<int:req_id>')
@login_required
def requirement_created(req_id):
    req=db().execute('''SELECT r.*,COALESCE(u.name,'Usuario eliminado') requester FROM requirements r LEFT JOIN users u ON u.id=r.requester_id WHERE r.id=?''',(req_id,)).fetchone()
    if not req or (not controller_only() and req['requester_id']!=current_user()['id']):
        flash('No fue posible encontrar el requerimiento creado.','danger')
        return redirect(url_for('new_requirement'))
    return render_template('requirement_created.html',req=req)

@app.route('/requerimientos')
@login_required
def requirements_panel():
    if not controller_only(): return redirect(home_url())
    today=date.today(); week_start=today-timedelta(days=today.weekday())
    # Todo lo abierto se ve siempre; de lo cancelado o rechazado, solo lo de esta semana.
    rows=db().execute("""SELECT r.*,COALESCE(u.name,'Usuario eliminado') requester,ou.name operator_name,v.name vehicle_name FROM requirements r
        LEFT JOIN users u ON u.id=r.requester_id LEFT JOIN operators o ON o.id=r.operator_id LEFT JOIN users ou ON ou.id=o.user_id LEFT JOIN vehicles v ON v.id=r.vehicle_id
        WHERE r.status IN ('Pendiente','Revisión y confirme','Asignado','En ejecución')
        OR (r.status IN ('Cancelado','Rechazado') AND substr(COALESCE(r.assigned_start,r.need_at),1,10) BETWEEN ? AND ?)
        ORDER BY r.priority DESC,r.need_at""",(week_start.isoformat(),(week_start+timedelta(days=6)).isoformat())).fetchall()
    return render_template('requirements.html',rows=rows,
        operators=db().execute('SELECT o.*,u.name FROM operators o JOIN users u ON u.id=o.user_id ORDER BY u.name').fetchall(),
        vehicles=db().execute('SELECT * FROM vehicles ORDER BY type,name').fetchall())

@app.route('/requerimientos/<int:req_id>/guardar',methods=['POST'])
@admin_required
def save_requirement(req_id):
    req=db().execute('SELECT * FROM requirements WHERE id=?',(req_id,)).fetchone()
    if not req:
        flash('Requerimiento no encontrado.','danger'); return redirect(url_for('requirements_panel'))
    back=url_for('requirements_panel',_anchor=f'req-{req_id}')
    if req['status'] in ('Finalizado','Concluido'):
        flash('Este requerimiento ya fue finalizado.','danger'); return redirect(back)
    priority=max(1,min(3,request.form.get('priority',type=int) or req['priority'] or 1))
    operator_id=request.form.get('operator_id',type=int); vehicle_id=request.form.get('vehicle_id',type=int)
    duration_min=max(10,request.form.get('duration_min',type=int) or req['duration_min'] or 60)
    note=request.form.get('controller_note','').strip()
    status=request.form.get('status')
    if status not in ('Pendiente','Asignado','En ejecución','Cancelado','Rechazado'): status=req['status']
    if operator_id and vehicle_id and status=='Pendiente': status='Asignado'
    if status in ('Asignado','En ejecución') and not (operator_id and vehicle_id):
        flash('Para asignar o iniciar el requerimiento debe seleccionar operador y vehículo.','danger'); return redirect(back)
    try: start_dt=datetime.fromisoformat(request.form.get('assigned_start') or req['assigned_start'] or req['need_at'])
    except (TypeError,ValueError):
        flash('La fecha de inicio no es válida.','danger'); return redirect(back)
    start=start_dt.isoformat(timespec='minutes')
    end=(start_dt+timedelta(minutes=duration_min+(req['travel_min'] or 0))).isoformat(timespec='minutes')
    if status in ('Asignado','En ejecución'):
        clash=db().execute("""SELECT id,vehicle_id FROM requirements WHERE id<>? AND status IN ('Asignado','En ejecución')
            AND (vehicle_id=? OR operator_id=?) AND assigned_start<? AND assigned_end>? LIMIT 1""",(req_id,vehicle_id,operator_id,end,start)).fetchone()
        if clash:
            flash(f"El {'vehículo' if clash['vehicle_id']==vehicle_id else 'operador'} ya tiene otro requerimiento en ese horario (REQ-{clash['id']:04d}).",'danger')
            return redirect(back)
    started_at=req['started_at']
    if status=='En ejecución' and req['status']!='En ejecución': started_at=datetime.now().isoformat(timespec='seconds')
    db().execute("""UPDATE requirements SET priority=?,operator_id=?,vehicle_id=?,assigned_start=?,assigned_end=?,duration_min=?,
        controller_note=?,status=?,started_at=?,rejection_reason=? WHERE id=?""",(priority,operator_id,vehicle_id,start,end,duration_min,note,status,started_at,
        (note or 'Sin motivo informado') if status=='Rechazado' else '',req_id))
    audit(req_id,'Actualización integral',f'Estado: {status}; operador: {operator_id}; vehículo: {vehicle_id}')
    db().commit(); flash('Requerimiento guardado.','success')
    return redirect(back)

@app.route('/requerimientos/<int:req_id>/documento',methods=['POST'])
@admin_required
def upload_document(req_id):
    req=db().execute('SELECT * FROM requirements WHERE id=?',(req_id,)).fetchone()
    if not req:
        flash('Requerimiento no encontrado.','danger'); return redirect(url_for('requirements_panel'))
    file=request.files.get('document')
    if not file or not file.filename:
        flash('Seleccione un archivo para cargar.','danger'); return redirect(url_for('requirements_panel'))
    UPLOAD_DIR.mkdir(exist_ok=True)
    original_name=file.filename
    stored_name=f"req{req_id}_{datetime.now().strftime('%Y%m%d%H%M%S')}_{secure_filename(original_name)}"
    file.save(UPLOAD_DIR/stored_name)
    db().execute('UPDATE requirements SET document_path=?,document_name=? WHERE id=?',(stored_name,original_name,req_id))
    audit(req_id,'Documento adjunto',original_name)
    db().commit(); flash('Documento cargado correctamente.','success')
    return redirect(url_for('requirements_panel'))

@app.route('/documentos/<int:req_id>')
@login_required
def view_document(req_id):
    req=db().execute('SELECT * FROM requirements WHERE id=?',(req_id,)).fetchone()
    if not req or not req['document_path']:
        flash('Documento no encontrado.','danger'); return redirect(url_for('dashboard'))
    u=current_user()
    op=db().execute('SELECT id FROM operators WHERE user_id=?',(u['id'],)).fetchone()
    allowed=controller_only() or req['requester_id']==u['id'] or (op and req['operator_id']==op['id'])
    if not allowed:
        flash('No tiene autorización para ver este documento.','danger'); return redirect(url_for('dashboard'))
    return send_from_directory(UPLOAD_DIR,req['document_path'],download_name=req['document_name'])

@app.route('/requerimientos/devolver-pendiente',methods=['POST'])
@admin_required
def revert_to_pending():
    req_id=request.form.get('req_id',type=int)
    changed=db().execute("""UPDATE requirements SET status='Pendiente',operator_id=NULL,vehicle_id=NULL,
        assigned_start=NULL,assigned_end=NULL,started_at=NULL,finished_at=NULL,incident='' WHERE id=?""",(req_id,)).rowcount
    if changed: audit(req_id,'Devuelto a pendiente','Se quitó operador, vehículo y horario asignado'); flash('Requerimiento devuelto a Pendiente.','success')
    db().commit()
    return redirect(safe_next(url_for('requirements_panel')))

@app.route('/mis-solicitudes')
@login_required
def my_requests():
    if is_operator(): return redirect(home_url())
    rows=db().execute('''SELECT r.*,ou.name operator_name,v.name vehicle_name FROM requirements r LEFT JOIN operators o ON o.id=r.operator_id LEFT JOIN users ou ON ou.id=o.user_id LEFT JOIN vehicles v ON v.id=r.vehicle_id WHERE r.requester_id=? ORDER BY r.created_at DESC''',(current_user()['id'],)).fetchall(); return render_template('my_requests.html',rows=rows)

def advance_requirement(req_id,from_status,fields,action,detail,ok_msg):
    """Pasa un requerimiento al estado siguiente. Solo un administrador o el operador asignado puede hacerlo."""
    r=db().execute('SELECT r.*,o.user_id FROM requirements r LEFT JOIN operators o ON o.id=r.operator_id WHERE r.id=?',(req_id,)).fetchone()
    if r and r['operator_id'] and r['status']==from_status and (controller_only() or r['user_id']==current_user()['id']):
        db().execute(f"UPDATE requirements SET {','.join(f'{k}=?' for k in fields)} WHERE id=?",(*fields.values(),req_id))
        audit(req_id,action,detail); db().commit(); flash(ok_msg,'success')
    else: flash('No se pudo actualizar: revisa el estado del requerimiento y que esté asignado a ti.','danger')
    return redirect(safe_next(url_for('requirements_panel') if controller_only() else home_url()))

@app.route('/iniciar/<int:req_id>',methods=['POST'])
@login_required
def start_job(req_id):
    return advance_requirement(req_id,'Asignado',{'status':'En ejecución','started_at':datetime.now().isoformat(timespec='seconds')},
        'Inicio de actividad','','Requerimiento iniciado.')

@app.route('/concluir/<int:req_id>',methods=['POST'])
@login_required
def conclude(req_id):
    incident=request.form.get('incident','').strip()
    return advance_requirement(req_id,'En ejecución',{'status':'Finalizado','finished_at':datetime.now().isoformat(timespec='seconds'),'incident':incident},
        'Finalización',incident,'Requerimiento finalizado. Queda en el calendario y en el informe del día.')

@app.route('/evaluar/<int:req_id>',methods=['POST'])
@login_required
def rate(req_id):
    db().execute('UPDATE requirements SET rating=?,feedback=? WHERE id=? AND requester_id=?',
        (max(1,min(5,request.form.get('rating',type=int) or 5)),request.form.get('feedback',''),req_id,current_user()['id']))
    db().commit(); flash('Evaluación guardada.','success')
    return redirect(url_for('my_requests'))

# ============================================================
# Retiros OC (planilla de Google Sheets)
# ============================================================
OC_SHEET_ID='ID_DE_LA_PLANILLA_OC'
OC_MONTH_ABBR=['ENE','FEB','MAR','ABR','MAY','JUN','JUL','AGO','SEP','OCT','NOV','DIC']
def oc_sheet_tabs(today=None):
    """Pestañas de la hoja de Retiros OC a mostrar: mes actual y mes anterior (p. ej. ['NOV 26','OCT 26']),
    calculadas según la fecha de hoy. El primero es el que se ve por defecto en el selector."""
    today=today or date.today()
    prev=(today.replace(day=1)-timedelta(days=1))
    return [f'{OC_MONTH_ABBR[d.month-1]} {d.year%100:02d}' for d in (today,prev)]
def oc_sheet_csv_url(tab):
    return f'https://docs.google.com/spreadsheets/d/{OC_SHEET_ID}/gviz/tq?tqx=out:csv&sheet={urllib.parse.quote(tab)}'
# Columnas por posición (la hoja tiene encabezados "Estado" y "Pago" duplicados, así que no se puede leer por nombre):
# 0 Nº OC, 1 Nombre OC, 2 Centro de Gestión, 3 Proveedor, 4 RUT Proveedor, 5 Solicitante, 6 Fecha Creación,
# 7 Fecha Aprobación, 8 Moneda, 9 Monto, 10 Estado OC, 12 Observación, 13 Estado Retiro, 14 Pago,
# 17 Estafeta, 18 Equipo

ESTADO_RETIRO_ORDER=['En retiro','Sin retiro','Retiro Parcial','Retirado','Retiro Nulo']
ESTADO_RETIRO_COLORS={'En retiro':'#1976d2','Sin retiro':'#d93025','Retiro Parcial':'#ef8b17','Retirado':'#2e9d50','Retiro Nulo':'#8a8e92'}
def estado_retiro_rank(label): return ESTADO_RETIRO_ORDER.index(label) if label in ESTADO_RETIRO_ORDER else len(ESTADO_RETIRO_ORDER)
def estado_retiro_color(label): return ESTADO_RETIRO_COLORS.get(label,'#8a8e92')

def get_app_setting(key,default=None):
    row=db().execute('SELECT value FROM app_settings WHERE key=?',(key,)).fetchone()
    return row['value'] if row else default

def set_app_setting(key,value):
    db().execute('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',(key,value))

def parse_oc_monto(raw):
    cleaned=(raw or '').strip().replace('$','').replace(' ','').replace(',','')
    if not cleaned: return 0.0
    try: return float(cleaned)
    except ValueError: return 0.0

def parse_oc_date(raw):
    raw=(raw or '').strip()
    if not raw: return ''
    raw=raw.split(' ')[0]
    if '-' in raw and len(raw.split('-')[0])==4: return raw
    if '/' in raw:
        parts=raw.split('/')
        if len(parts)==3:
            d,m,y=parts
            return f'{y}-{m.zfill(2)}-{d.zfill(2)}'
    return raw

OC_RETIRO_CANONICAL=('Sin retiro','Retiro Parcial','En retiro','Retirado','Retiro Nulo')
def normalize_estado_retiro(raw):
    """La hoja a veces trae variantes de mayúsculas ('Sin Retiro'); se guarda la forma canónica para que los filtros la reconozcan."""
    v=' '.join((raw or '').split())
    return next((c for c in OC_RETIRO_CANONICAL if c.lower()==v.lower()),v)

def sync_oc_retiros(tab):
    """Trae una pestaña (mes) de la planilla y reemplaza la copia local de ese período. La planilla no guarda
    cuándo se retiró cada OC: los cambios a Retirado / Retiro Parcial se anotan en oc_retiro_log con la hora
    en que se detectan, y de ahí salen los retiros del informe diario."""
    try:
        with urllib.request.urlopen(oc_sheet_csv_url(tab),timeout=15) as resp: raw=resp.read().decode('utf-8-sig')
    except (OSError,UnicodeDecodeError):
        return False,f'No se pudo conectar con la planilla de Retiros OC ({tab}). Se muestran los últimos datos guardados.'
    rows=[]
    for cols in list(csv.reader(io.StringIO(raw)))[1:]:
        if len(cols)<15 or not cols[0].strip(): continue
        cell=lambda i: cols[i].strip() if len(cols)>i else ''
        rows.append((tab,cell(0),cell(1),cell(2),cell(3),cell(4),cell(5),parse_oc_date(cols[6]),parse_oc_date(cols[7]),cell(8),
            parse_oc_monto(cols[9]),cell(10),normalize_estado_retiro(cols[13]),cell(14),cell(12),cell(17),cell(18)))
    if not rows: return False,f'La planilla {tab} está vacía o todavía no existe.'
    # Si la pestaña del mes aún no existe, Google responde con otra hoja: se reconoce porque trae las OC de otro mes.
    numbers={r[1] for r in rows}
    other={r['oc_number'] for r in db().execute('SELECT DISTINCT oc_number FROM oc_retiros WHERE periodo<>?',(tab,))}
    if len(numbers&other)>len(numbers)/2: return False,f'La planilla {tab} todavía no existe.'
    now=datetime.now(); last=get_app_setting(f'oc_last_sync_{tab}')
    if last and now-datetime.fromisoformat(last)<=timedelta(days=4):  # con una copia más antigua no se sabe qué día fue cada cambio
        before={}
        for r in db().execute('SELECT oc_number,estado_retiro FROM oc_retiros WHERE periodo=?',(tab,)): before.setdefault(r['oc_number'],set()).add(r['estado_retiro'])
        for r in rows:
            if r[12] in ('Retirado','Retiro Parcial') and r[12] not in before.get(r[1],()):
                db().execute('INSERT INTO oc_retiro_log(oc_number,periodo,estado,detected_at) VALUES(?,?,?,?)',(r[1],tab,r[12],now.isoformat(timespec='seconds')))
    db().execute('DELETE FROM oc_retiros WHERE periodo=?',(tab,))
    db().executemany('''INSERT INTO oc_retiros(periodo,oc_number,oc_name,centro_gestion,proveedor,rut_proveedor,solicitante,
        fecha_creacion,fecha_aprobacion,moneda,monto,estado,estado_retiro,pago,observacion,estafeta,equipo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',rows)
    set_app_setting(f'oc_last_sync_{tab}',now.isoformat(timespec='seconds'))
    db().commit()
    return True,f'{len(rows)} órdenes de compra sincronizadas desde la planilla {tab}.'

def refresh_oc(tabs,max_age_min):
    """Sincroniza las pestañas cuya copia local tenga más de `max_age_min` minutos. Devuelve los mensajes de error."""
    errors=[]
    for tab in tabs:
        last=get_app_setting(f'oc_last_sync_{tab}')
        if last and datetime.now()-datetime.fromisoformat(last)<timedelta(minutes=max_age_min): continue
        ok,msg=sync_oc_retiros(tab)
        if not ok: errors.append(msg)
    return errors

@app.route('/retiros-oc')
@login_required
def oc_retiros_view():
    if is_operator(): return redirect(home_url())
    oc_tabs=oc_sheet_tabs()
    periodo=request.args.get('periodo') or oc_tabs[0]
    if periodo not in oc_tabs: periodo=oc_tabs[0]
    for msg in refresh_oc([periodo],0 if request.args.get('actualizar') else 5): flash(msg,'danger')

    search=request.args.get('buscar','').strip()
    estado_filter=request.args.get('estado','')
    conditions=['periodo=?']; params=[periodo]
    if search:
        like=f'%{search}%'
        conditions.append('(oc_number LIKE ? OR oc_name LIKE ? OR proveedor LIKE ? OR centro_gestion LIKE ?)')
        params+=[like,like,like,like]
    if estado_filter:
        conditions.append('estado_retiro=?'); params.append(estado_filter)
    where=' WHERE '+' AND '.join(conditions)
    rows=db().execute(f'SELECT * FROM oc_retiros{where} ORDER BY fecha_aprobacion DESC,oc_number DESC',params).fetchall()
    rows=sorted(rows,key=lambda r:r['fecha_aprobacion'] or '',reverse=True)
    rows=sorted(rows,key=lambda r:estado_retiro_rank(r['estado_retiro']))

    all_rows=db().execute('SELECT * FROM oc_retiros WHERE periodo=?',(periodo,)).fetchall()
    total_oc=len(all_rows)
    monto_total=sum(r['monto'] for r in all_rows)
    estado_counts={}
    for r in all_rows:
        e=r['estado_retiro'] or 'Sin retiro'
        estado_counts[e]=estado_counts.get(e,0)+1
    estado_breakdown=[{'label':k,'qty':v,'pct':round(v/total_oc*100,1) if total_oc else 0,'color':estado_retiro_color(k)}
        for k,v in sorted(estado_counts.items(),key=lambda x:estado_retiro_rank(x[0]))]
    cum=0.0; donut_segments=[]
    for item in estado_breakdown:
        frac=(item['qty']/total_oc*100) if total_oc else 0
        donut_segments.append(f"{item['color']} {cum:.2f}% {cum+frac:.2f}%"); cum+=frac
    donut_gradient=', '.join(donut_segments) if donut_segments else '#e3e5e7 0% 100%'

    centro_totals={}
    for r in all_rows:
        c=r['centro_gestion'] or 'Sin centro'
        centro_totals[c]=centro_totals.get(c,0)+r['monto']
    centro_breakdown=sorted(centro_totals.items(),key=lambda x:-x[1])[:8]
    max_centro=max((v for _,v in centro_breakdown),default=0)

    estado_options=sorted({r['estado_retiro'] for r in all_rows if r['estado_retiro']},key=estado_retiro_rank)
    last_sync=get_app_setting(f'oc_last_sync_{periodo}')

    selected_oc=request.args.get('oc','') or (rows[0]['oc_number'] if rows else '')
    selected=next((r for r in rows if r['oc_number']==selected_oc),None) or \
        db().execute('SELECT * FROM oc_retiros WHERE oc_number=? AND periodo=?',(selected_oc,periodo)).fetchone()
    selected_note=db().execute('SELECT * FROM oc_admin_notes WHERE oc_number=?',(selected_oc,)).fetchone() if selected else None
    last_solicitud=db().execute('SELECT * FROM oc_retiro_solicitudes WHERE oc_number=? ORDER BY created_at DESC LIMIT 1',(selected_oc,)).fetchone() if selected else None

    return render_template('oc_retiros.html',rows=rows,total_oc=total_oc,monto_total=monto_total,
        oc_periodos=oc_tabs,periodo=periodo,
        estado_breakdown=estado_breakdown,centro_breakdown=centro_breakdown,max_centro=max_centro,donut_gradient=donut_gradient,
        estado_options=estado_options,estado_filter=estado_filter,search=search,last_sync=last_sync,last_solicitud=last_solicitud,
        selected=selected,selected_note=selected_note,estado_retiro_color=estado_retiro_color)

@app.route('/retiros-oc/nota',methods=['POST'])
@admin_required
def save_oc_note():
    oc_number=request.form.get('oc_number','').strip()
    periodo=request.form.get('periodo','').strip()
    note=request.form.get('note','').strip()
    estafeta=request.form.get('estafeta','').strip()
    equipo=request.form.get('equipo','').strip()
    if oc_number:
        db().execute('''INSERT INTO oc_admin_notes(oc_number,note,estafeta,equipo,updated_by,updated_at) VALUES(?,?,?,?,?,?)
            ON CONFLICT(oc_number) DO UPDATE SET note=excluded.note,estafeta=excluded.estafeta,equipo=excluded.equipo,
            updated_by=excluded.updated_by,updated_at=excluded.updated_at''',
            (oc_number,note,estafeta,equipo,current_user()['name'],datetime.now().isoformat(timespec='seconds')))
        db().commit()
        flash('Cambios guardados correctamente.','success')
    return redirect(url_for('oc_retiros_view',oc=oc_number,periodo=periodo))

@app.route('/retiros-oc/solicitar-retiro',methods=['POST'])
@login_required
def solicitar_retiro():
    if is_operator(): return redirect(home_url())
    oc_number=request.form.get('oc_number','').strip(); periodo=request.form.get('periodo','').strip()
    if not db().execute('SELECT 1 FROM oc_retiros WHERE oc_number=?',(oc_number,)).fetchone():
        flash('No se encontró esa OC.','danger'); return redirect(url_for('oc_retiros_view'))
    u=current_user()
    db().execute('INSERT INTO oc_retiro_solicitudes(oc_number,requested_by,requested_by_email,created_at) VALUES(?,?,?,?)',
        (oc_number,u['name'],u['email'],datetime.now().isoformat(timespec='seconds')))
    db().commit(); flash('Retiro solicitado. Aparecerá en el informe diario del administrador.','success')
    return redirect(url_for('oc_retiros_view',oc=oc_number,periodo=periodo))

# ============================================================
# Configuración (solo administradores): destinos y proveedores, agenda
# ============================================================
@app.route('/configuracion')
@admin_required
def settings_view():
    count=lambda sql: db().execute(sql).fetchone()[0]
    cfg=report_config()
    cards=[('users_view','👥','Usuarios','Cuentas, contraseñas y permisos',f"{count('SELECT COUNT(*) FROM users')} usuarios"),
        ('operators_day','👷','Operadores','Turnos, vacaciones y datos',f"{count('SELECT COUNT(*) FROM operators')} operadores"),
        ('vehicles_view','🚚','Vehículos','Flota, mantenciones y uso',f"{count('SELECT COUNT(*) FROM vehicles')} vehículos"),
        ('destinations_view','📍','Destinos y proveedores','Direcciones, mapa, horarios y contactos',f"{count('SELECT COUNT(*) FROM destinations WHERE active=1')} activos"),
        ('agenda_view','🗓️','Agenda operadores','Lo que cada persona tiene asignado','Ver por persona'),
        ('report_view','📨','Informe diario','Correo automático con lo hecho en el día',f"Todos los días a las {cfg['hora']}" if cfg['activo'] else 'Desactivado')]
    return render_template('settings.html',cards=cards)

PLACE_CATEGORIES=['Proveedor','Faena','Base','Cliente','Otro']
PLACE_FIELDS=['name','category','address','city','sector','maps_url','legal_name','am_open','am_close','pm_open','pm_close','weekend','phone_branch','contact_phone','seller','notes']

def parse_coords(text):
    """"lat, lng" -> (lat,lng); None si no son coordenadas válidas."""
    try: lat,lng=(float(x) for x in (text or '').split(','))
    except ValueError: return None
    return (lat,lng) if abs(lat)<=90 and abs(lng)<=180 else None

def save_place():
    """Crea o actualiza un destino/proveedor con lo enviado en el formulario."""
    pid=request.form.get('destination_id',type=int)
    old=db().execute('SELECT * FROM destinations WHERE id=?',(pid,)).fetchone() if pid else None
    if pid and not old: flash('Ese registro ya no existe.','danger'); return
    data={f:(request.form.get(f) or '').strip() for f in PLACE_FIELDS}
    if data['category'] not in PLACE_CATEGORIES: data['category']='Otro'
    if not data['name']: flash('El nombre es obligatorio.','danger'); return
    if data['maps_url'] and not data['maps_url'].startswith(('http://','https://')): flash('El link de Google Maps debe empezar con https://','danger'); return
    key=_place_key(data['name'])
    same=next((r['name'] for r in db().execute('SELECT id,name FROM destinations') if r['id']!=pid and _place_key(r['name'])==key),None)
    if same: flash(f'Ya existe "{same}" en la lista.','danger'); return
    coords=parse_coords(request.form.get('coordinates'))
    moved=old and full_address(old)!=full_address(data)
    if coords and moved and old['lat'] is not None and max(abs(coords[0]-old['lat']),abs(coords[1]-old['lng']))<1e-6: coords=None  # cambió la dirección: las coordenadas antiguas ya no sirven
    if not coords and data['address']: coords=geocode_address(full_address(data))
    data.update(active=1 if request.form.get('active','1')=='1' else 0,lat=coords[0] if coords else None,lng=coords[1] if coords else None)
    if old: db().execute(f"UPDATE destinations SET {','.join(f'{k}=?' for k in data)} WHERE id=?",(*data.values(),pid))
    else: db().execute(f"INSERT INTO destinations({','.join(data)}) VALUES({','.join('?'*len(data))})",tuple(data.values()))
    db().commit()
    flash(f"{data['name']} guardado."+('' if coords else ' No se pudo ubicar en el mapa: si lo necesitas para calcular traslados, agrega las coordenadas.'),'success')

@app.route('/destinos',methods=['GET','POST'])
@admin_required
def destinations_view():
    """Destinos y proveedores: una sola lista y un solo formulario."""
    if request.method=='POST':
        save_place(); return redirect(url_for('destinations_view'))
    rows=[dict(r,hours=supplier_hours(r),maps=place_maps(r)) for r in db().execute('SELECT * FROM destinations ORDER BY name COLLATE NOCASE')]
    located=[{k:r[k] for k in ('id','name','category','address','lat','lng')} for r in rows if r['lat'] is not None and r['lng'] is not None]
    return render_template('destinations.html',rows=rows,located=located,categories=PLACE_CATEGORIES)

@app.route('/proveedores')
@admin_required
def suppliers_redirect(): return redirect(url_for('destinations_view'))

@app.route('/destinos/<int:destination_id>/eliminar',methods=['POST'])
@admin_required
def delete_destination(destination_id):
    destination=db().execute('SELECT * FROM destinations WHERE id=?',(destination_id,)).fetchone()
    if not destination:
        flash('Ese registro ya no existe.','danger')
    elif db().execute('SELECT 1 FROM requirements WHERE origin=? OR destination=? LIMIT 1',(destination['name'],destination['name'])).fetchone():
        db().execute('UPDATE destinations SET active=0 WHERE id=?',(destination_id,)); db().commit(); flash(f"{destination['name']} tiene requerimientos asociados: quedó inactivo en vez de borrarse.",'success')
    else:
        db().execute('DELETE FROM destinations WHERE id=?',(destination_id,)); db().commit(); flash(f"{destination['name']} eliminado.",'success')
    return redirect(url_for('destinations_view'))

@app.route('/api/geocodificar-inverso')
@admin_required
def reverse_geocode_api():
    try:
        lat=float(request.args.get('lat','')); lng=float(request.args.get('lng',''))
    except ValueError:
        return {'ok':False,'error':'Coordenadas inválidas.'},400
    label=reverse_geocode(lat,lng)
    if not label:
        return {'ok':False,'error':'No se pudo determinar una dirección para ese punto.'},503
    return {'ok':True,'address':label}

def _place_key(s):
    return ''.join(ch for ch in unicodedata.normalize('NFD',(s or '').upper()) if ch.isalnum() and unicodedata.category(ch)!='Mn')

def supplier_hours(s):
    """Horario legible: "08:30–18:00 continuado" o "09:00–13:30 / 15:00–18:15". Marca ⚠ si un cierre es antes que su apertura."""
    def v(x): x=(x or '').strip(); return '' if x in ('','----','-') else x
    ao,ac,po,pc=v(s['am_open']),v(s['am_close']),v(s['pm_open']),v(s['pm_close'])
    if not any((ao,ac,po,pc)): return ''
    if ao and pc and not ac and not po: text=f'{ao}–{pc} continuado'
    else: text=' / '.join(x for x in (f'{ao}–{ac}' if ao or ac else '',f'{po}–{pc}' if po or pc else '') if x)
    pairs=[(ao,ac or pc),(po,pc),(ac,po)]  # (ac,po): la tarde no puede abrir antes del cierre de la mañana
    if any(a and b and time_to_minutes(b)<time_to_minutes(a) for a,b in pairs if ':' in a and ':' in b): text+=' ⚠'
    return text

def find_supplier(name):
    """Busca el proveedor por nombre o razón social (sin tildes/espacios/puntos); si no, por coincidencia parcial."""
    key=_place_key(name)
    if len(key)<3: return None
    if '_places' not in g: g._places=db().execute('SELECT * FROM destinations WHERE active=1').fetchall()
    rows=g._places
    for s in rows:
        if key in (_place_key(s['name']),_place_key(s['legal_name'])): return s
    best=None
    for s in rows:
        if s['category']!='Proveedor': continue  # por parecido solo proveedores: "ANTOFAGASTA" o una faena calzarían con cualquier título
        for k in (_place_key(s['name']),_place_key(s['legal_name'])):
            if len(k)>=4 and (k in key or key in k):
                if not best or len(k)>best[0]: best=(len(k),s)
    return best[1] if best else None

def place_maps(p):
    """Link de Google Maps guardado o, si no tiene, una búsqueda por su dirección."""
    if (p['maps_url'] or '').startswith('http'): return p['maps_url']
    return 'https://www.google.com/maps/search/?api=1&query='+urllib.parse.quote(full_address(p)) if p['address'] else ''

def supplier_info(name):
    s=find_supplier(name)
    if not s: return None
    return {'id':s['id'],'name':s['name'],'address':s['address'],'maps_url':place_maps(s),'hours':supplier_hours(s),'weekend':s['weekend'],
        'phone':s['phone_branch'] or s['contact_phone'],'seller':s['seller'],'sector':s['sector']}

def task_supplier(title):
    """Proveedor de una actividad de retiro: el nombre que sigue a "RETIRO" en el título."""
    title=(title or '').strip()
    return supplier_info(title[7:]) if title.upper().startswith('RETIRO ') else None

def agenda_days(user_id,days_ahead=0):
    """Agenda de una persona por día: requerimientos asignados sin terminar, actividades de hoy en adelante
    y las actividades pendientes de los últimos 7 días."""
    today=date.today(); today_iso=today.isoformat(); limit=(today+timedelta(days=days_ahead)).isoformat()
    by_day={}
    for t in load_operator_tasks((today-timedelta(days=7)).isoformat(),limit,user_id=user_id):
        if t['task_date']>=today_iso or not t['done']: by_day.setdefault(t['task_date'],([],[]))[0].append(t)
    for r in db().execute("""SELECT r.*,COALESCE(u.name,'Usuario eliminado') requester,u.phone requester_phone,v.name vehicle_name,
            d.maps_url destination_maps_url,TRIM(d.address||', '||d.city,', ') destination_address FROM requirements r JOIN operators o ON o.id=r.operator_id
            LEFT JOIN users u ON u.id=r.requester_id LEFT JOIN vehicles v ON v.id=r.vehicle_id LEFT JOIN destinations d ON d.name=r.destination
            WHERE o.user_id=? AND r.status IN ('Asignado','En ejecución') ORDER BY r.assigned_start""",(user_id,)):
        day=(r['assigned_start'] or r['need_at'])[:10]
        if day<=limit: by_day.setdefault(day,([],[]))[1].append(r)
    out=[]
    for iso in sorted(by_day):
        d=date.fromisoformat(iso); tasks,reqs=by_day[iso]
        out.append({'date':iso,'label':f'{WEEKDAYS_LONG_ES[d.weekday()]} {d.day} de {MONTHS_ES[d.month-1]}','is_today':iso==today_iso,
            'is_overdue':iso<today_iso,'tasks':tasks,'rows':reqs})
    return out

@app.route('/mis-actividades')
@login_required
def my_tasks_view():
    return render_template('agenda.html',days=agenda_days(current_user()['id']),people=None,selected=None)

@app.route('/agenda')
@admin_required
def agenda_view():
    people=task_assignees(); selected=next((p for p in people if p['id']==request.args.get('user_id',type=int)),None)
    return render_template('agenda.html',days=agenda_days(selected['id'],30) if selected else [],people=people,selected=selected)

# ============================================================
# Informe diario por correo
# ============================================================
REPORT_DEFAULTS={'hora':'19:00','destinatarios':PROTECTED_ADMIN_EMAIL,'activo':'1'}
EMAIL_RE=re.compile(r'[^@\s,;<>"]+@[^@\s,;<>"]+\.[A-Za-z]{2,}')

def report_config():
    cfg={k:get_app_setting(f'informe_{k}',v) for k,v in REPORT_DEFAULTS.items()}
    cfg['activo']=cfg['activo']=='1'; cfg['lista']=[x for x in cfg['destinatarios'].split(',') if x]
    return cfg

def build_daily_report():
    """Datos del informe de hoy. Parte desde el último informe automático enviado antes de hoy, para que lo que se
    cerró después de esa hora (o con el PC apagado) salga en el siguiente y no se pierda."""
    now=datetime.now(); today=now.date().isoformat()
    last=db().execute("SELECT MAX(sent_at) FROM report_log WHERE kind='automatico' AND ok=1 AND sent_at<? AND sent_at>=?",
        (today,(now.date()-timedelta(days=7)).isoformat())).fetchone()[0]
    since=last or today+'T00:00:00'; until=now.isoformat(timespec='seconds')
    def when(iso): return (iso or '')[11:16] if (iso or '')[:10]==today else f'{iso[8:10]}-{iso[5:7]} {iso[11:16]}'
    people={}
    done=[dict(r,hora=when(r['done_at'])) for r in db().execute("""SELECT t.*,u.name person,v.name vehicle FROM operator_tasks t JOIN users u ON u.id=t.user_id
        LEFT JOIN vehicles v ON v.id=t.vehicle_id WHERE t.status='Hecha' AND t.done_at>? AND t.done_at<=? ORDER BY u.name,t.done_at""",(since,until))]
    for t in done: people.setdefault(t['person'],[]).append(t)
    reqs=[dict(r,hora=when(r['finished_at'])) for r in db().execute("""SELECT r.*,ou.name person,v.name vehicle,q.name requester FROM requirements r
        LEFT JOIN operators o ON o.id=r.operator_id LEFT JOIN users ou ON ou.id=o.user_id LEFT JOIN vehicles v ON v.id=r.vehicle_id
        LEFT JOIN users q ON q.id=r.requester_id WHERE r.status IN ('Finalizado','Concluido') AND r.finished_at>? AND r.finished_at<=? ORDER BY r.finished_at""",(since,until))]
    # Retiros: los de la planilla (quién y en qué, según estafeta/equipo) y los hechos como actividad o requerimiento.
    ocs=[dict(r,hora=when(r['detected_at'])) for r in db().execute("""SELECT l.oc_number,l.estado,l.detected_at,r.oc_name,r.proveedor,
        COALESCE(NULLIF(n.estafeta,''),r.estafeta) person,COALESCE(NULLIF(n.equipo,''),r.equipo) vehicle FROM oc_retiro_log l
        LEFT JOIN oc_retiros r ON r.id=(SELECT MAX(id) FROM oc_retiros WHERE oc_number=l.oc_number AND periodo=l.periodo)
        LEFT JOIN oc_admin_notes n ON n.oc_number=l.oc_number WHERE l.detected_at>? AND l.detected_at<=? ORDER BY l.detected_at,r.proveedor""",(since,until))]
    pickups=[{'origen':'Actividad','title':t['title'],'note':t['note'],'person':t['person'],'vehicle':t['vehicle'],'hora':t['hora']} for t in done if t['title'].upper().startswith('RETIRO')]
    pickups+=[{'origen':'Requerimiento','title':r['type'],'note':f"{r['origin']} → {r['destination']}",'person':r['person'],'vehicle':r['vehicle'],'hora':r['hora']} for r in reqs if 'retiro' in r['type'].lower()]
    month=oc_sheet_tabs()[0]
    return {'fecha':f'{WEEKDAYS_LONG_ES[now.weekday()]} {now.day} de {MONTHS_ES[now.month-1]} de {now.year}','generado':now.strftime('%H:%M'),
        'desde':f'{since[8:10]}-{since[5:7]} {since[11:16]}' if last else '','people':people,'done':done,'reqs':reqs,'ocs':ocs,'pickups':pickups,
        'todos_done':[dict(r,hora=when(r['done_at'])) for r in db().execute("""SELECT d.*,u.name task_person FROM todos d LEFT JOIN operator_tasks t ON t.id=d.task_id
            LEFT JOIN users u ON u.id=t.user_id WHERE d.done_at>? AND d.done_at<=? ORDER BY d.done_at""",(since,until))],'todos_open':load_todos(),
        'solicitudes':[dict(r,hora=when(r['created_at'])) for r in db().execute("""SELECT s.*,(SELECT proveedor FROM oc_retiros WHERE oc_number=s.oc_number LIMIT 1) proveedor
            FROM oc_retiro_solicitudes s WHERE s.created_at>? AND s.created_at<=? ORDER BY s.created_at""",(since,until))],
        'pend_tasks':db().execute("""SELECT t.title,t.note,t.task_date,u.name person FROM operator_tasks t JOIN users u ON u.id=t.user_id
            WHERE t.status!='Hecha' AND t.task_date BETWEEN ? AND ? ORDER BY t.task_date,u.name,t.sort_order""",((now.date()-timedelta(days=7)).isoformat(),today)).fetchall(),
        'pend_reqs':db().execute("""SELECT r.id,r.type,r.origin,r.destination,r.need_at,r.status,ou.name person FROM requirements r LEFT JOIN operators o ON o.id=r.operator_id
            LEFT JOIN users ou ON ou.id=o.user_id WHERE r.status IN ('Pendiente','Revisión y confirme','Asignado','En ejecución') ORDER BY r.need_at""").fetchall(),
        'pend_ocs':db().execute("""SELECT oc_number,proveedor,oc_name,estado_retiro FROM oc_retiros WHERE periodo=? AND estado_retiro IN ('Sin retiro','En retiro','Retiro Parcial','')
            ORDER BY proveedor""",(month,)).fetchall(),'mes_oc':month,'oc_sync':when(get_app_setting(f'oc_last_sync_{month}') or '') if get_app_setting(f'oc_last_sync_{month}') else 'nunca'}

def send_daily_report(kind):
    """Envía el informe de hoy y deja registro en report_log. Devuelve (ok, mensaje)."""
    refresh_oc(oc_sheet_tabs(),2)
    rep=build_daily_report(); to=report_config()['lista']
    lines=[f"Informe diario de logística · {rep['fecha']}",'',f"Actividades hechas: {len(rep['done'])}"]
    lines+=[f"- {t['hora']} {t['person']}: {t['title']}"+(f" ({t['vehicle']})" if t['vehicle'] else '') for t in rep['done']]
    lines+=['',f"Requerimientos finalizados: {len(rep['reqs'])}"]+[f"- {r['hora']} {r['person'] or 'Sin operador'}: {r['type']} ({r['origin']} → {r['destination']})" for r in rep['reqs']]
    lines+=['',f"OC retiradas: {len(rep['ocs'])}"]+[f"- {o['oc_number']} {o['proveedor'] or ''}: {o['person'] or 'sin estafeta'} / {o['vehicle'] or 'sin equipo'}" for o in rep['ocs']]
    lines+=['',f"Pendientes: {len(rep['pend_tasks'])} actividades, {len(rep['pend_reqs'])} requerimientos, {len(rep['pend_ocs'])} OC por retirar"]
    lines+=['',f"Pendientes anotados completados: {len(rep['todos_done'])}"]+[f"- {t['hora']} {t['text']}"+(f" (pidió {t['asked_by']})" if t['asked_by'] else '') for t in rep['todos_done']]
    lines+=['',f"Pendientes anotados abiertos: {len(rep['todos_open'])}"]+[f"- {t['text']}"+(f" (pidió {t['asked_by']})" if t['asked_by'] else '')+f" · {t['due_label']}" for t in rep['todos_open']]
    msg=EmailMessage(); msg['Subject']=f"Informe diario de logística · {rep['fecha']}"; msg['To']=', '.join(to)
    msg.set_content('\n'.join(lines)); msg.add_alternative(render_template('report_email.html',r=rep),subtype='html')
    env=lambda k: os.environ.get(k,'').strip()
    error=''
    try:
        if not (env('SMTP_HOST') and env('SMTP_USER') and env('SMTP_PASSWORD')): raise RuntimeError('falta configurar el correo (SMTP) en el archivo .env')
        if not to: raise RuntimeError('no hay destinatarios')
        msg['From']=env('SMTP_FROM') or env('SMTP_USER'); port=int(env('SMTP_PORT') or 587); tls=ssl.create_default_context()
        with (smtplib.SMTP_SSL(env('SMTP_HOST'),port,timeout=25,context=tls) if port==465 else smtplib.SMTP(env('SMTP_HOST'),port,timeout=25)) as server:
            if port!=465: server.starttls(context=tls)
            server.login(env('SMTP_USER'),env('SMTP_PASSWORD')); refused=server.send_message(msg)
        if refused: error='no se aceptaron: '+', '.join(refused)
    except smtplib.SMTPAuthenticationError: error='el servidor de correo rechazó el usuario o la clave (SMTP_USER / SMTP_PASSWORD en el archivo .env)'
    except (OSError,smtplib.SMTPException,RuntimeError,ValueError) as exc: error=str(exc) or type(exc).__name__
    db().execute('INSERT INTO report_log(sent_at,kind,recipients,ok,error) VALUES(?,?,?,?,?)',
        (datetime.now().isoformat(timespec='seconds'),kind,', '.join(to),0 if error else 1,error[:300]))
    db().commit()
    return (False,f'No se pudo enviar el informe: {error}') if error else (True,f"Informe enviado a {', '.join(to)}.")

def run_scheduled_report():
    """Lo llama informe_diario.py cada 15 minutos desde el Programador de tareas de Windows: revisa la planilla de OC
    cada hora y envía el informe una vez al día desde la hora configurada (si falla, reintenta en las vueltas siguientes, hasta 3 veces)."""
    now=datetime.now()
    if 7<=now.hour<21: refresh_oc(oc_sheet_tabs(),55)
    cfg=report_config()
    if not cfg['activo'] or now.strftime('%H:%M')<cfg['hora']: return None
    sent=db().execute("SELECT COALESCE(SUM(ok),0) good,COUNT(*) tries FROM report_log WHERE kind='automatico' AND sent_at>=?",(now.date().isoformat(),)).fetchone()
    if sent['good'] or sent['tries']>=3: return None
    return send_daily_report('automatico')

@app.route('/configuracion/informe',methods=['GET','POST'])
@admin_required
def report_view():
    if request.method=='POST':
        hora=(request.form.get('hora') or '').strip()[:5]; minutes=time_to_minutes(hora)
        emails=[x for x in re.split(r'[\s,;]+',request.form.get('destinatarios','')) if x]
        bad=[e for e in emails if not EMAIL_RE.fullmatch(e)]
        if minutes is None or not 0<=minutes<24*60: flash('La hora no es válida.','danger')
        elif not emails or bad: flash('Revisa los correos: '+(', '.join(bad) or 'falta al menos uno')+'.','danger')
        else:
            set_app_setting('informe_hora',minutes_to_hhmm(minutes)); set_app_setting('informe_destinatarios',','.join(dict.fromkeys(emails)))
            set_app_setting('informe_activo','1' if request.form.get('activo') else '0')
            db().commit(); flash('Configuración del informe guardada.','success')
        return redirect(url_for('report_view'))
    return render_template('report.html',cfg=report_config(),log=db().execute('SELECT * FROM report_log ORDER BY id DESC LIMIT 6').fetchall())

@app.route('/configuracion/informe/vista')
@admin_required
def report_preview():
    refresh_oc(oc_sheet_tabs(),10)
    return render_template('report_email.html',r=build_daily_report())

@app.route('/configuracion/informe/enviar',methods=['POST'])
@admin_required
def report_send_now():
    ok,msg=send_daily_report('manual'); flash(msg,'success' if ok else 'danger')
    return redirect(url_for('report_view'))

ensure_schema()

if __name__=='__main__':
    app.run(host='127.0.0.1',port=int(os.environ.get('PORT','5001')))
