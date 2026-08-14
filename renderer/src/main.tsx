/**
 * React 入口(暗色主题)
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import '@xterm/xterm/css/xterm.css';
import './style.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
