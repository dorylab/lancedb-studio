import { createRoot } from 'react-dom/client';
import { DoryProvider } from '@getdory/app-ui';
import '@getdory/app-ui/styles.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
    <DoryProvider>
        <App />
    </DoryProvider>,
);
