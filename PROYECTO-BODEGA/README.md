# DESIGN · Control de Bodega

App web instalable (PWA) para registrar entradas y salidas de bodega. Etapa 1 (núcleo).

## Probar en este computador

```
npm install
npm run dev -- --host --port 5190
```

- En el PC: http://localhost:5190
- En el celular (misma WiFi): http://IP-DEL-PC:5190

Sin configurar nada funciona en **modo demo** (datos de ejemplo guardados en el navegador).
Usuario inicial: Javier Segovia, PIN 1111 (administrador). Desde Panel → Usuarios se crean administradores y usuarios normales.

## Conectar la base de datos real (Supabase)

1. Crea un proyecto en https://supabase.com (plan gratis sirve para empezar).
2. SQL Editor → pega `supabase/schema.sql` → Run. Luego `supabase/catalogo_epp.sql` → Run. Sigue los pasos que quedan al final de schema.sql.
3. Copia `.env.example` como `.env.local` y pega la URL y la "anon key" (Project Settings → API).
4. `npm run build` y publica la carpeta `dist` (Vercel, Netlify o Cloudflare Pages).

## Qué incluye

- Bodeguero: nombre + PIN, botones ENTRADA / SALIDA, escanear código o elegir por foto, cantidad +/−, foto opcional, aviso si sale más de lo que hay, cierre de sesión automático a los 5 minutos.
- Administrador: resumen con alertas de mínimo, gráfico de 14 días, stock y productos (crear, editar, ajustar stock), historial con fotos y filtros, descarga CSV para Excel, personas y PIN.
- Seguridad (Supabase): PIN cifrado, 5 intentos fallidos bloquean 5 minutos, el stock solo cambia por movimientos registrados, fotos privadas.

Nota: el escáner con cámara necesita HTTPS (o localhost). Desde el celular por IP local se puede sacar foto, pero el escáner en vivo funciona cuando la app esté publicada con HTTPS.

## Avisos automáticos (resumen diario y stock bajo)

En Panel → Avisos se configuran los números de WhatsApp, los correos, la hora del resumen y las alertas.
Mientras no esté el bot, cada mensaje se puede enviar con un toque (abre WhatsApp o el correo con el texto listo).

Para que se envíen solos (requiere Supabase):
1. Correo: crea una cuenta en https://resend.com, verifica el dominio de la empresa y copia la API key.
2. WhatsApp: en Meta for Developers crea una app con WhatsApp Cloud API, registra el número que enviará,
   y crea la plantilla `aviso_bodega` (categoría Utilidad, idioma español, cuerpo: `{{1}}`).
3. `supabase functions deploy avisos --no-verify-jwt` y en Edge Functions → Secrets agrega:
   RESEND_API_KEY, MAIL_FROM, WA_TOKEN, WA_PHONE_ID, CRON_SECRET.
4. Corre en el SQL Editor el bloque `cron.schedule(...)` que está comentado en `supabase/schema.sql` (sección AVISOS).
El bot revisa cada 5 minutos: avisa apenas un producto queda bajo el mínimo y manda el resumen a la hora configurada (hora de Chile).
