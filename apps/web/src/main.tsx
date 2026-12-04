import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { en } from './i18n/en.ts';
import { initialLanguage, LanguageProvider, loadMessages } from './i18n/index.tsx';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

// Load the rider's language first, so the app does not appear in English for a moment.
const language = initialLanguage();
const initial = await loadMessages(language).then(
  (t) => ({ language, t }),
  () => ({ language: 'en' as const, t: en }),
);
document.documentElement.lang = initial.language;

createRoot(root).render(
  <StrictMode>
    <LanguageProvider initial={initial}>
      <App />
    </LanguageProvider>
  </StrictMode>,
);
