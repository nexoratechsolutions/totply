import { createRoot } from 'react-dom/client';
import '../styles/ui.css';
import './popup.css';
import { PopupApp } from './Popup.jsx';
import { fontStyles } from '../ui/auth.jsx';
document.getElementById('root').style.cssText = fontStyles;

const review = new URLSearchParams(location.search).get('review');
createRoot(document.getElementById('root')).render(<PopupApp initialReview={/^[a-zA-Z0-9-]{1,64}$/.test(review ?? '') ? review : null} />);
