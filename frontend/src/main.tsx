import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { StreetNotesPage } from './notes/StreetNotesPage.js';
import './index.css';

const isNotesPage = window.location.pathname === '/notes';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isNotesPage ? <StreetNotesPage /> : <App />}
  </StrictMode>,
);
