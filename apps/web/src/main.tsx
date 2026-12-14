import { render } from 'preact';
import { App } from './App.js';
import './styles/tokens.css';
import './styles/app.css';

render(<App />, document.getElementById('app')!);

// The service worker only exists in production builds (scripts/sw-plugin.ts).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js');
  });
}
