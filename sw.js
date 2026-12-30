'use strict';
// Only public, build-time resources are eligible. Never cache credentials, API calls or photos.
const resources={"./": 7321, "study.css": 51500, "app.js": 86161, "effects.js": 7630, "ocr.js": 7421, "exam-pdf.js": 3921, "pwa.js": 4356, "lexicon.json": 1093393, "reference.json": 1968667, "exam-catalog.json": 2819762, "pronunciations.json": 968041, "pronunciation-engine.js": 3533544, "software-licenses.txt": 49387, "manifest.webmanifest": 340, "app-180.png": 8403, "app-192.png": 9379, "app-512.png": 42491, "ocr-client.js": 62961, "ocr-worker.js": 111307, "ocr-core.js": 3896484, "eng.traineddata.gz": 2952873, "exam-reader.mjs": 435381, "exam-reader-worker.mjs": 1232303};
const scope=self.registration.scope;
const prefix='yejian:'+scope+':';
const version=prefix+'1abf3fd477d832be';
const urls=new Map(Object.keys(resources).map(name=>[new URL(name,scope).pathname,name]));

async function download(cache,name){
 const url=new URL(name,scope);
 const response=await fetch(url,{cache:'no-store',redirect:'error'});
 if(!response.ok)throw Error(name);
 const type=response.headers.get('content-type')||'';
 if(name==='./'){
  if(!(await response.clone().text()).includes('id="seed"'))throw Error('首页异常');
 }else if(type.includes('text/html')||(/\.m?js$/.test(name)&&!type.includes('javascript'))){
  throw Error('资源格式异常 '+name);
 }
 const bytes=await response.arrayBuffer();
 if(name!=='./'&&bytes.byteLength!==resources[name])throw Error('下载不完整 '+name);
 // Keep only public asset metadata, including the right MIME type for module workers.
 await cache.put(url,new Response(bytes,{headers:{'Content-Type':type}}));
}

async function preload(){
 const cache=await caches.open(version);
 const queue=Object.keys(resources);
 let completed=0;
 async function next(){
  while(queue.length){
   const name=queue.shift();
   try{await download(cache,name)}catch{await download(cache,name)}
   completed++;
   for(const page of await self.clients.matchAll({includeUncontrolled:true,type:'window'})){
    if(page.url.startsWith(scope))page.postMessage({type:'preload',completed,total:urls.size});
   }
  }
 }
 const tasks=await Promise.allSettled([next(),next(),next()]);
 if(tasks.some(t=>t.status==='rejected')){
  await caches.delete(version);
  throw tasks.find(t=>t.status==='rejected').reason;
 }
}
self.addEventListener('install',event=>event.waitUntil(preload()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 await self.clients.claim();
 for(const key of await caches.keys()){
  if(key.startsWith(prefix)&&key!==version)await caches.delete(key);
 }
})()));
self.addEventListener('message',event=>{
 if(event.data==='repair'&&event.ports[0]){
  event.waitUntil((async()=>{
   const cache=await caches.open(version);
   try{
    for(const name of urls.values()){
     if(!await cache.match(new URL(name,scope)))await download(cache,name);
    }
   }finally{event.ports[0].postMessage('checked')}
  })());
  return;
 }
 if(event.data!=='verify'||!event.ports[0])return;
 event.waitUntil((async()=>{
  const cache=await caches.open(version);
  const keys=new Set((await cache.keys()).map(request=>request.url));
  event.ports[0].postMessage([...urls.values()].every(name=>keys.has(new URL(name,scope).href)));
 })());
});
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==location.origin)return;
 const name=url.href.split('?')[0]===scope+'index.html'?'./':urls.get(url.pathname);
 if(!name)return;
 event.respondWith((async()=>{
  const cache=await caches.open(version);
  const saved=await cache.match(new URL(name,scope));
  if(saved)return saved;
  await download(cache,name);
  return cache.match(new URL(name,scope));
 })());
});
