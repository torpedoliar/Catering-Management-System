import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { initCapacitor } from './capacitor-init'

// Auto-recover once when a lazy-loaded chunk from a previous deploy is gone.
window.addEventListener('vite:preloadError', (event) => {
    try {
        const last = Number(sessionStorage.getItem('chunkReloadAt') || 0);
        if (Date.now() - last < 30_000) return;
        sessionStorage.setItem('chunkReloadAt', String(Date.now()));
    } catch {
        return;
    }
    event.preventDefault();
    window.location.reload();
});

// Initialize Capacitor native features (back button, status bar, splash screen)
// This is a no-op when running in a regular browser
initCapacitor();

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
)
