const VERSION='20261212-3';
const CACHE_PREFIX='cassie-account-';
const CACHE_NAME=CACHE_PREFIX+'v5-'+VERSION;
const SCOPE=self.registration.scope;
const INDEX=new URL('./index.html?v='+VERSION,SCOPE).href;
const ASSETS=[
  'styles.css','js/model.js','js/storage.js','js/app.js','manifest.webmanifest',
  'icons/icon.svg','icons/icon-192.png','icons/icon-512.png','icons/sky.svg','icons/journal.svg',
].map(path=>new URL(path+'?v='+VERSION,SCOPE).href);

async function matchesRelease(response){
  return response?.ok&&(await response.clone().text()).includes(`<meta name="app-version" content="${VERSION}">`);
}

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    // A cached HTTP response must not be copied from the previous release.
    const cache=await caches.open(CACHE_NAME);
    await cache.addAll([INDEX,...ASSETS].map(url=>new Request(url,{cache:'reload'})));
    if(!await matchesRelease(await cache.match(INDEX)))throw new Error('账本入口与离线版本不一致');
    await self.skipWaiting();
  })());
});

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const names=await caches.keys();
    await Promise.all(names.filter(name=>name.startsWith(CACHE_PREFIX+'v')&&name!==CACHE_NAME).map(name=>caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message',event=>{
  if(event.data==='ledger-version')event.source?.postMessage({type:'ledger-version',version:VERSION});
});

async function navigate(request){
  const cache=await caches.open(CACHE_NAME),offline=await cache.match(INDEX);
  const controller=new AbortController();
  const timer=offline?setTimeout(()=>controller.abort(),3000):null;
  try{
    const response=await fetch(request,{cache:'no-store',signal:controller.signal});
    // A new release must finish installing before its HTML can replace the offline entry.
    if(!await matchesRelease(response))return offline||response;
    await cache.put(INDEX,response.clone()).catch(()=>{});
    return response;
  }catch(error){
    if(offline)return offline;
    throw error;
  }finally{clearTimeout(timer);}
}

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||!request.url.startsWith(SCOPE))return;
  const url=new URL(request.url);
  if(request.mode==='navigate'&&(url.pathname===new URL(SCOPE).pathname||url.pathname===new URL(INDEX).pathname)){
    event.respondWith(navigate(request));
  }else if(ASSETS.includes(request.url)){
    event.respondWith(caches.open(CACHE_NAME).then(cache=>cache.match(request)).then(hit=>hit||fetch(request,{cache:'reload'})));
  }
});
