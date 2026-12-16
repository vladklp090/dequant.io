import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import './index.css'
import App from './App.tsx'
import { CatalogProvider } from './context/CatalogContext'
import { ThemeProvider } from './context/ThemeContext'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <ThemeProvider>
        <CatalogProvider>
          <App />
        </CatalogProvider>
      </ThemeProvider>
    </HashRouter>
  </StrictMode>,
)
