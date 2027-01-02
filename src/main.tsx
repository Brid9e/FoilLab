import { createRoot } from 'react-dom/client'
import { App } from './App'
import { installAssetFallbacks } from './lib/assets/packs'
import './style.css'
import './stage.css'
import './library.css'

installAssetFallbacks()
createRoot(document.getElementById('root')!).render(<App />)
