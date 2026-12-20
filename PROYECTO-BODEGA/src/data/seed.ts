import type { Product, Role } from './types';

// Datos de ejemplo para el MODO DEMO.
export const demoWorkers: { name: string; role: Role; active: boolean; phone: string; pin: string }[] = [
  { name: 'Javier Segovia', role: 'admin', active: true, phone: '912345678', pin: '1111' },
];

export const demoEmployees = [
  { name: 'Catalina Valdivia', rut: null, cargo: 'Adquisiciones', active: true },
];

// Catálogo de EPP cargado desde la planilla "Control de Stock EPP RRHH" (stock = columna QUEDAN).
type P = Omit<Product, 'id' | 'photo_url' | 'active'>;
export const demoProducts: P[] = [
  {"name": "Barbiquejo para casco", "code": null, "unit": "un", "category": "Cabeza", "family": "Barbiquejo para casco", "size": null, "stock": 49, "min_stock": 10},
  {"name": "Visor policarbonato claro 8x16", "code": null, "unit": "un", "category": "Cabeza", "family": "Visor policarbonato claro 8x16", "size": null, "stock": 10, "min_stock": 2},
  {"name": "Porta visor para casco", "code": null, "unit": "un", "category": "Cabeza", "family": "Porta visor para casco", "size": null, "stock": 10, "min_stock": 2},
  {"name": "Respirador medio rostro Elipse P3 GVS M/L (con filtro)", "code": null, "unit": "un", "category": "Respiratoria", "family": "Respirador medio rostro Elipse P3 GVS M/L (con filtro)", "size": null, "stock": 15, "min_stock": 3},
  {"name": "Guante nitrilo desechable XL", "code": null, "unit": "par", "category": "Manos", "family": "Guante nitrilo desechable XL", "size": null, "stock": 500, "min_stock": 1},
  {"name": "Máscara para soldar termoplástica Dreier", "code": null, "unit": "un", "category": "Ojos y cara", "family": "Máscara para soldar termoplástica Dreier", "size": null, "stock": 2, "min_stock": 1},
  {"name": "Overol piloto popelina azul talla S", "code": null, "unit": "un", "category": "Cuerpo", "family": "Overol piloto popelina azul", "size": "S", "stock": 10, "min_stock": 2},
  {"name": "Overol piloto popelina azul talla M", "code": null, "unit": "un", "category": "Cuerpo", "family": "Overol piloto popelina azul", "size": "M", "stock": 10, "min_stock": 2},
  {"name": "Overol piloto popelina azul talla L", "code": null, "unit": "un", "category": "Cuerpo", "family": "Overol piloto popelina azul", "size": "L", "stock": 9, "min_stock": 2},
  {"name": "Overol piloto popelina azul talla XL", "code": null, "unit": "un", "category": "Cuerpo", "family": "Overol piloto popelina azul", "size": "XL", "stock": 10, "min_stock": 2},
  {"name": "Overol piloto popelina azul talla XXL", "code": null, "unit": "un", "category": "Cuerpo", "family": "Overol piloto popelina azul", "size": "XXL", "stock": 10, "min_stock": 2},
  {"name": "Chaleco geólogo naranjo talla S", "code": null, "unit": "un", "category": "Cuerpo", "family": "Chaleco geólogo naranjo", "size": "S", "stock": 10, "min_stock": 2},
  {"name": "Chaleco geólogo naranjo talla M", "code": null, "unit": "un", "category": "Cuerpo", "family": "Chaleco geólogo naranjo", "size": "M", "stock": 10, "min_stock": 2},
  {"name": "Chaleco geólogo naranjo talla L", "code": null, "unit": "un", "category": "Cuerpo", "family": "Chaleco geólogo naranjo", "size": "L", "stock": 9, "min_stock": 2},
  {"name": "Chaleco geólogo naranjo talla XL", "code": null, "unit": "un", "category": "Cuerpo", "family": "Chaleco geólogo naranjo", "size": "XL", "stock": 10, "min_stock": 2},
  {"name": "Chaleco geólogo naranjo talla XXL", "code": null, "unit": "un", "category": "Cuerpo", "family": "Chaleco geólogo naranjo", "size": "XXL", "stock": 10, "min_stock": 2},
  {"name": "Casco de seguridad Color azul con arnés", "code": null, "unit": "un", "category": "Cabeza", "family": "Casco de seguridad Color azul con arnés", "size": null, "stock": 50, "min_stock": 10},
  {"name": "Tapón auditivo desechable 3M 1100", "code": null, "unit": "par", "category": "Auditiva", "family": "Tapón auditivo desechable 3M 1100", "size": null, "stock": 199, "min_stock": 1},
  {"name": "Guante anticorte Max-Cut N900 talla 10", "code": null, "unit": "par", "category": "Manos", "family": "Guante anticorte Max-Cut N900", "size": "10", "stock": 2, "min_stock": 1},
  {"name": "Buzo desechable blanco talla XL", "code": null, "unit": "un", "category": "Cuerpo", "family": "Buzo desechable blanco", "size": "XL", "stock": 200, "min_stock": 40},
  {"name": "Chaqueta de cuero soldador talla XL", "code": null, "unit": "un", "category": "Cuerpo", "family": "Chaqueta de cuero soldador", "size": "XL", "stock": 2, "min_stock": 1},
  {"name": "Pantalón de cuero soldador talla XL", "code": null, "unit": "un", "category": "Cuerpo", "family": "Pantalón de cuero soldador", "size": "XL", "stock": 2, "min_stock": 1},
  {"name": "Coleto (pechera) de cuero soldador 60x90", "code": null, "unit": "un", "category": "Cuerpo", "family": "Coleto (pechera) de cuero soldador 60x90", "size": null, "stock": 2, "min_stock": 1},
  {"name": "Botín de seguridad Titan punta acero n°39", "code": null, "unit": "un", "category": "Pies", "family": "Botín de seguridad Titan punta acero", "size": "39", "stock": 10, "min_stock": 2},
  {"name": "Botín de seguridad Titan punta acero n°40", "code": null, "unit": "un", "category": "Pies", "family": "Botín de seguridad Titan punta acero", "size": "40", "stock": 10, "min_stock": 2},
  {"name": "Botín de seguridad Titan punta acero n°41", "code": null, "unit": "un", "category": "Pies", "family": "Botín de seguridad Titan punta acero", "size": "41", "stock": 9, "min_stock": 2},
  {"name": "Botín de seguridad Titan punta acero n°42", "code": null, "unit": "un", "category": "Pies", "family": "Botín de seguridad Titan punta acero", "size": "42", "stock": 10, "min_stock": 2},
  {"name": "Botín de seguridad Titan punta acero n°43", "code": null, "unit": "un", "category": "Pies", "family": "Botín de seguridad Titan punta acero", "size": "43", "stock": 10, "min_stock": 2},
  {"name": "Botín de seguridad Titan punta acero n°44", "code": null, "unit": "un", "category": "Pies", "family": "Botín de seguridad Titan punta acero", "size": "44", "stock": 10, "min_stock": 2},
  {"name": "Legionario (cubrenuca) naranjo", "code": null, "unit": "un", "category": "Cabeza", "family": "Legionario (cubrenuca) naranjo", "size": null, "stock": 50, "min_stock": 10},
  {"name": "Lente de seguridad claro Iron-X", "code": null, "unit": "un", "category": "Ojos y cara", "family": "Lente de seguridad claro Iron-X", "size": null, "stock": 49, "min_stock": 10},
  {"name": "Lente de seguridad oscuro Iron-X", "code": null, "unit": "un", "category": "Ojos y cara", "family": "Lente de seguridad oscuro Iron-X", "size": null, "stock": 49, "min_stock": 10},
  {"name": "Guante cabritilla talla 9", "code": null, "unit": "par", "category": "Manos", "family": "Guante cabritilla", "size": "9", "stock": 100, "min_stock": 20},
  {"name": "Guante soldador rojo 35 cm talla 10", "code": null, "unit": "par", "category": "Manos", "family": "Guante soldador rojo 35 cm", "size": "10", "stock": 1, "min_stock": 1},
];
