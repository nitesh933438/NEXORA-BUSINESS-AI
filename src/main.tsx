import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initializeDocumentTheme } from './lib/theme.ts';
import { initPWALifecycle } from './lib/pwa.ts';

initializeDocumentTheme();
initPWALifecycle();

createRoot(document.getElementById('root')!).render(<App />);
