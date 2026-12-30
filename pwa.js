'use strict';
window.YejianOffline=(()=>{
 let state='loading',label='正在准备离线学习',busy=false;
 const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
 function update(next,text){
  state=next;label=text;
  for(const target of document.querySelectorAll('[data-pwa-state]')){
   target.dataset.pwaState=state;
   target.textContent=label;
  }
 }
 function mount(parent){
  const control=document.createElement('button');
  control.type='button';control.className='offline-status';control.dataset.pwaState=state;
  control.setAttribute('aria-haspopup','dialog');
  control.textContent=label;control.onclick=guide;
  parent.append(control);
  if(parent.classList.contains('welcome-center')&&!standalone&&/iPhone|iPad/.test(navigator.userAgent)){
   const tip=document.createElement('p');
   tip.className='welcome-status install-hint';
   tip.textContent='在 Safari 点分享，添加到主屏幕。首次从图标打开时，请联网等到离线就绪。';
   parent.append(tip);
  }
 }
 function guide(){
  const dialog=document.createElement('dialog');
  dialog.className='offline-guide';dialog.setAttribute('aria-labelledby','offline-title');
  dialog.innerHTML='<h2 id="offline-title">离线学习</h2><p role="status" data-pwa-state></p>'+
   (standalone?'':'<p>在 iPhone 上用 Safari 打开本页，点“分享” → “添加到主屏幕”。如有“作为网页 App 打开”，请保持开启。</p>')+
   '<p>首次从主屏幕打开时请保持联网，等到显示“离线就绪”。之后可以断网背词、查词、播放美音和识别照片。</p>'+
   '<p>进度保存在当前设备。换入口或清理浏览器前，先到“数据”导出完整备份。</p>'+
   '<div class="actions"><button type="button" class="primary">知道了</button><button type="button">重新检查</button></div>';
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.querySelector('button:last-child').onclick=()=>prepare(true);
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);update(state,label);dialog.showModal();
  navigator.storage?.persist?.().catch(()=>{});
 }
 function verify(worker){
  return new Promise(resolve=>{
   const channel=new MessageChannel();
   const timer=setTimeout(()=>resolve(false),8000);
   channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();resolve(event.data)};
   worker.postMessage('verify',[channel.port2]);
  });
 }
 async function prepare(retry=false){
  if(busy)return;
  if(!navigator.serviceWorker||!isSecureContext){
   update('unsupported','请用 Safari 打开 HTTPS 网址');return;
  }
  busy=true;update('loading','正在检查离线内容');
  try{
   const api=navigator.serviceWorker;
   const scope=new URL('./',location.href).href;
   let reg=await api.getRegistration(scope);
   if(reg?.scope!==scope)reg=null;
   if(!reg)reg=await api.register('./sw.js',{scope,updateViaCache:'none'});
   else if(retry&&navigator.onLine)await reg.update().catch(()=>{});
   const installing=reg.installing;
   if(!reg.active&&installing){
    await new Promise((resolve,reject)=>{
     const check=()=>{
      if(installing.state==='redundant')reject(Error('安装失败'));
      else if(installing.state==='activated')resolve();
     };
     installing.addEventListener('statechange',check);check();
    });
   }
   if(!reg.active||!await verify(reg.active)){
    if(retry&&reg.active&&navigator.onLine){
     const port=new MessageChannel();
     port.port1.onmessage=()=>prepare();
     reg.active.postMessage('repair',[port.port2]);
     update('loading','正在补齐离线内容');return;
    }
    throw Error('缓存不完整');
   }
   update('ready',navigator.onLine?'离线就绪':'离线就绪 · 当前无网络');
  }catch{
   update('failed','离线未就绪 · 点此重试');
  }finally{busy=false;}
 }
 navigator.serviceWorker?.addEventListener('message',event=>{
  if(event.data?.type==='preload'&&state==='loading')update('loading','正在下载离线内容 '+event.data.completed+' / '+event.data.total);
 });
 window.addEventListener('online',()=>prepare(true));
 window.addEventListener('offline',()=>{if(state==='ready')update('ready','离线就绪 · 当前无网络')});
 window.addEventListener('pageshow',e=>{if(e.persisted)prepare()});
 prepare();
 return {mount};
})();
