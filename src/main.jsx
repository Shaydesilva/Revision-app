import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
)

// Service worker = the offline shell. After it's ready we hand it the exact
// files this page loaded, so even the very first online visit leaves a
// complete copy of the app on the phone.
if('serviceWorker' in navigator){
  const handOver=()=>{
    try{
      const urls=['/',...performance.getEntriesByType('resource')
        .map(r=>r.name).filter(n=>n.startsWith(location.origin+'/assets/'))
        .map(n=>n.slice(location.origin.length))]
      navigator.serviceWorker.ready.then(reg=>{reg.active&&reg.active.postMessage({type:'cache-urls',urls:[...new Set(urls)]})}).catch(()=>{})
    }catch(_){}
  }
  window.addEventListener('load',()=>{
    navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'})
      .then(reg=>{handOver();try{reg.update()}catch(_){}})
      .catch(err=>console.log('SW failed',err))
  })
}
