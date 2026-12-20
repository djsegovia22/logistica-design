import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/michroma/400.css';
import './styles.css';
import App from './App';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// Instalable como app (PWA). Solo en producción para no molestar mientras se desarrolla.
if ('serviceWorker' in navigator && import.meta.env.PROD && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
