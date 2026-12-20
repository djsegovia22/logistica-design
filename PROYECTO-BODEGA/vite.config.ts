import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Datos de conexión a Supabase: van en .env.local (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY)
// o en conexion.json ({ "url": "...", "anonKey": "..." }). Sin ninguno, la app abre en modo demo.
const conexion = existsSync('conexion.json') ? JSON.parse(readFileSync('conexion.json', 'utf8')) : null;

export default defineConfig({
  plugins: [react()],
  base: './',
  // Servidor de "vite preview" usado para publicar con el túnel (tools/publicar.ps1)
  preview: { host: '127.0.0.1', port: 5191, strictPort: true, allowedHosts: ['.trycloudflare.com'] },
  define: conexion
    ? {
        'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(conexion.url),
        'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(conexion.anonKey),
      }
    : {},
});
