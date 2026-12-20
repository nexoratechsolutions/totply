import { createRoot } from 'react-dom/client';
import '../styles/ui.css';
import './options.css';
import { OptionsApp } from './OptionsApp.jsx';
import { fontStyles } from '../ui/auth.jsx';
document.getElementById('root').style.cssText = fontStyles;

createRoot(document.getElementById('root')).render(<OptionsApp />);
