// carioca service worker — v6 (flight-proof)
// History: v4 answered failed JS requests with index.html → white screen.
// v5 fixed that but (a) only ever pre-cached '/', so the app's JavaScript was
// not saved until a SECOND online visit, (b) had no timeout on navigations, so
// plane/hotel wifi with no internet behind it hung on a white screen, and
// (c) answered failed API calls with a fake 200 — the app believed offline
// writes had been saved. Laws now:
//  1. INSTALL SAVES THE WHOLE SHELL: index.html + every /assets file it names.
//  2. NAVIGATIONS: network-first with a 3.5s deadline, then the saved shell.
//  3. Hashed assets: cache-first; a miss NEVER falls back to HTML.
//  4. API calls are never cached here and fail HONESTLY (503 + marker header) —
//     the app's own outbox/read-cache decides what to do offline.
//  5. Old caches are only deleted AFTER the new shell is safely stored.
const CACHE='carioca-v6'
const KEEP=[CACHE,'carioca-tts-v1'] // saved voice audio survives app updates

const assetUrls=html=>{
  const out=new Set()
  const re=/(?:src|href)=["'](\/assets\/[^"']+)["']/g
  let m;while((m=re.exec(html)))out.add(m[1])
  return[...out]
}
const saveShell=async(res)=>{
  // Store index.html and make sure every asset it references is stored too.
  const cache=await caches.open(CACHE)
  const html=await res.clone().text()
  // Assets FIRST: a shell is only saved once everything it needs is on the phone,
  // so a half-finished download can never replace a working offline copy.
  await Promise.all(assetUrls(html).map(async u=>{
    if(await cache.match(u))return
    const r=await fetch(u,{cache:'reload'})
    if(!r.ok||(r.headers.get('content-type')||'').includes('text/html'))throw new Error('asset '+u)
    await cache.put(u,r)
  }))
  await cache.put('/',res.clone())
}

self.addEventListener('install',e=>{
  e.waitUntil((async()=>{
    try{
      const res=await fetch('/',{cache:'reload'})
      if(res.ok)await saveShell(res)
    }catch(_){}
    await self.skipWaiting()
  })())
})

self.addEventListener('activate',e=>{
  e.waitUntil((async()=>{
    const cache=await caches.open(CACHE)
    // Only clear old versions once this one actually holds a shell.
    if(await cache.match('/')){
      const keys=await caches.keys()
      await Promise.all(keys.filter(k=>!KEEP.includes(k)).map(k=>caches.delete(k)))
    }
    await self.clients.claim()
  })())
})

// The page tells us what it actually loaded — belt and braces for first install.
self.addEventListener('message',e=>{
  const d=e.data||{}
  if(d.type==='cache-urls'&&Array.isArray(d.urls)){
    e.waitUntil((async()=>{
      const cache=await caches.open(CACHE)
      await Promise.all(d.urls.map(async u=>{
        try{
          if(await cache.match(u))return
          const r=await fetch(u)
          if(r.ok)await cache.put(u,r)
        }catch(_){}
      }))
    })())
  }
})

const offlineJson=()=>new Response(JSON.stringify({error:'offline'}),
  {status:503,headers:{'Content-Type':'application/json','X-Carioca-Offline':'1'}})

self.addEventListener('fetch',e=>{
  const req=e.request
  if(req.method!=='GET')return // POSTs (all app API calls) go straight to the network
  const url=new URL(req.url)

  // API/Supabase GETs: network only, honest failure
  if(url.hostname.includes('supabase.co')||url.pathname.startsWith('/.netlify')){
    e.respondWith(fetch(req).catch(()=>offlineJson()))
    return
  }
  // Reachability ping from the app: straight to the network, never cached
  if(url.searchParams.has('ping')){e.respondWith(fetch(req,{cache:'no-store'}));return}
  // Anything cross-origin: leave it to the browser
  if(url.origin!==self.location.origin)return

  // NAVIGATIONS: network-first with a deadline; the saved shell is the net
  if(req.mode==='navigate'){
    e.respondWith((async()=>{
      const cached=await caches.match('/')
      const net=fetch(req).then(async res=>{
        if(res.ok&&(res.headers.get('content-type')||'').includes('text/html')){
          try{await saveShell(res.clone())}catch(_){}
        }
        return res
      })
      if(!cached)return net.catch(()=>new Response('<h3 style="font-family:sans-serif;padding:40px">Offline — open the app once with a connection first.</h3>',{headers:{'Content-Type':'text/html'}}))
      const timer=new Promise(r=>setTimeout(()=>r(null),3500))
      const first=await Promise.race([net.catch(()=>null),timer])
      if(first&&first.ok)return first
      e.waitUntil(net.catch(()=>{})) // let a slow answer still refresh the saved shell
      return cached
    })())
    return
  }

  // ASSETS: cache-first (hashed = immutable), network fill, NO html fallback
  e.respondWith((async()=>{
    const cached=await caches.match(req)
    if(cached)return cached
    const res=await fetch(req)
    const ct=res.headers.get('content-type')||''
    // Never store the SPA's HTML fallback under a script/style URL.
    if(res.ok&&!(url.pathname.startsWith('/assets/')&&ct.includes('text/html'))&&url.pathname!=='/sw.js'){
      const cl=res.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(req,cl)).catch(()=>{}))
    }
    return res
  })())
})
