import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CubeAnalysisApp } from './screens/CubeAnalysisApp';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CubeAnalysisApp />
  </StrictMode>,
);
