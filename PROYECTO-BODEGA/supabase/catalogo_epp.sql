-- Catálogo de EPP desde la planilla "Control de Stock EPP RRHH" (stock = columna QUEDAN).
-- Correr una sola vez en Supabase > SQL Editor, después de schema.sql.
with nuevos(name, unit, category, family, size, stock, min_stock) as (values
  ('Barbiquejo para casco', 'un', 'Cabeza', 'Barbiquejo para casco', null, 49, 10),
  ('Visor policarbonato claro 8x16', 'un', 'Cabeza', 'Visor policarbonato claro 8x16', null, 10, 2),
  ('Porta visor para casco', 'un', 'Cabeza', 'Porta visor para casco', null, 10, 2),
  ('Respirador medio rostro Elipse P3 GVS M/L (con filtro)', 'un', 'Respiratoria', 'Respirador medio rostro Elipse P3 GVS M/L (con filtro)', null, 15, 3),
  ('Guante nitrilo desechable XL', 'par', 'Manos', 'Guante nitrilo desechable XL', null, 500, 1),
  ('Máscara para soldar termoplástica Dreier', 'un', 'Ojos y cara', 'Máscara para soldar termoplástica Dreier', null, 2, 1),
  ('Overol piloto popelina azul talla S', 'un', 'Cuerpo', 'Overol piloto popelina azul', 'S', 10, 2),
  ('Overol piloto popelina azul talla M', 'un', 'Cuerpo', 'Overol piloto popelina azul', 'M', 10, 2),
  ('Overol piloto popelina azul talla L', 'un', 'Cuerpo', 'Overol piloto popelina azul', 'L', 9, 2),
  ('Overol piloto popelina azul talla XL', 'un', 'Cuerpo', 'Overol piloto popelina azul', 'XL', 10, 2),
  ('Overol piloto popelina azul talla XXL', 'un', 'Cuerpo', 'Overol piloto popelina azul', 'XXL', 10, 2),
  ('Chaleco geólogo naranjo talla S', 'un', 'Cuerpo', 'Chaleco geólogo naranjo', 'S', 10, 2),
  ('Chaleco geólogo naranjo talla M', 'un', 'Cuerpo', 'Chaleco geólogo naranjo', 'M', 10, 2),
  ('Chaleco geólogo naranjo talla L', 'un', 'Cuerpo', 'Chaleco geólogo naranjo', 'L', 9, 2),
  ('Chaleco geólogo naranjo talla XL', 'un', 'Cuerpo', 'Chaleco geólogo naranjo', 'XL', 10, 2),
  ('Chaleco geólogo naranjo talla XXL', 'un', 'Cuerpo', 'Chaleco geólogo naranjo', 'XXL', 10, 2),
  ('Casco de seguridad Color azul con arnés', 'un', 'Cabeza', 'Casco de seguridad Color azul con arnés', null, 50, 10),
  ('Tapón auditivo desechable 3M 1100', 'par', 'Auditiva', 'Tapón auditivo desechable 3M 1100', null, 199, 1),
  ('Guante anticorte Max-Cut N900 talla 10', 'par', 'Manos', 'Guante anticorte Max-Cut N900', '10', 2, 1),
  ('Buzo desechable blanco talla XL', 'un', 'Cuerpo', 'Buzo desechable blanco', 'XL', 200, 40),
  ('Chaqueta de cuero soldador talla XL', 'un', 'Cuerpo', 'Chaqueta de cuero soldador', 'XL', 2, 1),
  ('Pantalón de cuero soldador talla XL', 'un', 'Cuerpo', 'Pantalón de cuero soldador', 'XL', 2, 1),
  ('Coleto (pechera) de cuero soldador 60x90', 'un', 'Cuerpo', 'Coleto (pechera) de cuero soldador 60x90', null, 2, 1),
  ('Botín de seguridad Titan punta acero n°39', 'un', 'Pies', 'Botín de seguridad Titan punta acero', '39', 10, 2),
  ('Botín de seguridad Titan punta acero n°40', 'un', 'Pies', 'Botín de seguridad Titan punta acero', '40', 10, 2),
  ('Botín de seguridad Titan punta acero n°41', 'un', 'Pies', 'Botín de seguridad Titan punta acero', '41', 9, 2),
  ('Botín de seguridad Titan punta acero n°42', 'un', 'Pies', 'Botín de seguridad Titan punta acero', '42', 10, 2),
  ('Botín de seguridad Titan punta acero n°43', 'un', 'Pies', 'Botín de seguridad Titan punta acero', '43', 10, 2),
  ('Botín de seguridad Titan punta acero n°44', 'un', 'Pies', 'Botín de seguridad Titan punta acero', '44', 10, 2),
  ('Legionario (cubrenuca) naranjo', 'un', 'Cabeza', 'Legionario (cubrenuca) naranjo', null, 50, 10),
  ('Lente de seguridad claro Iron-X', 'un', 'Ojos y cara', 'Lente de seguridad claro Iron-X', null, 49, 10),
  ('Lente de seguridad oscuro Iron-X', 'un', 'Ojos y cara', 'Lente de seguridad oscuro Iron-X', null, 49, 10),
  ('Guante cabritilla talla 9', 'par', 'Manos', 'Guante cabritilla', '9', 100, 20),
  ('Guante soldador rojo 35 cm talla 10', 'par', 'Manos', 'Guante soldador rojo 35 cm', '10', 1, 1)
), ins as (
  insert into public.productos (name, unit, category, family, size, stock, min_stock)
  select n.name, n.unit, n.category, n.family, n.size, n.stock, n.min_stock from nuevos n
  where not exists (select 1 from public.productos p where p.name = n.name)
  returning id, stock
)
insert into public.movimientos (type, product_id, qty, stock_after, note)
select 'adjust', id, stock, stock, 'Carga inicial desde planilla Control de Stock EPP' from ins;
