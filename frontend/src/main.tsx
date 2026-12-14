import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { StreetNotesPage } from './notes/StreetNotesPage.js';
import './index.css';

const params = new URLSearchParams(window.location.search);
const isDioramaShowcase =
  params.get('diorama') === '1' || window.location.pathname === '/diorama';
const isNotesPage = window.location.pathname === '/notes';

const BoutiqueDioramaView = lazy(() =>
  import('./diorama/BoutiqueDioramaView.js').then((m) => ({
    default: m.BoutiqueDioramaView,
  })),
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isNotesPage ? (
      <StreetNotesPage />
    ) : isDioramaShowcase ? (
      <Suspense
        fallback={
          <div className="flex h-screen w-screen items-center justify-center bg-[#d6cfc4] text-sm text-slate-700">
            正在构建 120m 玉林微缩沙盘…
          </div>
        }
      >
        <BoutiqueDioramaView />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
