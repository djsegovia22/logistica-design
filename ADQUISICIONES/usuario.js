// Crea o actualiza una cuenta en usuarios.json con la contraseña cifrada (scrypt).
// Uso: node usuario.js correo@dsg.cl "Contraseña" "Nombre Apellido" ROL
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [correo, clave, nombre, rolArg] = process.argv.slice(2);   // roles: NORMAL, SUPERVISOR, GERENCIA, ADMINISTRADOR
if (!correo || !clave) { console.log('Uso: node usuario.js correo "Contraseña" "Nombre" ROL'); process.exit(1); }
const f = path.join(__dirname, 'usuarios.json');
const lista = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [];
const sal = crypto.randomBytes(16).toString('hex'), hash = crypto.scryptSync(clave, sal, 64).toString('hex');
const i = lista.findIndex(u => u.correo.toLowerCase() === correo.toLowerCase());
const rol = rolArg || (i >= 0 ? lista[i].rol : 'NORMAL');   // sin rol, conserva el que tenía
const u = { nombre: nombre || (i >= 0 ? lista[i].nombre : correo), correo: correo.toLowerCase(), rol: rol.toUpperCase(), sal, hash };
if (i >= 0) lista[i] = { ...lista[i], ...u }; else lista.push(u);   // conserva centros y estado
fs.writeFileSync(f, JSON.stringify(lista, null, 2) + '\n');
console.log(`${i >= 0 ? 'Actualizada' : 'Creada'} la cuenta ${u.correo} (${u.rol}). Ya puede entrar, sin reiniciar el servidor.`);
