import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installCapacitorBridge } from './platform/capacitorBridge';
import App from './App';
import './styles/global.scss';

installCapacitorBridge();

const container = document.getElementById('root');
if (!container) {
  throw new Error('Renderer bootstrap failed: #root element is missing from index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
);
