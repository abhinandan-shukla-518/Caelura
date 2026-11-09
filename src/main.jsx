import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import LaserOverlay from './LaserOverlay.jsx'

const isOverlay = window.location.hash === '#/overlay';

if (isOverlay) {
  createRoot(document.getElementById('root')).render(
    <LaserOverlay />
  )
} else {
  createRoot(document.getElementById('root')).render(
    <App />
  )
}
