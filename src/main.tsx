import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const App=lazy(()=>new URLSearchParams(window.location.search).get('workspace')==='ai'?import('./AssistantApp'):import('./App'));
createRoot(document.getElementById('root')!).render(<StrictMode><Suspense fallback={<p role="status">正在打开 LookWechat…</p>}><App /></Suspense></StrictMode>);
