import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/montserrat/400.css'
import '@fontsource/montserrat/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import './standalone-ui.css'
import './top-menu/top-menu.css'
import './components/JsonPane.css'
import './components/VerifyMark.css'
import './chat-agent/chat-agent.css'
import './styles.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
