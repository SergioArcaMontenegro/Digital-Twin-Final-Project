import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Admin from './Admin.jsx';

document.body.classList.add('glass');

createRoot(document.getElementById('root')).render(<StrictMode><Admin /></StrictMode>);
