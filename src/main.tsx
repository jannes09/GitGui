import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { isElectron } from './api';
import { refuseDroppedFiles } from './dropGuard';
import './styles.css';

if (isElectron) document.documentElement.classList.add('electron');
refuseDroppedFiles(window);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
