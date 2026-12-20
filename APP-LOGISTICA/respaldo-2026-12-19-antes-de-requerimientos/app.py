"""DESIGN · Logística Básica: operadores, vehículos, usuarios, actividades y calendario.
Versión reducida de la app de logística. Usa su propia base de datos y no envía correos."""
from __future__ import annotations
import os, sqlite3, calendar, secrets
from datetime import datetime, timedelta, date
from functools import wraps
from pathlib import Path
from flask import Flask, flash, g, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

BASE_DIR=Path(__file__).resolve().parent
DB_PATH=Path(os.environ.get('DB_PATH', str(BASE_DIR/'design.db')))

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
app.config['MAX_CONTENT_LENGTH']=2*1024*1024

USER_ROLES=['Administrador','Gerencia/Dirección','Jefatura de área','Supervisor/Coordinador','Usuario general','Operador']
STATUS_CLASS={'Con actividades':'status-assigned','Hecha':'status-done','Disponible':'status-available','Descanso':'status-resting','Vacaciones':'status-vacation','Licencia':'status-leave','Exámenes':'status-exam','En uso':'status-assigned','Mantención':'status-running','Fuera de servicio':'status-resting'}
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

def login_required(fn):
    @wraps(fn)
    def w(*a,**k):
        if current_user(): return fn(*a,**k)
        session.clear(); return redirect(url_for('login'))
    return w

def admin_required(fn):
    """Páginas de administración; los demás usuarios van a sus actividades."""
    @wraps(fn)
    @login_required
    def w(*a,**k): return fn(*a,**k) if controller_only() else redirect(url_for('my_tasks_view'))
    return w

@app.context_processor
def globals_(): return {'current_user':current_user(),'USER_ROLES':USER_ROLES,'STATUS_CLASS':STATUS_CLASS}

@app.route('/')
@login_required
def index(): return redirect(url_for('dashboard'))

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
            return redirect(url_for('dashboard'))
        flash('Correo o contraseña incorrectos.','danger')
    elif current_user(): return redirect(url_for('dashboard'))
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
            fixed_time=fixed is not None,done=r['status']=='Hecha'))
    return out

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
    for t in load_operator_tasks(day_iso,day_iso):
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
    for t in tasks: same_title.setdefault(norm(t['title']),[]).append(t)
    for t in tasks:
        p=people.setdefault(t['user_id'],{'name':t['operator_name'],'user_id':t['user_id'],'rows':[],'minutes':0})
        mates=[m['operator_name'].split()[0] for m in same_title[norm(t['title'])] if m['user_id']!=t['user_id']]
        p['rows'].append(dict(t,mates=mates)); p['minutes']+=t['end_min']-t['start_min']
    vehicle_names={v['id']:v['name'] for v in db().execute('SELECT id,name FROM vehicles')}
    groups=sorted(people.values(),key=lambda p:p['name'].lower()); summaries=[]
    for p in groups:
        p['rows'].sort(key=lambda x:x['start_min'])
        p['vehicle']=vehicle_names.get(task_day_vehicle(p['user_id'],day_iso),'')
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
    return render_template('operator_tasks.html',operators=people,selected=selected,day_iso=day_iso,staff=personnel_status(day,people),
        day_label=f'{WEEKDAYS_LONG_ES[day.weekday()]} {day.day} de {MONTHS_ES[day.month-1]}',
        prev_day=(day-timedelta(days=1)).isoformat(),next_day=(day+timedelta(days=1)).isoformat(),today_iso=date.today().isoformat(),
        vehicles=vehicles,day_vehicle_id=day_vehicle_id,tasks=tasks,summary=summary,
        total_label=format_duration(sum(t['end_min']-t['start_min'] for t in tasks)))

@app.route('/actividades/agregar',methods=['POST'])
@admin_required
def add_operator_task():
    user_id=request.form.get('user_id',type=int); day_iso=parse_day(request.form.get('fecha')).isoformat()
    title=(request.form.get('title') or '').strip()
    back=url_for('operator_tasks_view',user_id=user_id,fecha=day_iso)
    if not title or not any(a['id']==user_id for a in task_assignees()):
        flash('Elige una persona y escribe el nombre de la actividad.','danger'); return redirect(back)
    start_time=(request.form.get('start_time') or '').strip()
    if time_to_minutes(start_time) is None: start_time=''
    duration=max(5,min(request.form.get('duration_min',type=int) or 30,12*60))
    vehicle_id=request.form.get('vehicle_id',type=int) or task_day_vehicle(user_id,day_iso)
    next_order=db().execute('SELECT COALESCE(MAX(sort_order),0)+1 FROM operator_tasks WHERE user_id=? AND task_date=?',(user_id,day_iso)).fetchone()[0]
    db().execute("""INSERT INTO operator_tasks(user_id,task_date,vehicle_id,title,note,duration_min,start_time,sort_order,status,created_by,created_at)
        VALUES(?,?,?,?,?,?,?,?,'Pendiente',?,?)""",(user_id,day_iso,vehicle_id,title[:160],(request.form.get('note') or '').strip()[:160],
        duration,start_time,next_order,current_user()['id'],datetime.now().isoformat(timespec='seconds')))
    db().commit(); flash(f'Actividad "{title}" guardada.','success')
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
    if not t: return redirect(url_for('dashboard'))
    done=t['status']!='Hecha'
    db().execute('UPDATE operator_tasks SET status=?,done_at=? WHERE id=?',('Hecha' if done else 'Pendiente',
        datetime.now().isoformat(timespec='seconds') if done else None,task_id))
    db().commit()
    return redirect(safe_next(url_for('my_tasks_view')))

@app.route('/actividades/<int:task_id>/editar',methods=['POST'])
@login_required
def edit_operator_task(task_id):
    t=_task_or_404(task_id)
    if not t or not controller_only(): return redirect(url_for('dashboard'))
    back=url_for('operator_tasks_view',user_id=t['user_id'],fecha=t['task_date'])
    action=request.form.get('action')
    if action=='eliminar':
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

@app.route('/mis-actividades')
@login_required
def my_tasks_view():
    """Actividades propias: las de hoy y las pendientes de los últimos 7 días."""
    today=date.today(); today_iso=today.isoformat(); by_day={}
    for t in load_operator_tasks((today-timedelta(days=7)).isoformat(),today_iso,user_id=current_user()['id']):
        if t['task_date']==today_iso or not t['done']: by_day.setdefault(t['task_date'],[]).append(t)
    days=[]
    for iso in sorted(by_day):
        d=date.fromisoformat(iso)
        days.append({'label':f'{WEEKDAYS_LONG_ES[d.weekday()]} {d.day} de {MONTHS_ES[d.month-1]}','is_today':iso==today_iso,
            'is_overdue':iso<today_iso,'tasks':by_day[iso]})
    return render_template('my_tasks.html',days=days)

# ============================================================
# Dashboard y calendario
# ============================================================
@app.route('/dashboard')
@admin_required
def dashboard():
    today=date.today(); today_iso=today.isoformat()
    staff=personnel_status(today,task_assignees())
    on_shift=sorted((p for p in staff['disponibles']+staff['ocupados'] if p['is_operator'] and not p['reason']),key=lambda p:p['name'].lower())
    tasks=load_operator_tasks(today_iso,today_iso)
    groups,summary=build_day_list(today_iso,tasks)
    vehicles=vehicle_rows([today])
    return render_template('dashboard.html',today_iso=today_iso,
        today_label=f'{WEEKDAYS_LONG_ES[today.weekday()]} {today.day} de {MONTHS_ES[today.month-1]}',
        on_shift=on_shift,operators_total=db().execute('SELECT COUNT(*) FROM operators').fetchone()[0],
        vehicles_total=len(vehicles),vehicles_available=sum(v['current_status']=='Disponible' for v in vehicles),
        vehicles_in_use=[v for v in vehicles if v['current_status']=='En uso'],
        tasks_total=len(tasks),tasks_done=sum(t['done'] for t in tasks),list_groups=groups,list_summary=summary,list_day=today_iso)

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
    for t in load_operator_tasks(dates[0].isoformat(),dates[-1].isoformat(),user_id=user_filter,vehicle_id=vehicle_filter):
        tasks_by_day.setdefault(t['task_date'],[]).append(t)

    hour_marks=[]; cal_days=[]; month_days=[]; lead=trail=0; groups=[]; summary=''
    if view in ('dia','semana'):
        blocks_by_day={}
        for d in dates:
            blocks_by_day[d.isoformat()]=[dict(t,icon='✅' if t['done'] else '📝',**(TASK_DONE_STYLE if t['done'] else TASK_STYLE))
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
                'colors':[(TASK_DONE_STYLE if t['done'] else TASK_STYLE)['fg'] for t in ts[:4]]})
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
    for t in load_operator_tasks(lo,hi): tasks.setdefault((t['user_id'],t['task_date']),[]).append(t)

    def block(status,label,start='',end='',link=''):
        return {'start':start,'end':end,'label':label,'status':status,'status_class':STATUS_CLASS.get(status,''),'link':link}
    def day_blocks_for(o,d):
        iso=d.isoformat(); blocks=[]
        exc=exceptions.get((o['id'],iso))
        if exc: blocks.append(block(exc['type'],exc['shift_name'] or exc['type']))
        for t in sorted(tasks.get((o['user_id'],iso),[]),key=lambda t:t['start_min']):
            blocks.append(block('Hecha' if t['done'] else 'Con actividades',t['title'],t['start_label'],t['end_label'],
                url_for('operator_tasks_view',user_id=o['user_id'],fecha=iso)))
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
    for t in load_operator_tasks(lo,hi):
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

ensure_schema()

if __name__=='__main__':
    app.run(host='127.0.0.1',port=int(os.environ.get('PORT','5001')))
