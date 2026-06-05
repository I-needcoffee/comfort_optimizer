import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { OptimizerSidePanel } from './OptimizerSidePanel.tsx';
import './index.css';

const chartsRoot = document.getElementById('comfort-charts-root');
if (chartsRoot) {
  createRoot(chartsRoot).render(
    <StrictMode>
      <OptimizerSidePanel />
    </StrictMode>,
  );
}
