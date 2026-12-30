'use strict';
const seed=JSON.parse(document.querySelector('#seed').textContent);
const seedByWord=new Map(seed.map(c=>[c.word,c]));
const app=document.querySelector('#app'),nav=document.querySelector('#nav'),syncLabel=document.querySelector('#sync');
const shell=document.querySelector('#shell'),sidebar=shell.querySelector('.sidebar');
const staticApp=!!document.querySelector('meta[name="local-study"]');
const hosted=!staticApp&&!document.querySelector('#offline-words')&&['https:','http:'].includes(location.protocol);
const localKey='yejian.study.v1', gaps=[1,2,4,7,16,30];
const offlineKey=localKey+':offline-account';
function offlineAccount(){
 try{return JSON.parse(localStorage.getItem(offlineKey))}catch{return null}
}
function forgetOfflineAccount(){
 try{localStorage.removeItem(offlineKey)}catch{}
}
const practiceModes={full:'完整练习','zh-en':'只练中译英','en-zh':'只练英译中',spell:'看中文拼英文'};
const practiceMode=data=>Object.hasOwn(practiceModes,data?.practiceMode)?data.practiceMode:'full';
const siteUrl='https://yejian-words-m3q7.cy7my28n9b.chatgpt.site/';
let account=null,cacheKey=hosted?null:localKey,checking=false,access='loading',chatgptSignIn=true,guest=false;
const fresh=()=>({version:1,cards:structuredClone(seed),progress:{},stars:{},session:null});
const safeWord=w=>typeof w==='string'&&/^[a-z][a-z'-]{0,39}$/.test(w)&&!Object.hasOwn(Object.prototype,w);
const validSenses=a=>Array.isArray(a)&&a.length>0&&a.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(v=>typeof v==='string'&&v.trim()));
let storageError=false;
function parseCache(raw){
 if(!raw)return null;
 try{const saved=JSON.parse(raw);return validDb(saved?.data)?saved:null}catch{return null}
}
function readCache(){
 if(!cacheKey)return null;
 try{return parseCache(localStorage.getItem(cacheKey))}catch{storageError=true;return null}
}
const cached=readCache();
let db=cached?.data||fresh(),rev=cached?.rev??null,dirty=!!cached?.dirty;
let page='欢迎',ready=false,busy=false,conflict=false,localOnly=false,lockError=false,seq=0,timer;
let cleanPageEffects=()=>{};
let reveal='',picked='',hint=false,hintUsed=false,spelling='',expanded='',choices=[],lex={},activeWord='',importing=false;
let pronunciationData,pronunciationLoading,activePronunciation,pronunciationEngine,pronunciationAudio;
function legacy(){
 let changed=false;
 for(const c of db.cards){
  for(const key of ['note','synonyms','root','sentence','translation']){
   const k=key==='note'?'yejian.wordnote.v1.'+c.word:'yejian.fields.v1.'+c.word+'.'+key;
   try{const val=localStorage.getItem(k);if(val!==null&&!cached&&!c.legacyMigrated){c[key]=val;changed=true;}}catch{}
  }
 }
 return changed;
}
const migrated=!hosted&&legacy();
function cache(){
 if(!cacheKey)return;
 try{localStorage.setItem(cacheKey,JSON.stringify({data:db,rev,dirty}));storageError=false;}
 catch{storageError=true;syncLabel.textContent='浏览器保存失败 · 请导出备份';}
}
function changed(){
 seq++;dirty=true;cache();
 if(!storageError)syncLabel.textContent=hosted&&!guest?'本机已暂存 · 待同步':'已保存到此浏览器';
 if(hosted&&!guest){clearTimeout(timer);timer=setTimeout(push,180);}
}
function accountHeaders(){return {'X-Study-Account':account?.id||''}}
function signInRequired(){
 forgetOfflineAccount();
 clearTimeout(timer);account=null;cacheKey=null;ready=false;localOnly=false;conflict=false;lockError=false;
 db=fresh();rev=null;dirty=false;resetView();searchText='';report='';importDraft='';
 page='欢迎';access='signin';render();focusHeading();
}
async function push(){
 if(!ready||busy||!dirty||conflict||localOnly||!account)return;
 busy=true;const tag=seq;
 try{
  const body=JSON.stringify({rev,data:db});
  const r=await fetch('/api/data',{method:'PUT',headers:{'Content-Type':'application/json',...accountHeaders()},body,keepalive:new TextEncoder().encode(body).length<60000});
  if(r.status===401||r.status===403){signInRequired();return;}
  if(r.status===409){conflict=true;throw Error('云端有新版本 · 请到数据页处理');}
  if(!r.ok)throw Error('待同步 · 请到数据页重试');
  rev=(await r.json()).rev;dirty=seq!==tag;cache();syncLabel.textContent=dirty?(storageError?'待同步 · 浏览器保存失败':'本机已暂存 · 待同步'):'云端已保存';
 }catch(e){syncLabel.textContent=e.message;}finally{busy=false;if(dirty&&seq!==tag&&!conflict)setTimeout(push,0);}
}
async function connect(){
 if(guest)return;
 if(!hosted){
  ready=true;localOnly=true;
  syncLabel.textContent=storageError?'浏览器存储不可用':cached?'已读回本机进度':'本机版';
  return;
 }
 if(checking||busy)return;
 checking=true;
 try{
  if(!navigator.onLine)throw Error();
  const r=await fetch('/api/data',{cache:'no-store',signal:AbortSignal.timeout(7000)});
  if(r.status===401){
   const guest=await r.json().catch(()=>({}));
   chatgptSignIn=guest.chatgptSignIn!==false;
   signInRequired();return;
  }
  if(!r.ok)throw Error();
  const remote=await r.json();
  chatgptSignIn=remote.chatgptSignIn!==false;
  if(typeof remote.account?.id!=='string'||!remote.account.id||(remote.data&&!validDb(remote.data)))throw Error();
  if(account?.id!==remote.account.id){
   if(offlineAccount()?.id!==remote.account.id)forgetOfflineAccount();
   account=remote.account;cacheKey=localKey+':'+account.id;
   const saved=readCache();db=saved?.data||fresh();rev=saved?.rev??null;dirty=!!saved?.dirty;
   resetView();searchText='';report='';importDraft='';conflict=false;page='欢迎';
  }
  account=remote.account;
  if(remote.data){
    if(dirty&&rev!==remote.rev){
      if(JSON.stringify(db)===JSON.stringify(remote.data)){rev=remote.rev;dirty=false;conflict=false;}
      else{conflict=true;syncLabel.textContent='版本冲突 · 数据页';}
    }
    else if(!dirty){
      db=remote.data;rev=remote.rev;
    }
  }else{rev=null;}
  if(mergePublished())dirty=true;
  ready=true;localOnly=false;access='study';resumeDraft();
  cache();
  if(!conflict)syncLabel.textContent=dirty?(storageError?'待同步 · 浏览器保存失败':'本机已暂存 · 待同步'):remote.data?'云端已同步':'账号已登录';
  render();await push();
 }catch{
  if(!account){
   const prior=offlineAccount();
   if(prior?.id){
    cacheKey=localKey+':'+prior.id;
    const saved=readCache();
    if(saved){
     account=prior;db=saved.data;rev=saved.rev;dirty=!!saved.dirty;access='study';resumeDraft();
    }else cacheKey=null;
   }
  }
  ready=!!account;localOnly=!!account;
  if(account)syncLabel.textContent=storageError?'保存失败 · 请导出备份':'云端暂不可用 · 本机保留';
  else access='error';
  render();
 }finally{checking=false;}
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')push();});
window.addEventListener('online',()=>{if(!busy)connect()});
window.addEventListener('pageshow',event=>{if(hosted&&event.persisted)connect()});
window.addEventListener('storage',e=>{
 if(!cacheKey||e.key!==cacheKey||!e.newValue)return;
 const other=parseCache(e.newValue);if(!other)return;
 if(hosted&&(dirty||busy)){conflict=true;syncLabel.textContent='多窗口更改 · 数据页';return;}
 db=other.data;rev=other.rev;dirty=other.dirty;resetView();resumeDraft();render();
});
function day(offset=0,date=new Date()){
 const d=new Date(date);d.setDate(d.getDate()+offset);
 return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}
function mergePublished(){
 let add=false;const known=new Set(db.cards.map(c=>c.word));
 for(const c of seed){if(!known.has(c.word)){db.cards.push(structuredClone(c));known.add(c.word);add=true;}}
 return add;
}
function card(w){return db.cards.find(c=>c.word===w)}
function senseRows(c){
 if(c.reading)return c.senses;
 const preset=seedByWord.get(c.word);
 if(!preset?.commonSenses)return c.senses;
 // Published meanings are available to existing saved accounts as well as new ones.
 const extra=c.senses.filter(([pos,meaning])=>![...preset.senses,...preset.commonSenses].some(([p,m])=>p===pos&&m===meaning));
 return [...preset.commonSenses,...extra];
}
function sensesList(rows,parent,cls=''){
 const list=el('span','','senses-list '+cls,parent);
 for(const [pos,meaning] of rows){
  const line=el('span','','sense-line',list);
  el('span',pos,'sense-pos',line);
  el('span',meaning,'',line);
 }
 return list;
}
const due=(w)=>db.progress[w]?.due&&db.progress[w].due<=day();
const byStatus=(category)=>db.cards.filter(c=>category==='复习'?due(c.word):category==='重点'?db.stars[c.word]:!db.progress[c.word]?.due).map(c=>c.word);
function shuffle(items){const a=[...items];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a}
function el(tag,text='',cls='',parent=app){
 const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;parent.append(e);return e;
}
function btn(label,fn,cls='',parent=app){const b=el('button',label,cls,parent);b.type='button';b.onclick=fn;return b;}
function loadPronunciations(){
 if(pronunciationData)return Promise.resolve(pronunciationData);
 return pronunciationLoading??=(async()=>{
  const embedded=document.querySelector('#offline-pronunciations');
  if(embedded)return pronunciationData=JSON.parse(embedded.textContent);
  const response=await fetch('./pronunciations.json');
  if(!response.ok)throw Error('音标暂未载入');
  return pronunciationData=await response.json();
 })().finally(()=>{pronunciationLoading=null;});
}
function stopPronunciation(){
 if(!activePronunciation)return;
 const {button,status,stop}=activePronunciation;
 activePronunciation=null;
 delete button.dataset.playing;
 status.textContent='';
 stop?.();
}
function loadPronunciationEngine(){
 return pronunciationEngine??=(async()=>{
  const embedded=document.querySelector('#offline-flite');
  if(!embedded)return import('./pronunciation-engine.js');
  const url=URL.createObjectURL(new Blob([JSON.parse(embedded.textContent)],{type:'text/javascript'}));
  try{return await import(url);}finally{URL.revokeObjectURL(url);}
 })().catch(error=>{pronunciationEngine=null;throw error;});
}
async function playOfflinePronunciation(word,playback,done){
 const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;
 if(!Audio)throw Error('Web Audio unavailable');
 const audio=pronunciationAudio??=new Audio();
 const resumed=audio.resume();
 const [engine]=await Promise.all([loadPronunciationEngine(),resumed]);
 if(activePronunciation!==playback)return;
 const buffer=await audio.decodeAudioData(await engine.synthesize(word));
 if(activePronunciation!==playback)return;
 const source=audio.createBufferSource();
 source.buffer=buffer;source.connect(audio.destination);source.onended=done;
 playback.stop=()=>source.stop();
 playback.status.textContent='';
 source.start();
}
function pronunciation(word,parent){
 const row=el('div','','pronunciation',parent);
 const listen=btn('播放美音',()=>{
  stopPronunciation();
  status.textContent='';
  const spoken=word==='km'?'kilometer':/^(ai|dna|gdp|ceo|tv)$/.test(word)?word.toUpperCase().split('').join(' '):word;
  const playback={button:listen,status};
  activePronunciation=playback;listen.dataset.playing='true';
  const done=()=>{
   if(activePronunciation!==playback)return;
   activePronunciation=null;delete listen.dataset.playing;
  };
  const failure=()=>{
   if(activePronunciation!==playback)return;
   done();status.textContent='美式发音播放失败，请重试。';
  };
  const voice=globalThis.speechSynthesis?.getVoices().find(v=>v.localService&&v.lang.toLowerCase().replace('_','-')==='en-us');
  if(voice&&globalThis.SpeechSynthesisUtterance){
   const utterance=new SpeechSynthesisUtterance(spoken);
   utterance.voice=voice;utterance.lang='en-US';
   playback.utterance=utterance;playback.stop=()=>speechSynthesis.cancel();
   utterance.onend=done;utterance.onerror=failure;
   try{speechSynthesis.speak(utterance);}catch{failure();}
  }else{
   status.textContent='正在准备美式发音…';
   playOfflinePronunciation(spoken,playback,done).catch(failure);
  }
 },'pronunciation-button',row);
 listen.setAttribute('aria-label',word+' 的美式发音');
 const ipa=el('span','','pronunciation-ipa',row);ipa.lang='en-US-fonipa';ipa.hidden=true;
 const status=el('small','','pronunciation-status muted',row);status.setAttribute('role','status');
 loadPronunciations().then(data=>{
  if(!ipa.isConnected||!Object.hasOwn(data,word))return;
  ipa.textContent=data[word];ipa.hidden=false;
 }).catch(()=>{if(status.isConnected)status.textContent='音标暂未载入。';});
}
function focusHeading(){
 const heading=app.querySelector('input[aria-label="英文拼写"]')||app.querySelector('h1');
 if(heading){if(heading.tagName==='H1')heading.tabIndex=-1;heading.focus({preventScroll:true});}
}
function go(p){
 const update=()=>{
  if(page!==p)stopPronunciation();
  const position=page==='词条'&&p===returnPage?entryPosition:null;
  if(page==='词条')entryPosition=null;
  page=p;render();
  if(position){
   const rows=[...app.querySelectorAll('.entry-row')];
   const row=rows.find(b=>b.dataset.word===position.word)||rows[position.index]||rows.at(-1);
   if(row){
    window.scrollBy({top:row.getBoundingClientRect().top-position.top,behavior:'instant'});
    row.focus({preventScroll:true});
    return;
   }
  }
  focusHeading();window.scrollTo(0,0);
 };
 if(page===p){update();return;}
 const navEffects={今日:'fade',高频词:'push',词库:'push',重点词本:'bands',数据:'wipe'};
 const navOrder=Object.keys(navEffects);
 const direction=p==='欢迎'||page==='词条'||page==='练习'||(
  navOrder.includes(page)&&navOrder.includes(p)&&navOrder.indexOf(p)<navOrder.indexOf(page)
 )?'backward':'forward';
 const effect=page==='欢迎'?'iris':p==='欢迎'?'chop':p==='练习'?'stack':page==='词条'?'slide':
  p==='词条'?'zoom':page==='练习'?'flow':navEffects[p];
 transitionView(page==='欢迎'||p==='欢迎'?'welcome':'page',update,effect,direction);
}
sidebar.querySelector('.brand').onclick=()=>go('欢迎');
const accountButton=document.querySelector('#account-button');
accountButton.onclick=showAccount;
async function passkeyRequest(path,payload,signal){
 const r=await fetch('/api/passkeys/'+path,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal,
 });
 const data=await r.json();
 if(!r.ok)throw Error(data.error||'通行密钥服务暂时不可用');
 return data;
}
function showPasskey(register){
 const dialog=el('dialog','','account-dialog',document.body),title=register?'创建独立账号':'通行密钥登录';
 const heading=el('h2',title,'',dialog);heading.id='passkey-title';dialog.setAttribute('aria-labelledby',heading.id);
 const hint=el('p',register?'这是一个新的学习账号。使用设备的指纹、面容、锁屏 PIN 或安全密钥验证。':'选择你为页间词记保存的通行密钥。','passkey-hint',dialog);
 const form=el('form','','passkey-form',dialog),controller=new AbortController();
 let nickname;
 if(register){
  const label=el('label','账号昵称','field-title',form);
  nickname=el('input','','',label);nickname.required=true;nickname.minLength=2;nickname.maxLength=30;nickname.autocomplete='nickname';
 }
 const status=el('p','','passkey-status',form);status.setAttribute('role','status');
 const actions=el('div','','actions',form);
 const action=el('button',register?'创建通行密钥':'选择通行密钥','primary',actions);action.type='submit';
 btn('关闭',()=>dialog.close(),'',actions);
 const supported=typeof StudyPasskeys!=='undefined'&&StudyPasskeys.browserSupportsWebAuthn();
 if(!supported){action.disabled=true;hint.textContent='当前浏览器无法使用通行密钥。可用支持通行密钥的新版浏览器打开此网址。';}
 if(nickname&&supported)nickname.autofocus=true;else if(supported)action.autofocus=true;
 dialog.addEventListener('close',()=>{controller.abort();dialog.remove();},{once:true});
 form.onsubmit=async event=>{
  event.preventDefault();
  if(action.disabled)return;
  if(dirty&&storageError){status.textContent='还有未保存的更改，请先在数据页导出完整备份。';return;}
  action.disabled=true;status.textContent='正在等候设备验证…';
  const mode=register?'register':'login';
  try{
   const {options}=await passkeyRequest(mode+'/options',register?{name:nickname.value}:{},controller.signal);
   if(!dialog.open)return;
   const credential=await (register?StudyPasskeys.startRegistration({optionsJSON:options}):StudyPasskeys.startAuthentication({optionsJSON:options}));
   if(!dialog.open)return;
   await passkeyRequest(mode+'/verify',{credential},controller.signal);
   location.reload();
  }catch(error){
   if(!dialog.open)return;
   status.textContent=error.name==='NotAllowedError'||error.name==='AbortError'?'设备验证已取消或超时，可以重试。':error.message;
   action.disabled=false;
  }
 };
 dialog.showModal();
}
function showPassword(register){
 const dialog=el('dialog','','account-dialog',document.body);
 const heading=el('h2',register?'注册密码账号':'账号密码登录','',dialog);
 heading.id='password-title';dialog.setAttribute('aria-labelledby',heading.id);
 const form=el('form','','password-form',dialog),controller=new AbortController();
 const nameLabel=el('label','用户名','field-title',form);
 const username=el('input','','',nameLabel);username.name='username';username.autocomplete='username';
 username.required=true;username.minLength=3;username.maxLength=30;username.autofocus=true;
 username.setAttribute('autocapitalize','none');username.spellcheck=false;
 if(register){
  const help=el('p','3–30 个字符，可用中文、英文字母、数字、点、下划线和连字符。','field-help',form);
  help.id='username-help';username.setAttribute('aria-describedby',help.id);
 }
 const passwordLabel=el('label','密码','field-title',form);
 const password=el('input','','',passwordLabel);password.name='password';password.type='password';
 password.autocomplete=register?'new-password':'current-password';password.required=true;
 if(register){
  password.minLength=15;password.maxLength=128;
  const help=el('p','至少 15 个字符。','field-help',form);
  help.id='password-help';password.setAttribute('aria-describedby',help.id);
 }
 let repeat;
 if(register){
  const label=el('label','确认密码','field-title',form);
  repeat=el('input','','',label);repeat.type='password';repeat.required=true;repeat.autocomplete='new-password';repeat.maxLength=128;
 }
 const status=el('p','','passkey-status',form);status.setAttribute('role','status');
 const actions=el('div','','actions',form);
 const submit=el('button',register?'注册':'登录','primary',actions);submit.type='submit';
 btn('关闭',()=>dialog.close(),'',actions);
 dialog.addEventListener('close',()=>{controller.abort();dialog.remove();},{once:true});
 form.onsubmit=async event=>{
  event.preventDefault();
  if(submit.disabled)return;
  if(register&&password.value!==repeat.value){status.textContent='两次输入的密码不一致。';repeat.focus();return;}
  if(dirty&&storageError){status.textContent='还有未保存的更改，请先导出完整备份。';return;}
  submit.disabled=true;status.textContent=register?'正在注册…':'正在登录…';
  try{
   const path=register?'register':'login';
   const r=await fetch('/api/password/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({username:username.value,password:password.value}),signal:controller.signal});
   const result=await r.json();
   if(!r.ok)throw Error(result.error||'账号服务暂时不可用，请重试。');
   location.reload();
  }catch(error){
   if(!dialog.open)return;
   status.textContent=error.message;submit.disabled=false;
  }
 };
 dialog.showModal();
}
function signOutLink(parent){
 if(account?.provider==='passkey'||account?.provider==='password'){
  const status=el('p','','passkey-status',parent);status.setAttribute('role','status');
  return btn('退出登录',async()=>{
   if(dirty&&storageError){status.textContent='还有未保存的更改，请先导出完整备份。';return;}
   try{await passkeyRequest('logout',{});forgetOfflineAccount();location.reload();}
   catch(error){status.textContent=error.message;}
  },'',parent);
 }
 const link=el('a','退出登录','control',parent);
 link.href='/signout-with-chatgpt?return_to=%2F';link.target='_top';
 link.onclick=event=>{
  if(!dirty||!storageError){forgetOfflineAccount();return;}
  event.preventDefault();
  syncLabel.textContent='还有未保存的更改，请先导出完整备份';
  const dialog=link.closest('dialog');
  if(dialog)el('p','还有未保存的更改，请先在数据页导出完整备份。','muted',dialog).setAttribute('role','status');
 };
 return link;
}
function showAccount(){
 if(!account&&!guest)return;
 const dialog=el('dialog','','account-dialog',document.body);
 const heading=el('h2','账号','',dialog);
 heading.id='account-title';dialog.setAttribute('aria-labelledby',heading.id);
 el('p',guest?'访客进度保存在此浏览器。登录后可在数据页导入访客备份。':account.name||account.email||'已使用 ChatGPT 登录','account-email',dialog);
 const actions=el('div','','actions',dialog);
 const close=btn('关闭',()=>dialog.close(),'',actions);close.autofocus=true;
 if(account)signOutLink(actions);
 if(account&&account.provider!=='passkey'){
  btn('通行密钥登录',()=>{dialog.close();showPasskey(false);},'',actions);
  btn('创建独立账号',()=>{dialog.close();showPasskey(true);},'',actions);
 }
 if(account?.provider!=='password'){
  btn('账号密码登录',()=>{dialog.close();showPassword(false);},'',actions);
  btn('注册密码账号',()=>{dialog.close();showPassword(true);},'',actions);
 }
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 dialog.showModal();
}
function resetView(){stopPronunciation();reveal='';picked='';hint=false;hintUsed=false;spelling='';expanded='';choices=[];}
function setSessionMode(session,mode){
 if(session.mode==='spell')session.recallAlreadyScheduled=true;
 session.practiceMode=mode;
 session.mode='learn';
 session.streak={};session.attempts={};
 if(mode==='full')session.spellWords=[...session.queue];
 else delete session.spellWords;
 delete session.draft;
}
function practiceSelector(parent){
 const label=el('label','','practice-mode',parent);
 el('span','练习模式','',label);
 const select=el('select','','',label);select.name='practice-mode';
 for(const [value,name] of Object.entries(practiceModes))el('option',name,'',select).value=value;
 select.value=practiceMode(db.session?.queue.length?db.session:db);
 select.onchange=()=>{
  const mode=select.value,session=db.session;
  db.practiceMode=mode;
  if(session?.queue.length&&practiceMode(session)!==mode){
   setSessionMode(session,mode);
   resetView();
  }
  changed();
  if(page==='练习'){
   render();
   app.querySelector('select[name="practice-mode"]')?.focus({preventScroll:true});
  }
 };
}
function saveDraft(){
 const session=db.session;
 session.draft={word:session.queue[0],reveal,picked,hint,hintUsed,spelling,choices};
 changed();
}
function resumeDraft(){
 const session=db.session,draft=session?.draft;
 if(!draft||draft.word!==session.queue[0])return;
 reveal=['认识','模糊','不认识','错误'].includes(draft.reveal)?draft.reveal:'';
 picked=safeWord(draft.picked)?draft.picked:'';
 hint=!!draft.hint;hintUsed=!!draft.hintUsed;
 spelling=typeof draft.spelling==='string'?draft.spelling:'';
 const options=draft.choices;
 choices=Array.isArray(options)&&options.length<=4&&options.every(row=>Array.isArray(row)&&row.length===3&&safeWord(row[0])&&row.slice(1).every(x=>typeof x==='string'))?options:[];
 if(!choices.some(row=>row[0]===picked))picked='';
}
const examLevelOf=session=>session?.examLevel||'初级';
const matchesPractice=(session,category,level)=>session?.category===category&&(category!=='高频词'||examLevelOf(session)===level);
const parkedPractices=()=>[db.paused,...(db.parked||[])].filter(Boolean);
function parkPractices(practices){
 delete db.paused;delete db.parked;
 if(practices.length)db.paused=practices[0];
 if(practices.length>1)db.parked=practices.slice(1);
}
const hasExamPractice=level=>[db.session,...parkedPractices()].some(s=>matchesPractice(s,'高频词',level));
function start(category,selected,level=examLevelOf(db.session)){
 const parked=parkedPractices();
 const pending=selected&&parked.find(s=>matchesPractice(s,category,level));
 if(pending){
  parkPractices([db.session,...parked.filter(s=>s!==pending)].filter(Boolean));
  db.session=pending;resetView();resumeDraft();changed();go('练习');return;
 }
 if(db.session){
  if(matchesPractice(db.session,category,level)||!selected&&(parked.length||category!=='重点'||!byStatus(category).length)){
   resumeDraft();go('练习');return;
  }
 }
 const words=selected||byStatus(category).slice(0,10);if(!words.length)return;
 if(db.session)parkPractices([db.session,...parked]);
 db.session={category,words,queue:[...words],mode:'learn',practiceMode:practiceMode(db),streak:{},weak:{},history:[],attempts:{}};
 if(category==='高频词')db.session.examLevel=level;
 resetView();changed();go('练习');
}
function startGuest(){
 forgetOfflineAccount();
 guest=true;access='guest';ready=true;localOnly=true;cacheKey=localKey+':guest';
 const saved=readCache();db=saved?.data||fresh();rev=null;dirty=!!saved?.dirty;
 if(mergePublished())cache();
 resetView();resumeDraft();
 syncLabel.textContent=storageError?'浏览器存储不可用':'访客 · 本机保存';
 go('今日');
}
function welcome(){
 const stage=el('div','','welcome',app);
 stage.dataset.access=hosted?access:'local';
 const map=el('canvas','','welcome-contours',stage);map.setAttribute('aria-hidden','true');
 const center=el('div','','welcome-center',stage);
 el('h1','页间词记','welcome-title',center);
 if(!hosted||account||guest){
  btn('进入学习',()=>go('今日'),'welcome-action',center);
  if(account||guest)btn('账号',showAccount,'welcome-account',stage).setAttribute('aria-haspopup','dialog');
  else if(!staticApp){
   const login=el('a','登录网页版','welcome-account',stage);
   login.href=siteUrl;login.target='_blank';login.rel='noopener';
  }
 }else if(access==='loading'){
  el('p','正在检查登录状态','welcome-status',center).setAttribute('role','status');
 }else if(access==='error'){
  btn('先试背',startGuest,'welcome-action',center);
  btn('重新连接',connect,'welcome-action',center);
  el('p','暂时无法连接账号服务，可点“先试背”继续本机进度。','welcome-status',center).setAttribute('role','status');
 }else{
  const methods=el('div','','welcome-methods',center);
  btn('先试背',startGuest,'welcome-action',methods);
  btn('账号密码登录',()=>showPassword(false),'welcome-action',methods);
  btn('注册密码账号',()=>showPassword(true),'welcome-action',methods);
  const other=el('div','','alternate-methods',center);
  btn('通行密钥登录',()=>showPasskey(false),'welcome-account-link',other);
  if(chatgptSignIn){
   const signIn=el('a','使用 ChatGPT 登录','welcome-account-link',other);
   signIn.href='/signin-with-chatgpt?return_to=%2F';signIn.target='_top';
  }
 }
 window.YejianOffline?.mount(center);
 cleanPageEffects=contourField(stage,map);
}
function home(){
 const today=el('div','','day-heading');
 el('h1','今日学习','page-title',today);
 const watcher=el('div','','cover-watcher',today);watcher.setAttribute('aria-hidden','true');
 for(let i=0;i<2;i++)el('i','','watcher-eye',watcher);
 cleanPageEffects=watchPointer(shell,watcher);
 const date=new Date();
 el('time',date.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'}),'date-line',today).dateTime=day();
 practiceSelector(app);
 const quick=el('section','','quick-paths');
 const high=el('div','','quick-path',quick), photo=el('div','','quick-path',quick);
 el('h2','考研阅读障碍词','',high);
 el('p','先背阅读里难猜的词，顺着真题语境记用法。','muted',high);
 const highActions=el('div','','actions',high);
 btn(hasExamPractice('障碍')?'继续障碍词练习':'开始背障碍词',event=>beginExam(event.currentTarget,'综合','障碍'),'primary',highActions);
 btn('查看真题词表',()=>go('高频词'),'',highActions);
 el('h2','批量加词','',photo);
 el('p','拍照、从相册选图，或粘贴英文和截图。','muted',photo);
 btn('拍照或粘贴加词',showWordPicker,'',photo);
 const counts=Object.fromEntries(['复习','新词','重点'].map(k=>[k,byStatus(k).length]));
 const category=db.session?.category||(counts['复习']?'复习':counts['新词']?'新词':'重点');
 const batch=db.session?.words||byStatus(category).slice(0,10);
 const cover=el('section','','study-cover');
 const lights=el('div','','cover-rays',cover);lights.setAttribute('aria-hidden','true');
 for(let i=0;i<3;i++)el('i','','',lights);
 const heading=db.session?'本组'+(category==='高频词'?examLevelOf(db.session)==='障碍'?'阅读障碍词':examLevelOf(db.session)+category:category):category==='复习'?'今日到期':category==='重点'?'重点词练习':'本组新词';
 const coverText=el('div','','cover-text',cover);
 el('div',batch.length+' 个单词','batch-size',coverText);
 el('h2',heading,'',coverText);
 const action=btn(db.session?'继续本组练习':category==='复习'?'开始今日复习':category==='重点'?'练习重点词':'学习新词',()=>start(category),'cover-action',coverText);
 action.disabled=!batch.length;
 if(batch.length)coverCards(cover,batch);
 const stats=el('section','','stats');
 for(const [key,label] of [['复习','今日到期'],['新词','待学新词'],['重点','重点词']]){
   const part=el('div','','stat',stats);el('span',label,'',part);el('b',String(counts[key]),'',part);
 }
 if(!db.session){
  for(const [key,label] of [['新词','学习新词'],['重点','练习重点词']]){
   if(key!==category&&counts[key])btn(label,()=>start(key),'secondary');
  }
 }
 const upcoming=Object.values(db.progress).filter(r=>r.due>day()).map(r=>r.due).sort()[0];
 if(upcoming)el('p','下次复习　'+upcoming,'muted');
 if(!batch.length)btn('导入单词',()=>go('数据'),'primary');
 window.YejianOffline?.mount(app);
}
function coverCards(cover,batch){
 const stage=el('section','','cover-stage',cover);
 stage.setAttribute('aria-label','本组词卡预览');
 const bar=el('div','','cover-bar',stage);
 el('span','词卡预览','',bar);
 const position=el('span','','cover-position',bar);
 const deck=el('div','','cover-deck',stage);
 const preview=el('div','','cover-card',deck);
 preview.setAttribute('aria-live','polite');
 preview.setAttribute('aria-atomic','true');
 const word=el('strong','','cover-word',preview);
 word.lang='en';
 const definition=el('p','','cover-definition',preview);
 const controls=el('div','','cover-controls',stage);
 let index=0,drag=null,departing=null;
 const previous=btn('‹',()=>turn(-1),'cover-prev',controls);
 previous.setAttribute('aria-label','上一张词卡');
 const meter=el('div','','cover-meter',controls);
 meter.setAttribute('aria-hidden','true');
 const fill=el('i','','',meter);
 const next=btn('›',()=>turn(1),'cover-next',controls);
 next.setAttribute('aria-label','下一张词卡');
 controls.hidden=batch.length===1;
 function update(){
  const entry=card(batch[index]);
  word.textContent=entry.word;
  word.classList.toggle('long',entry.word.length>16);
  definition.textContent=[entry.pos,entry.meaning].filter(Boolean).join('  ');
  position.textContent=(index+1)+' / '+batch.length;
  fill.style.scale=(index+1)/batch.length+' 1';
 }
 function turn(direction){
  if(batch.length<2)return;
  departing?.remove();
  const animate=motionAllowed();
  if(animate){
   const previous=preview.cloneNode(true);
   previous.classList.add('cover-departing');
   previous.removeAttribute('aria-live');
   previous.setAttribute('aria-hidden','true');
   previous.style.top=preview.offsetTop+'px';
   previous.style.left=preview.offsetLeft+'px';
   const origin=getComputedStyle(preview).transform;
   deck.append(previous);
   previous.animate([
    {opacity:1,transform:origin},
    {opacity:0,transform:'translateX('+(-direction*92)+'px) rotate('+(-direction*10)+'deg)'}
   ],{duration:210,easing:'cubic-bezier(.28,.65,.46,1)'}).onfinish=()=>previous.remove();
   departing=previous;
  }
  index=(index+direction+batch.length)%batch.length;
  preview.getAnimations().forEach(animation=>animation.cancel());
  preview.style.removeProperty('transform');
  update();
  if(animate){
   preview.animate([
    {opacity:.5,transform:'translateX('+(direction*32)+'px) rotate('+(direction*4)+'deg) scale(.965)'},
    {opacity:1,transform:'translateX(0) rotate(0) scale(1)'}
   ],{duration:320,easing:'cubic-bezier(.2,.78,.26,1.12)'});
  }
 }
 if(batch.length>1){
  stage.onkeydown=e=>{
   if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
   e.preventDefault();
   turn(e.key==='ArrowLeft'?-1:1);
  };
  deck.onpointerdown=e=>{
   if(!e.isPrimary||e.button!==0)return;
   drag={id:e.pointerId,x:e.clientX,y:e.clientY};
   deck.setPointerCapture(e.pointerId);
   preview.getAnimations().forEach(animation=>animation.cancel());
   deck.classList.add('dragging');
  };
  deck.onpointermove=e=>{
   if(drag?.id!==e.pointerId||!motionAllowed())return;
   const offset=Math.max(-70,Math.min(70,e.clientX-drag.x));
   preview.style.transform='translateX('+offset+'px) rotate('+offset/14+'deg)';
  };
  const release=e=>{
   if(drag?.id!==e.pointerId)return;
   const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
   drag=null;
   deck.classList.remove('dragging');
   if(e.type==='pointerup'&&Math.abs(dx)>36&&Math.abs(dx)>Math.abs(dy))turn(dx<0?1:-1);
   else preview.style.removeProperty('transform');
  };
  deck.onpointerup=deck.onpointercancel=deck.onlostpointercapture=release;
 }
 update();
}
function render(){
 const welcomeScreen=page==='欢迎';
 if(welcomeScreen&&app.querySelector('.welcome')?.dataset.access===(hosted?access:'local'))return;
 cleanPageEffects();
 cleanPageEffects=()=>{};
 shell.classList.toggle('welcome-shell',welcomeScreen);
 sidebar.hidden=welcomeScreen;
 accountButton.hidden=!account&&!guest;
 app.replaceChildren();
 if(welcomeScreen){welcome();return;}
 nav.replaceChildren();for(const p of ['今日','高频词','词库','重点词本','数据']){const b=btn(p,()=>go(p),'',nav);if(p===(page==='练习'?'今日':page==='词条'?returnPage:page))b.setAttribute('aria-current','page');}
 if(page==='练习'&&db.session){study();return;}
 if(page==='词库'||page==='重点词本'){library();return;}
 if(page==='高频词'){examLibrary();return;}
 if(page==='词条'){
  const saved=card(activeWord);
  const prepared=returnPage==='高频词'?catalogCard(activeWord,examLevel):null;
  const visible=examLevel==='障碍'&&prepared?withReadingNotes(saved,prepared):saved||prepared;
  if(visible){entry(visible);return;}
 }
 if(page==='数据'){dataView();return;}home();
}
function record(w,s){
 const prior=db.progress[w];if(s.category==='重点'&&prior?.due&&!due(w))return;
 const weak=s.weak[w];
 let level=0;
 if(prior?.due&&due(w)&&weak!=='错'){
   level=weak==='模糊'?0:Math.min((prior.level||0)+1,gaps.length-1);
 }
 db.progress[w]={level,due:day(gaps[level]),last:day()};
}
function question(s,w){
 const mode=practiceMode(s);
 if(mode==='spell'||s.mode==='spell')return '拼写';
 if(mode==='zh-en')return '中译英';
 if(mode==='en-zh')return '英译中';
 const types=['英译中','选择词义','中译英'];
 const n=s.attempts[w]||0;
 if(s.category==='复习')return ((db.progress[w]?.level||0)+s.words.indexOf(w)+n)%2?'中译英':'英译中';
 return types[(s.words.indexOf(w)+n)%types.length];
}
function snapshot(s,w){const {history,draft,...rest}=s;return {before:structuredClone(rest),w,prior:structuredClone(db.progress[w]??null),choices:structuredClone(choices)}}
function finish(ok,confidence=''){
 const s=db.session,w=s.queue[0];s.history.push(snapshot(s,w));if(s.history.length>80)s.history.shift();s.queue.shift();
 delete s.draft;
 if(!ok&&(s.mode==='spell'||s.recallAlreadyScheduled)&&db.progress[w])db.progress[w]={level:0,last:day(),due:day(1)};
 if(s.mode==='spell'){
  if(!ok)s.queue.push(w);
 }else{
  const full=practiceMode(s)==='full';
  s.attempts[w]=(s.attempts[w]||0)+1;
  s.streak[w]=ok?(s.streak[w]||0)+1:0;
  if(!ok)s.weak[w]='错';else if((confidence==='模糊'||hintUsed)&&!s.weak[w])s.weak[w]='模糊';
  const needed=full&&(s.category!=='复习'||s.weak[w]==='错')?3:1;
  if(s.streak[w]<needed)s.queue.push(w);
  else if(!s.recallAlreadyScheduled)record(w,s);
  if(full&&!s.queue.length){s.mode='spell';s.queue=shuffle(s.spellWords??s.words);}
 }
 changed();resetView();turnWord(1);window.scrollTo(0,0);
}
function undo(){
 const s=db.session,prev=s.history.pop();if(!prev)return;
 if(prev.prior)db.progress[prev.w]=prev.prior;else delete db.progress[prev.w];
 const mode=practiceMode(s);
 db.session={...prev.before,history:s.history};
 resetView();
 if(practiceMode(db.session)===mode)choices=prev.choices;
 else setSessionMode(db.session,mode);
 changed();turnWord(-1);
}
function toggleStar(w){if(db.stars[w])delete db.stars[w];else db.stars[w]=true;changed();render();}
function fieldEditor(c,key,label){
 const dialog=el('dialog','','',document.body);const form=el('form','','',dialog);el('h2',label,'',form);
 dialog.setAttribute('aria-label',label);const area=el('textarea','','',form);area.setAttribute('aria-label',label);area.rows=5;area.value=c[key]||'';
 const row=el('div','','actions',form);btn('取消',()=>dialog.close(),'',row);
 const save=el('button','保存','primary',row);save.type='submit';
 form.onsubmit=e=>{e.preventDefault();const saved=card(c.word);saved[key]=area.value;saved.edited??={};saved.edited[key]=true;changed();dialog.close();render();};
 dialog.onclose=()=>dialog.remove();dialog.showModal();area.focus();
}
const studyGlosses=new Map(Object.entries({
 tackle:'着手处理', 'deal with':'处理，应对', withstand:'抵御，承受', adjust:'调整，适应',
 keep:'保持，保留', evaluate:'评估', embrace:'接受，采纳', identify:'识别，辨认',
 obtain:'获得', enlarge:'扩大', continue:'继续，持续'
}));
function synonymList(c,panel){
 const list=el('dl','','synonyms',panel);
 for(const part of String(c.synonyms).split(/\n|[;；,，、]\s*(?=[A-Za-z])/)){
  const value=part.trim();if(!value)continue;
  const match=value.match(/^([A-Za-z][A-Za-z'’ -]*?)(?:\s*[:：—–（(]\s*|\s*(?=[\u3400-\u9fff])|$)(.*)$/);
  if(!match){el('div',value,'pre',panel);continue;}
  const term=match[1].trim(),key=term.toLowerCase();
  const supplied=match[2].replace(/[）)]$/,'').trim();
  const senses=Object.hasOwn(lex,key)?lex[key]:[];
  const pos=c.pos.replace(/\.$/,'');
  const sense=senses.find(([tag])=>tag===c.pos||(pos==='v'&&/^v[ti]?\./.test(tag)))||senses[0];
  const gloss=supplied||studyGlosses.get(key)||sense?.[1]||'待补充中文释义';
  const row=el('div','','synonym-row',list);
  el('dt',term,'',row).lang='en';el('dd',gloss,'',row);
 }
}
function example(c,parent=app){
 const box=el('section','','example',parent);
 if(c.sentence||!c.reading){
  const source=el('p','','',box);source.lang='en';
  markExample(source,c.sentence||'暂无原句',c.word);
  if(c.translation||!c.reading)el('div',c.translation||'暂无译文','translation',box);
  if(c.exampleSource&&!c.edited?.sentence){
   const sourceLine=el('small',c.exampleSource,'example-credit muted',box);
   if(c.translationSource&&!c.edited?.translation)el('span',' · '+c.translationSource,'',sourceLine);
   for(const [i,id] of (c.exampleIds||[]).entries()){
    if(!id||i===1&&c.edited?.translation)continue;
    const link=el('a',i?'中文来源':'英文来源','',sourceLine);
    link.href='https://tatoeba.org/en/sentences/show/'+id;link.target='_blank';link.rel='noopener';
   }
  }
 }else el('p','本词可从试卷中查看真题例句。','muted',box);
 const exam=c.reading?c.exam:catalog?.cards[c.word]?.exam||c.exam;
 if(exam?.length){
  const details=el('details','','exam-sources',box);el('summary','查看真题原文位置','',details);
  const refs=[];
  for(const [series,year,section,pdfPage,term,frequency,forms] of exam){
   const volume=year<2010?'统考英语':series===1?'英语一':'英语二';
   const row=el('div','','exam-reference',details);
   const link=el('a',year+' 年 '+volume+' · '+section,'',row);
   link.href=examPdfBase+'all-english'+series+'-questions.pdf#page='+pdfPage;
   link.target='_blank';link.rel='noopener';
   el('small','PDF 第 '+pdfPage+' 页 · 原文词形 '+term+(frequency?' · 本篇 '+frequency+' 次':''),'muted',row);
   const quote=el('blockquote','','',row);quote.lang='en';quote.hidden=true;
   refs.push({series,pdfPage,term,forms,quote});
  }
  bindExamPdf(details,refs);
 }
 if(!card(c.word)){
  if(c.synonyms){el('h3','近义词','',parent);synonymList(c,parent);}
  if(c.root){el('h3',c.reading?'构词与词族':'词根与词形','',parent);el('p',c.root,'pre',parent);}
  if(c.note){el('h3','背诵要点','',parent);el('p',c.note,'pre',parent);}
  return;
 }
 const edits=el('div','','links',box);
 btn('编辑原句',()=>fieldEditor(c,'sentence','英文例句'),'',edits);btn('编辑译文',()=>fieldEditor(c,'translation','例句译文'),'',edits);
 const resources=el('div','','resources',parent);
 const fields=[['synonyms','⇄','近义词'],['root','⌘',c.reading?'构词与词族':'词根'],['note','✎','笔记']];
 if(page==='练习')fields.splice(2,0,['collocations','','固定搭配']);
 for(const [key,icon,label] of fields){
  const b=btn(icon+' '+label,()=>{expanded=expanded===key?'':key;render()},'',resources);b.setAttribute('aria-expanded',String(expanded===key));
  if(expanded===key){
   const panel=el('div','','resource-panel',parent);
   if(c[key]){if(key==='synonyms')synonymList(c,panel);else el('div',c[key],'pre',panel);}
   if(key==='collocations')showExamPhrases(c,panel);
   btn((c[key]?'编辑':'添加')+label,()=>fieldEditor(c,key,label),'',panel);
  }
 }
}
function distance(a,b){
 const t=Array.from({length:a.length+1},(_,i)=>Array.from({length:b.length+1},(_,j)=>i?j?0:i:j));
 for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++){
  t[i][j]=Math.min(t[i-1][j]+1,t[i][j-1]+1,t[i-1][j-1]+Number(a[i-1]!==b[j-1]));
  if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])t[i][j]=Math.min(t[i][j],t[i-2][j-2]+1);
 }return t[a.length][b.length];
}
function options(c){
 const max=c.word.length<=4?1:c.word.length<=8?2:3;
 const answers=[[c.word,c.pos,c.meaning]],seen=new Set([c.word]);
 function add(w,p,m){
  if(seen.has(w)||answers.length>=4||!m||answers.some(a=>a[2]===m))return;
  seen.add(w);answers.push([w,p,m]);
 }
 for(const [w,m] of c.similar||[])add(w,({adept:'adj.',addressee:'n.'})[w]||'v.',m);
 if(answers.length<4){
  const candidates=[];const grams=Array.from({length:c.word.length-1},(_,i)=>c.word.slice(i,i+2));
  for(const [w,senses] of Object.entries(lex)){
   if(w===c.word||Math.abs(w.length-c.word.length)>max||[c.word+'s',c.word+'ed',c.word+'ing',c.word+'es'].includes(w))continue;
   if(c.word.length>4&&!grams.some(g=>w.includes(g)))continue;
   const d=distance(w,c.word);if(d>max)continue;
   const [p,m]=senses.find(([p])=>p===c.pos)||senses[0];
   if(!m||c.senses.some(([,v])=>v.split(/[，、；,]/).some(part=>part.trim()&&m.includes(part.trim()))))continue;
   candidates.push([w,p,m.split(/[，；]/)[0],d]);
  }
  candidates.sort((a,b)=>a[3]-b[3]||Number(b[1]===c.pos)-Number(a[1]===c.pos));for(const x of candidates){add(...x);if(answers.length===4)break;}
 }
 return answers.length===4?shuffle(answers):[];
}
function studyProgress(s,parent){
 const spellingStage=s.mode==='spell', total=(spellingStage?s.spellWords??s.words:s.words).length, completed=total-s.queue.length;
 const box=el('div','','study-progress',parent);
 const stage=spellingStage?'组末拼写':practiceMode(s)==='full'?'词义回忆':practiceModes[practiceMode(s)];
 const label=examLevelOf(s)==='障碍'?'阅读障碍词':examLevelOf(s)+'高频词';
 el('span',s.category==='高频词'?label+' · '+stage:stage,'',box);
 el('small',completed+' / '+total+' 词完成','',box);
 const bar=el('progress','','',box);bar.max=total;bar.value=completed;
 bar.setAttribute('aria-label',stage+'进度');
}
function turnWord(direction){
 const previous=app.querySelector('.word-face h1');
 render();focusHeading();
 const title=app.querySelector('.word-face h1');
 if(!title||!previous||!motionAllowed())return;
 const distance=direction*32, easing='cubic-bezier(.18,.8,.24,1)';
 // Only the ink moves. The paper and the controls keep their hit targets.
 const ghost=el('span',previous.textContent,'departing-word',title.parentElement);
 ghost.lang=previous.lang;ghost.setAttribute('aria-hidden','true');
 ghost.classList.add(previous.className);
 ghost.style.top=title.offsetTop+'px';ghost.style.left=title.offsetLeft+'px';
 ghost.animate([{opacity:.85,transform:'translateX(0)'},{opacity:0,transform:'translateX('+(-distance)+'px)'}],{duration:145,easing,fill:'forwards'}).onfinish=()=>ghost.remove();
 title.animate([{opacity:0,transform:'translateX('+distance+'px)'},{opacity:1,transform:'translateX(0)'}],{duration:250,easing});
}
function study(){
 const s=db.session,w=s.queue[0];const saved=card(w);
 const reading=s.category==='高频词'&&examLevelOf(s)==='障碍';
 if(w&&reading&&!catalog){
  const status=el('p','正在读取阅读障碍词…','muted');
  loadCatalog().then(()=>{if(status.isConnected)render();},()=>{if(status.isConnected){status.textContent='暂时读不到词表';btn('重试',render);}});
  return;
 }
 const c=w&&reading?withReadingNotes(saved,catalogCard(w,'障碍')):saved;
 const toolbar=el('div','','study-toolbar');const top=el('div','','study-nav',toolbar);btn('‹ 上一词',undo,'back',top).disabled=!s.history.length;
 if(!w){
  el('h1','本组完成','page-title');el('p','本组 '+s.words.length+' 个词已练完。');
  const weak=s.words.filter(word=>s.weak[word]);
  if(weak.length){el('h2','回忆时需要巩固的词');el('p',weak.join(' · '),'word-summary').lang='en';}
  const next=s.words.map(word=>db.progress[word]?.due).filter(Boolean).sort()[0];
  if(next)el('p','本组最早复习日期　'+next,'muted');
  btn('返回今日',()=>{const [next,...rest]=parkedPractices();db.session=next||null;parkPractices(rest);resetView();changed();go('今日')},'primary');return;
 }
 if(s.mode==='learn'&&practiceMode(s)==='full')el('small','本词连续答对 '+(s.streak[w]||0)+' 次','',top);
 practiceSelector(toolbar);
 studyProgress(s,toolbar);
 let k=question(s,w);
 if(k==='选择词义'){if(!choices.length)choices=options(c);if(!choices.length)k='英译中';}
 const sheet=el('div','','practice-spread');
 const face=el('section','','word-face',sheet), answer=el('div','','answer-pane',sheet);
 const leaves=el('div','','page-fan',face);leaves.setAttribute('aria-hidden','true');
 for(let i=0;i<9;i++)el('i','','',leaves).style.setProperty('--leaf',i);
 el('h2',practiceMode(s)==='spell'?practiceModes.spell:k,'practice-kind',face);const eng=k==='英译中'||k==='选择词义';
 const title=el('h1',eng?w:c.meaning,eng?'word':'prompt',face);if(eng)title.lang='en';
 if(eng)pronunciation(w,face);
 if(!eng){
  const extra=senseRows(c).filter(([,meaning])=>meaning!==c.meaning);
  if(extra.length)sensesList(extra,face,'prompt-senses');
 }
 if(k!=='选择词义')el('span',c.pos,'pos',face);
 const mark=el('button','','star',face);mark.type='button';
 const starIcon=el('span','','star-icon',mark),starLabel=el('span','','',mark);
 const updateMark=()=>{
  const starred=!!db.stars[w];
  starIcon.textContent=starred?'★':'☆';
  starLabel.textContent=starred?' 已标重点':' 标为重点';
  mark.setAttribute('aria-pressed',String(starred));
 };
 mark.onclick=()=>{
  if(db.stars[w])delete db.stars[w];else db.stars[w]=true;
  changed();updateMark();
  starIcon.getAnimations().forEach(animation=>animation.cancel());
  if(db.stars[w]&&motionAllowed()){
   starIcon.animate([{transform:'scale(.72) rotate(-19deg)'},{transform:'scale(1.33) rotate(8deg)',offset:.6},{transform:'none'}],{duration:310,easing:'ease-out'});
  }
 };
 updateMark();
 studyAnswer(k,c,sheet,answer,eng);
}
function studyAnswer(k,c,sheet,answer,eng){
 const w=c.word;
 function showFeedback(target){
  saveDraft();
  const previousHeight=answer.getBoundingClientRect().height;
  answer.getAnimations().forEach(animation=>animation.cancel());
  answer.replaceChildren();
  while(sheet.nextElementSibling)sheet.nextElementSibling.remove();
  sheet.classList.remove('revealed');
  studyAnswer(k,c,sheet,answer,eng);
  if(motionAllowed()){
   const nextHeight=answer.getBoundingClientRect().height;
   answer.animate([{height:previousHeight+'px'},{height:nextHeight+'px'}],{duration:240,easing:'cubic-bezier(.2,.8,.22,1)'});
  }
  const feedback=target&&app.querySelector(target);
  if(feedback){feedback.tabIndex=-1;feedback.focus({preventScroll:target==='.solution'});}
  else focusHeading();
 }
 if(k==='选择词义'){
  const optionsBox=el('div','','choice-grid',answer);
  for(const [i,[word,p,m]] of choices.entries()){
   const state=picked?(word===w?'right':word===picked?'wrong':''):'';
   const item=picked?el('div','','choice '+state,optionsBox):btn('',()=>{picked=word;showFeedback('.choice.'+(word===w?'right':'wrong'))},'choice',optionsBox);
   el('span','ABCD'[i],'choice-letter',item);
   const body=el('span','','choice-body',item);
   const wordCard=card(word);
   sensesList(word===w?senseRows(c):wordCard?senseRows(wordCard):lex[word]||[[p,m]],body,'choice-senses');
   if(picked)el('small',(word===w?'✓ 正确 · ':word===picked?'× 已选 · ':'')+word,'choice-result',body);
  }
  if(picked){
   const actions=el('div','','answer-actions',answer);btn('下一词',()=>finish(picked===w),'primary',actions);
   btn('重新选择',()=>{picked='';showFeedback()},'back',actions);
   example(c);
  }return;
 }
 if(k==='拼写'){
  if(reveal){
   const feedback=el('section','','spelling-feedback',answer);
   el('p','你的拼写　'+spelling,'typed-word',feedback);el('strong','正确拼写　'+w,'solution',feedback);
   pronunciation(w,feedback);
   btn('稍后再拼',()=>finish(false),'primary',answer);return;
  }
  const f=el('form','','',answer);const label=el('label','英文拼写','field-title',f);const input=el('input','','',label);input.required=true;input.setAttribute('aria-label','英文拼写');input.setAttribute('autocapitalize','none');input.setAttribute('autocorrect','off');input.autocomplete='off';input.spellcheck=false;
  el('button','检查拼写','primary',f).type='submit';f.onsubmit=e=>{e.preventDefault();spelling=input.value.trim();if(spelling.toLowerCase()===w)finish(true);else{reveal='错误';showFeedback('.spelling-feedback')}};return;
 }
 if(reveal){
  sheet.classList.add('revealed');
  el('strong',eng?c.pos+' '+c.meaning:w,'solution',answer);
  if(!eng)pronunciation(w,answer);
  const row=el('div','','answer-actions',answer);
  btn('下一词',()=>finish(reveal!=='不认识',reveal),'primary',row);
  if(reveal!=='不认识')btn('记错了',()=>finish(false),'',row);
  btn('重新选择',()=>{reveal='';showFeedback()},'back',row);
  if(eng){
   const meanings=el('section','','revealed-senses',app);
   el('h2','常用中文义项','',meanings);
   sensesList(senseRows(c),meanings);
  }
  example(c);return;
 }
 const row=el('div','','ratings',answer);for(const l of ['认识','模糊','不认识'])btn(l,()=>{reveal=l;showFeedback('.solution')},'',row);
 if(eng&&c.sentence){
  const details=el('details','','context-hint',answer);details.open=hint;
  el('summary','看英文例句','',details);
  const sentence=el('p','','',details);sentence.lang='en';
  markExample(sentence,c.sentence,c.word);
  details.ontoggle=()=>{
   if(!details.isConnected||hint===details.open)return;
   hint=details.open;if(hint)hintUsed=true;
   saveDraft();
  };
 }
}
let searchText='',report='',importDraft='',returnPage='词库';
let entryPosition=null;
function entryButton(word,list){
 const button=btn('',event=>{
  const row=event.currentTarget;
  entryPosition={word,top:row.getBoundingClientRect().top,index:[...list.children].indexOf(row)};
  returnPage=page;activeWord=word;expanded='';go('词条');
 },'entry-row',list);
 button.dataset.word=word;
 return button;
}
function library(){
 const focus=page==='重点词本', all=db.cards.filter(c=>!focus||db.stars[c.word]);
 const heading=el('div','','list-head');el('h1',page,'page-title',heading);el('small',all.length+' 词','',heading);if(focus&&all.length)btn(db.session?.category==='重点'?'继续重点练习':'单独练习重点词',()=>start('重点'),'primary');
 if(!focus)btn('拍照或粘贴加词',showWordPicker,'primary',heading);
 const searchLabel=el('label','搜索单词或释义','field-title');const input=el('input','','',searchLabel);input.type='search';input.setAttribute('aria-label','搜索单词或释义');input.value=searchText;
 const list=el('div','','word-list');
 const show=()=>{
  list.replaceChildren();const q=input.value.trim().toLowerCase();const words=all.filter(c=>c.word.includes(q)||senseRows(c).some(([,m])=>m.includes(q))||c.meaning.includes(q));
  for(const c of words){const b=entryButton(c.word,list);
   const l=el('span','','',b);el('b',c.word,'',l).lang='en';el('small',c.pos+' '+c.meaning,'',l);
   const dueDate=db.progress[c.word]?.due;el('small',dueDate?(due(c.word)?'待复习':dueDate.slice(5).replace('-','/')):'新词','',b);
  }
  if(!words.length)el('p',q?'没有匹配的单词':focus?'练习或查看词条时点「标为重点」，就能在这里单独复习。':'从数据页导入第一组单词。','muted',list);
 };input.oninput=()=>{searchText=input.value;show()};show();
}
function entry(c){
 btn('返回'+returnPage,()=>go(returnPage),'back');
 const spread=el('div','','entry-spread'), terms=el('section','','entry-terms',spread), usage=el('section','','entry-usage',spread);
 el('h1',c.word,'word',terms).lang='en';
 pronunciation(c.word,terms);
 el('strong',c.pos+' '+c.meaning,'solution',terms);
 el('h2',c.reading?'阅读义项':'常用中文义项','',terms);
 sensesList(senseRows(c),terms);
 if(c.glossReference)el('small','首个义项含词典释义参考译文','muted',terms);
 if(db.progress[c.word]?.due)el('p','下次复习　'+db.progress[c.word].due,'muted',terms);
 if(card(c.word))btn(db.stars[c.word]?'★ 已标重点':'☆ 标为重点',()=>toggleStar(c.word),'star',terms);
 else btn('加入待背',()=>{saveCatalogCards([c.word],false,examLevel);render();},'primary',terms);
 example(c,usage);
 if(c.sources?.length){
  const details=el('details','','',usage);el('summary','其他来源例句','',details);
  for(const item of c.sources){
   const sentence=el('p','','',details);sentence.lang='en';
   markExample(sentence,item.sentence,c.word);el('div',item.translation,'',details);
  }
 }
 if(c.collocations||card(c.word))el('h2','固定搭配','',usage);
 if(c.collocations)el('div',c.collocations,'pre',usage);
 if(card(c.word))btn(c.collocations?'编辑搭配':'添加搭配',()=>fieldEditor(c,'collocations','固定搭配'),'back',usage);
 showExamPhrases(c,usage);
}
function showExamPhrases(c,parent){
 if(!c.examPhrases)return;
 el('h3','真题词组片段','',parent);
 el('p',c.examPhrases,'pre',parent);
 el('small','按原文相邻词筛选，中文为参考译法。','muted',parent);
}
const textFields=['sentence','translation','synonyms','root','collocations','note'];
function lines(raw){
 const v=raw.trim();if(!v)return [];
 if(v.startsWith('[')){const rows=JSON.parse(v);return rows.map(x=>typeof x==='string'?{word:x}:x);}
 return v.split(/[\n,，;；\s]+/).filter(Boolean).map(word=>({word}));
}
async function dictionary(){
 if(Object.keys(lex).length)return;
 const embedded=document.querySelector('#offline-words');
  const found=embedded?JSON.parse(embedded.textContent):await (async()=>{const response=await fetch('./lexicon.json');if(!response.ok)throw Error('词典暂未载入');return response.json()})();
 lex=found;
}
const examPdfBase='https://github.com/CHNragdoll/anki-pipeline/releases/download/english-exams/';
let catalog,catalogLoading,examGroup='综合',examLevel='障碍',examQuery='',examPage=0;
const examRankings=level=>level==='障碍'?catalog.readingBank.rankings:level==='进阶'?catalog.advancedRankings:catalog.rankings;
let reference,referenceLoading;
function loadReference(){
 if(reference)return Promise.resolve(reference);
 return referenceLoading??=(async()=>{
  const embedded=document.querySelector('#offline-reference');
  const data=embedded?JSON.parse(embedded.textContent):await fetch('./reference.json').then(response=>{
   if(!response.ok)throw Error('扩展词库暂未载入');
   return response.json();
  });
  reference={...data,exam:new Set(data.exam),seen:new Set(data.seen)};
  return reference;
 })().finally(()=>{referenceLoading=null;});
}
function examLabel(word){
 if(Object.hasOwn(catalog.readingBank.cards,word))return '阅读障碍词';
 if(reference?.seen.has(word))return '真题阅读';
 if(reference?.exam.has(word)||Object.hasOwn(catalog.cards,word))return '考研词';
 return '';
}
function importLemma(form){
 const root=catalog?.aliases[form]||reference?.aliases[form];
 return root&&safeWord(root)&&catalogCard(root)?root:form;
}
function extractWords(text,confidence,known){
 const stopped=new Set(catalog.stop),words=new Map(),unmatched=new Set(),duplicates=new Set();
 const normalized=text.normalize('NFKC').toLowerCase().replace(/[’‘]/g,"'").replace(/[\u2010\u2011]/g,'-')
  .replace(/\u00ad/g,'').replace(/([a-z]+)-[ \t]*\r?\n\s*([a-z]+)/g,(_,left,right)=>{
   const compound=left+'-'+right;
   return catalogCard(importLemma(compound))?compound:left+right;
  });
 for(const [raw] of normalized.matchAll(/[a-z0-9]+(?:['-][a-z0-9]+)*/g)){
  const form=raw.replace(/'s$/,'');
  if(form.length<2||!safeWord(form)||stopped.has(form)||/n't$|'(ll|ve|d|re|m)$/.test(form))continue;
  const word=importLemma(form);
  if(stopped.has(word))continue;
  if(known.has(word)){duplicates.add(word);continue;}
  const entry=catalogCard(word);
  if(!entry){unmatched.add(form);continue;}
  const review=(confidence?.get(raw)??100)<60;
  if(!words.has(word)||!review)words.set(word,{...entry,review});
 }
 const priority=c=>c.review?0:c.reading?4:reference?.seen.has(c.word)?3:examLabel(c.word)?2:1;
 const sorted=[...words.values()].sort((a,b)=>priority(b)-priority(a));
 return {sorted,unmatched,duplicates};
}
function loadCatalog(){
 if(catalog)return Promise.resolve(catalog);
 return catalogLoading??=(async()=>{
  const embedded=document.querySelector('#offline-exams');
  const [data]=await Promise.all([embedded?JSON.parse(embedded.textContent):(async()=>{
   const response=await fetch('./exam-catalog.json');
   if(!response.ok)throw Error('暂时读不到考研词库');
   return response.json();
  })(),dictionary()]);
  catalog=data;return data;
 })().finally(()=>{catalogLoading=null;});
}
function catalogCard(word,level){
 if(!catalog)return null;
 const reading=catalog.readingBank.cards[word];
 const obstacle=(!level||level==='障碍')&&reading&&Object.hasOwn(catalog.readingBank.cards,word);
 const resource=obstacle?reading:Object.hasOwn(catalog.cards,word)?catalog.cards[word]:{};
 const senses=resource.senses||lex[word]||catalog.senses[word]||reference?.entries[word];
 if(!validSenses(senses))return null;
 const [pos,meaning]=senses[0];
 return {...resource,word,pos,senses,...(obstacle?{reading:true}:{}),meaning:meaning.split(/[,，；]/).filter(Boolean).slice(0,2).join('，')};
}
function withReadingNotes(saved,prepared){
 if(!saved||!prepared?.reading)return prepared?.reading?prepared:saved||prepared;
 const result={...saved,...prepared};
 for(const key of textFields)if(saved.edited?.[key])result[key]=saved[key];
 if(prepared.sentence&&!prepared.translation&&!saved.edited?.translation)delete result.translation;
 if(prepared.sentence){
  result.exampleIds=prepared.exampleIds;
  result.translationSource=prepared.translationSource;
 }
 return result;
}
function saveCatalogCards(words,forPractice=false,level){
 const existing=new Map(db.cards.map(c=>[c.word,c]));
 let count=0;
 for(const word of words){
  const prepared=catalogCard(word,level);
  if(!prepared)continue;
  const saved=existing.get(word);
  if(!saved){db.cards.push(prepared);existing.set(word,prepared);count++;}
  else if(forPractice&&level!=='障碍'){
   for(const key of ['exam','synonyms','root','collocations','note']){
    if(!saved[key]&&!saved.edited?.[key]&&prepared[key])saved[key]=prepared[key];
   }
   if(!saved.sentence&&!saved.edited?.sentence){
    for(const key of ['sentence','translation','exampleSource'])if(prepared[key]&&!saved[key]&&!saved.edited?.[key])saved[key]=prepared[key];
   }
  }
 }
 if(count&&!forPractice)changed();
 return count;
}
async function beginExam(button,group,level){
 const label=button.textContent;
 const owner=db;
 button.disabled=true;button.textContent='正在读取词表…';
 try{
  await loadCatalog();
  if(!button.isConnected||owner!==db)return;
  if(hasExamPractice(level)){
   start('高频词',[],level);return;
  }
  const words=examRankings(level)[group].filter(([word])=>!db.progress[word]?.due).slice(0,10).map(([word])=>word);
  if(!words.length){button.textContent='这个范围的词已学完';return;}
  saveCatalogCards(words,true,level);
  start('高频词',words,level);
 }catch{
  button.disabled=false;button.textContent='重试读取词表';
 }finally{
  if(button.isConnected&&button.textContent==='正在读取词表…'){
   button.disabled=false;button.textContent=label;
  }
 }
}
function examLibrary(){
 el('h1','考研真题词库','page-title');
 const panel=el('section','','exam-panel');
 const summary=el('p','正在读取历年真题词表…','muted',panel);summary.setAttribute('role','status');
 const display=()=>{
  if(!panel.isConnected)return;
  panel.replaceChildren();
  const passages=Object.values(catalog.passages).reduce((sum,n)=>sum+n,0);
  el('p','2000–2026 年 · '+passages+' 篇阅读正文 · 每组 10 个词','muted',panel);
  const levels=el('div','','actions exam-levels',panel);levels.setAttribute('role','group');levels.setAttribute('aria-label','背诵单难度');
  const obstacle=btn('阅读障碍词',()=>selectLevel('障碍'),'',levels);
  const advanced=btn('进阶背诵单',()=>selectLevel('进阶'),'',levels);
  const basic=btn('初级背诵单',()=>selectLevel('初级'),'',levels);
  const controls=el('div','','exam-controls',panel);
  const groupLabel=el('label','试卷范围','field-title',controls);
  const group=el('select','','',groupLabel);
  const startButton=btn('开始背这一组',event=>beginExam(event.currentTarget,examGroup,examLevel),'primary',controls);
  const countLabel=el('p','','muted exam-count',panel);countLabel.setAttribute('role','status');
  const methodology=el('details','','exam-method',panel);el('summary','收录与排序依据','',methodology);
  el('p','统计 2000–2009 年统考及 2010–2026 年英语一、英语二阅读 Part A 正文。统考重复卷只计一次。初级保留原来的榜单，先按覆盖年份、再按总次数排序。','muted',methodology);
  el('p','阅读障碍词以日常语料中的低频程度和词长为依据，障碍分 ≥ 60 入选。排序分中，障碍分占 80%，真题出现次数占 20%，真题部分同时给单篇内的反复出现加权。每个词按优先级最高的词性计数。切换范围后保留原排序，次数按所选范围统计。','muted',methodology);
  el('p','进阶从考研词表中排除中考、高考、四级及 Oxford 常用词，并过滤通用语料中任一已知排名在前 4,000 的词。在两篇正文中出现，或在一篇中出现至少 3 次，即可入选。','muted',methodology);
  el('p','进阶优先级 = 总出现次数 + 单篇最高次数。分数相同时，单篇最高次数更多的词排在前面，再比较覆盖年份。切换试卷时，用所选卷的次数计算优先级。','muted',methodology);
  el('p','词库释义来自随站词典与 ECDICT，部分同义词和用法例句来自 Princeton WordNet。真题位置可在词条中打开。','muted',methodology);
  const tatoeba=el('a','Tatoeba 例句与译文许可（CC BY 2.0 FR）','',methodology);
  tatoeba.href='https://tatoeba.org/en/downloads';tatoeba.target='_blank';tatoeba.rel='noopener';
  const credits=el('a','开源来源与许可','',methodology);
  const embedded=document.querySelector('#offline-credits');
  credits.href=embedded?'data:text/plain;charset=utf-8,'+encodeURIComponent(JSON.parse(embedded.textContent)):'./software-licenses.txt';
  credits.download='页间词记-开源许可.txt';
  const searchLabel=el('label','筛选榜单','field-title',panel);
  const search=el('input','','',searchLabel);search.type='search';search.value=examQuery;
  const list=el('div','','word-list exam-list',panel);
  const pages=el('div','','actions exam-pages',panel);
  const previous=btn('上一页',()=>{examPage--;draw();list.scrollIntoView({block:'start'});},'',pages);
  const pageStatus=el('span','','muted',pages);pageStatus.setAttribute('aria-live','polite');
  const next=btn('下一页',()=>{examPage++;draw();list.scrollIntoView({block:'start'});},'',pages);
  const draw=()=>{
   list.replaceChildren();
   const q=examQuery.trim().toLowerCase();
   const ranking=examRankings(examLevel)[examGroup];
   const matches=q?ranking.filter(([word])=>word.includes(q)||catalogCard(word,examLevel)?.senses.some(([,m])=>m.includes(q))):ranking;
   const pageSize=60,last=Math.max(0,Math.ceil(matches.length/pageSize)-1);
   examPage=Math.max(0,Math.min(examPage,last));
   for(const [word,years,count,peak,priority] of matches.slice(examPage*pageSize,(examPage+1)*pageSize)){
    const c=catalogCard(word,examLevel);
    if(!c)continue;
    const button=entryButton(word,list);
    const words=el('span','','',button);el('b',word,'',words).lang='en';el('small',c.pos+' '+c.meaning,'',words);
    const frequency=el('small',years+' 年 · '+count+' 次','',button);
    if(peak)el('span','单篇最多 '+peak+' 次','exam-peak',frequency);
    if(examLevel==='障碍')el('span','排序分 '+priority.toFixed(1),'exam-peak',frequency);
   }
   countLabel.textContent=(examLevel==='障碍'?'阅读障碍词':examLevel)+' · '+examGroup+' · '+(q?'找到 '+matches.length+' / ':'')+ranking.length+' 词';
   if(!list.childElementCount)el('p','榜单中没有匹配的词','muted',list);
   pages.hidden=last===0;previous.disabled=examPage===0;next.disabled=examPage===last;
   pageStatus.textContent='第 '+(examPage+1)+' / '+(last+1)+' 页';
   const text=examLevel==='障碍'?'障碍词':examLevel+'词';
   startButton.textContent=hasExamPractice(examLevel)?'继续'+text+'练习':'开始背'+text;
   startButton.disabled=!ranking.length;
  };
  function selectLevel(level){
   if(examLevel!==level)examPage=0;
   examLevel=level;
   obstacle.setAttribute('aria-pressed',String(level==='障碍'));
   advanced.setAttribute('aria-pressed',String(level==='进阶'));
   basic.setAttribute('aria-pressed',String(level==='初级'));
   group.replaceChildren();
   const scopes=Object.keys(examRankings(level));
   for(const key of scopes){const option=el('option',key,'',group);option.value=key;}
   if(!scopes.includes(examGroup))examGroup='综合';
   group.value=examGroup;
   draw();
  }
  search.oninput=()=>{examQuery=search.value;examPage=0;draw();};
  group.onchange=()=>{examGroup=group.value;examPage=0;draw();};
  selectLevel(examLevel);
 };
 if(catalog)display();
 else loadCatalog().then(display,()=>{summary.textContent='暂时读不到真题词表';btn('重试',render,'',panel);});
}
function showWordPicker(){
 const owner=db;
 const dialog=el('dialog','','word-picker',document.body);
 const bar=el('div','','picker-bar',dialog);
 const heading=el('h2','批量加词','',bar);heading.id='word-picker-title';dialog.setAttribute('aria-labelledby',heading.id);
 btn('关闭',()=>dialog.close(),'',bar);
 const form=el('form','','',dialog);
 const photoRow=el('div','','picker-sources',form);
 const inputs=[];
 for(const [id,caption,capture] of [['picker-camera','拍照','environment'],['picker-photo','相册','']]){
  const input=el('input','','picker-file',photoRow);input.type='file';input.accept='image/*';input.id=id;
  if(capture)input.setAttribute('capture',capture);
  const pick=el('label',caption,'control',photoRow);pick.htmlFor=id;
  input.onchange=()=>{const file=input.files[0];input.value='';if(file)readWords(file);};
  inputs.push(input);
 }
 const clipboard=btn('剪贴板',()=>readWords('clipboard'),'control',photoRow);clipboard.id='picker-clipboard';inputs.push(clipboard);
 const icons=[
  'M4 6h3l2-3h6l2 3h3q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V8q0-2 2-2ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM3 17l5-5 4 4 5-6 4 4M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z',
  'M8 5H6q-2 0-2 2v13q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-2M10 2h4q2 0 2 2v2H8V4q0-2 2-2ZM8 12h8M8 16h5'
 ];
 photoRow.querySelectorAll('.control').forEach((control,i)=>{
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path=document.createElementNS(icon.namespaceURI,'path');path.setAttribute('d',icons[i]);
  icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');icon.append(path);control.prepend(icon);
 });
 const help=el('p','图片在本机识别。拍试卷时请尽量正对纸面，让英文占满画面。','muted',form);
 const status=el('p','','muted picker-status',form);status.setAttribute('role','status');
 const draft=el('details','','picker-draft',form);draft.open=true;
 el('summary','粘贴或编辑英文','',draft);
 const label=el('label','英文原文或单词列表','field-title',draft);
 const area=el('textarea','','',label);area.rows=4;area.maxLength=25000;
 const parse=btn('提取单词',()=>readWords(),'secondary',draft);
 const unmatchedBox=el('details','','picker-unmatched',form);unmatchedBox.hidden=true;
 const candidates=el('fieldset','','picker-candidates',form);candidates.hidden=true;
 const legend=el('legend','勾选不会的词','',candidates);legend.tabIndex=-1;
 const filters=el('div','','picker-filters',candidates);
 const allRow=el('label','','picker-all',filters);
 const all=el('input','','',allRow);all.type='checkbox';el('span','全选候选词','',allRow);
 const filterRow=el('label','','picker-all',filters);
 const onlyExam=el('input','','',filterRow);onlyExam.type='checkbox';
 const filterText=el('span','只看考研词','',filterRow);
 const results=el('div','','picker-results',candidates);
 const add=el('button','加入待背','primary',form);add.type='submit';add.hidden=true;add.disabled=true;
 const controller=new AbortController();
 let checkboxes=[],loading=false,confidence;
 const current=()=>dialog.open&&owner===db;
 const shown=()=>checkboxes.filter(box=>!box.parentElement.hidden&&!box.hasAttribute('data-review'));
 function updateSelection(){
  const selected=checkboxes.filter(box=>box.checked).length;
  const visible=shown(),visibleSelected=visible.filter(box=>box.checked).length;
  all.disabled=!visible.length;
  all.checked=visibleSelected>0&&visibleSelected===visible.length;
  all.indeterminate=visibleSelected>0&&!all.checked;
  add.disabled=!selected;add.textContent=selected?'加入待背（'+selected+'）':'加入待背';
 }
 all.onchange=()=>{for(const box of shown())box.checked=all.checked;updateSelection();};
 function filterCandidates(){
  for(const box of checkboxes)box.parentElement.hidden=onlyExam.checked&&!examLabel(box.value);
  updateSelection();
 }
 onlyExam.onchange=filterCandidates;
 async function readClipboard(){
  if(navigator.clipboard?.read){
   for(const item of await navigator.clipboard.read()){
    const image=item.types.find(type=>type.startsWith('image/'));
    if(image)return item.getType(image);
    if(item.types.includes('text/plain'))return (await item.getType('text/plain')).text();
   }
  }else if(navigator.clipboard?.readText)return navigator.clipboard.readText();
 }
 async function readWords(source){
  if(loading||!current())return;
  loading=area.readOnly=parse.disabled=candidates.disabled=add.disabled=true;
  inputs.forEach(control=>{control.disabled=true;});
  let scanning=false;
  try{
   if(source==='clipboard'){
    status.textContent='请允许粘贴文字或截图。';
    source=await readClipboard().catch(()=>null);
    if(!current())return;
    if(!source||(typeof source==='string'&&!source.trim())){
     status.textContent='未读到文字或图片。请长按输入框粘贴，或从相册选图。';
     draft.open=true;area.readOnly=false;area.focus();return;
    }
   }
   if(source){
    let text=source;
    if(typeof source!=='string'){
     scanning=true;status.textContent='正在加载识别组件…';
     const value=await readPhoto(source,controller.signal,message=>{if(current())status.textContent=message;});
     scanning=false;
     if(!current())return;
     if(!value.text.trim()){status.textContent='没有识别到英文。可换一张清晰图片，或直接粘贴原文。';return;}
     text=value.text;confidence=value.confidence;
    }else confidence=null;
    area.value=text.slice(0,area.maxLength);
   }
   candidates.hidden=add.hidden=unmatchedBox.hidden=true;status.textContent='正在匹配词库…';
   await Promise.all([loadCatalog(),loadReference().catch(()=>null)]);
   if(!current())return;
   const known=new Set(db.cards.map(c=>c.word));
   const {sorted,unmatched,duplicates}=extractWords(area.value,confidence,known);
   unmatchedBox.replaceChildren();unmatchedBox.open=false;unmatchedBox.hidden=!unmatched.size;
   if(unmatched.size){
    el('summary','查看未匹配的词（'+unmatched.size+'）','',unmatchedBox);
    el('p',[...unmatched].join(' · '),'',unmatchedBox);
   }
   results.replaceChildren();
   checkboxes=sorted.map(c=>{
    const row=el('label','','picker-choice',results);
    const box=el('input','','',row);box.type='checkbox';box.name='word';box.value=c.word;box.onchange=updateSelection;
    if(c.review)box.dataset.review='';
    const text=el('span','','',row);el('strong',c.word,'',text).lang='en';
    const tag=c.review?'请核对':examLabel(c.word);
    if(tag)el('span',tag,'picker-tag',text);
    el('small',(c.pos==='—'?'':c.pos+' ')+c.meaning,'',text);
    return box;
   });
   candidates.hidden=add.hidden=!checkboxes.length;help.hidden=!!checkboxes.length;
   const examCount=sorted.filter(c=>examLabel(c.word)).length;
   const reviewCount=sorted.filter(c=>c.review).length;
   allRow.lastElementChild.textContent=reviewCount?'全选清晰词':'全选候选词';
   filterRow.hidden=!examCount||examCount===sorted.length;
   filterText.textContent='只看考研词（'+examCount+'）';
   onlyExam.checked=false;results.scrollTop=0;
   filterCandidates();
   status.textContent=(sorted.length?'找到 '+sorted.length+' 个可添加词。':'这段内容没有查到新词。')+
    (duplicates.size?' 已略过 '+duplicates.size+' 个已在词库中的词。':'')+
    (reviewCount?' 其中 '+reviewCount+' 个需核对，请单独勾选。':'')+
    (!reference?' 扩展词库未能加载，请重试。':'');
   draft.open=!sorted.length;
   if(sorted.length)legend.focus({preventScroll:true});
  }catch(error){
   if(current())status.textContent=scanning?(error.message||'照片识别失败，可换图或粘贴原文。'):'考研词库暂未加载，可点「提取单词」重试。';
  }finally{
   loading=area.readOnly=parse.disabled=candidates.disabled=false;
   inputs.forEach(control=>{control.disabled=false;});updateSelection();
  }
 }
 dialog.onpaste=event=>{
  const image=Array.from(event.clipboardData?.files||[]).find(file=>file.type.startsWith('image/'));
  if(image){event.preventDefault();readWords(image);}
 };
 area.oninput=()=>{if(!area.value)confidence=null;candidates.hidden=add.hidden=unmatchedBox.hidden=true;status.textContent='';};
 form.onsubmit=event=>{
  event.preventDefault();
  if(!current()||loading||add.hidden||add.disabled)return;
  const count=saveCatalogCards(checkboxes.filter(box=>box.checked).map(box=>box.value));
  dialog.close();render();syncLabel.textContent='已加入 '+count+' 个词';
 };
 dialog.onclose=()=>{controller.abort();dialog.remove();};
 dialog.showModal();
}
async function importWords(raw){
 const rows=lines(raw);if(!rows.length)throw Error('请输入单词');
 await Promise.all([loadCatalog().catch(()=>dictionary()),loadReference().catch(()=>null)]);let added=0,updated=0;const omitted=[];let done=0;
 for(const item of rows){
  const form=String(item?.word||'').trim().toLowerCase();if(!safeWord(form)){omitted.push(form||'空词条');continue;}
  const w=Object.keys(item).length===1&&!card(form)&&!catalogCard(form)?importLemma(form):form;
  const existing=card(w);
  const prepared=catalog?catalogCard(w):null;
  const senses=validSenses(item.senses)?item.senses:existing?.senses||prepared?.senses||lex[w]||reference?.entries[w];
  const m=typeof item.meaning==='string'?item.meaning.trim():'';
  const p=typeof item.pos==='string'?item.pos.trim():'';
  if(!senses?.length&&!(m&&p)){omitted.push(w);continue;}
  const supplied=Object.fromEntries(textFields.map(k=>[k,typeof item[k]==='string'?item[k].trim():'']));
  let changedCard=false;
  const c=existing||{word:w,pos:p||senses[0][0],meaning:m||(senses[0][1].split(/[,，；]/).filter(Boolean).slice(0,2).join('，')),senses:senses||[[p,m]]};
  let extra=prepared||{};
  if(hosted&&!localOnly&&!prepared&&['synonyms','root','sentence','collocations'].some(k=>!c[k]&&!supplied[k])){
   try{const r=await fetch('/api/word/'+encodeURIComponent(w),{headers:accountHeaders(),signal:AbortSignal.timeout(11000)});if(r.ok)extra=await r.json();}catch{}
  }
  if(supplied.sentence&&existing?.sentence&&existing.sentence!==supplied.sentence&&item.source==='photo'&&!c.edited?.sentence&&!c.edited?.translation){
    c.sources??=[];if(!c.sources.some(x=>x.sentence===c.sentence))c.sources.push({sentence:c.sentence,translation:c.translation||''});
    c.sentence=supplied.sentence;c.translation=supplied.translation;
    delete c.exampleSource;delete c.exampleIds;delete c.translationSource;changedCard=true;
  }else if(supplied.sentence&&existing?.sentence&&existing.sentence!==supplied.sentence){
    c.sources??=[];if(!c.sources.some(x=>x.sentence===supplied.sentence)){c.sources.push({sentence:supplied.sentence,translation:supplied.translation});changedCard=true;}
    supplied.translation='';
  }
  for(const k of textFields){const value=supplied[k]||(k==='translation'&&(supplied.sentence||existing?.sentence)&&extra.sentence!==(supplied.sentence||existing?.sentence)?'':extra[k]);if(!c[k]&&value){c[k]=value;changedCard=true;}}
  if(!existing){
   for(const k of ['exam','examPhrases','reading'])if(prepared?.[k])c[k]=prepared[k];
   if(c.sentence&&c.sentence===prepared?.sentence){
    for(const k of ['exampleSource','exampleIds','translationSource'])if(prepared[k])c[k]=prepared[k];
   }
   db.cards.push(c);added++;
  }else if(changedCard)updated++;
  done++;const status=document.querySelector('#import-status');if(status)status.textContent='已处理 '+done+' / '+rows.length;
 }
 if(added||updated)changed();
 return '新增 '+added+' 词，补充 '+updated+' 词'+(omitted.length?'。未收录或缺少词性释义：'+omitted.join('、'):'。');
}
function download(data){
 const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
 const a=el('a','','',document.body);a.href=url;a.download='页间词记-'+day()+'.json';a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function validDb(v){
 if(v?.version!==1||!Array.isArray(v.cards)||!v.cards.every(c=>safeWord(c?.word)&&typeof c.pos==='string'&&typeof c.meaning==='string'&&validSenses(c.senses)))return false;
 const words=new Set(v.cards.map(c=>c.word));if(words.size!==v.cards.length)return false;
 if(!v.progress||!v.stars||!Object.entries(v.progress).every(([w,p])=>words.has(w)&&Number.isInteger(p?.level)&&p.level>=0&&p.level<gaps.length&&/^\d{4}-\d{2}-\d{2}$/.test(p.due)))return false;
 if(v.parked!==undefined&&!Array.isArray(v.parked))return false;
 return [v.session,v.paused,...(v.parked||[])].every(s=>!s||(['复习','新词','重点','高频词'].includes(s.category)&&['learn','spell'].includes(s.mode)&&[s.words,s.queue,s.spellWords??s.words].every(a=>Array.isArray(a)&&a.every(w=>words.has(w)))&&Array.isArray(s.history)&&s.streak&&s.weak&&s.attempts));
}
function fileInput(parent,label,accept,onRead){
 const l=el('label',label,'file-label',parent);const f=el('input','','',l);f.type='file';f.accept=accept;
 f.onchange=async()=>{const file=f.files[0];if(!file)return;try{await onRead(await file.text());}catch(e){report=e.message;render();}f.value='';};
}
function dataView(){
 el('h1','数据','page-title');
 const grid=el('div','','data-spread'), imports=el('section','','',grid), backups=el('section','','',grid);
 el('h2','导入单词','data-heading',imports);
 btn('拍照或粘贴加词',showWordPicker,'primary',imports);
 const wordLabel=el('label','每行一个英文单词','field-title',imports);const input=el('textarea','','',wordLabel);input.rows=3;input.setAttribute('aria-label','待导入的单词');input.value=importDraft;input.oninput=()=>{importDraft=input.value;};
 fileInput(imports,'读取词表文件','.txt,.json',async raw=>{if(importing)return;importDraft=raw;report='已读取词表，请点导入';render();});
 btn(importing?'正在导入':'导入词表',async()=>{if(importing)return;importing=true;render();try{report=await importWords(importDraft);importDraft='';}catch(e){report=e.message;}finally{importing=false;render();}},'primary',imports).disabled=importing;
 const status=el('div',report,'muted',imports);status.id='import-status';status.setAttribute('role','status');
 el('p','支持 TXT 单词列表和 JSON 词条。','help',imports);
 el('h2','学习备份','data-heading',backups);btn('导出完整备份',()=>download(db),'',backups);
 fileInput(backups,'恢复 JSON 备份','.json',async raw=>{
  const v=JSON.parse(raw);if(!validDb(v))throw Error('备份格式不匹配');
  if(!confirm('用备份中的 '+v.cards.length+' 个单词和进度替换当前数据？'))return;
  try{localStorage.setItem(cacheKey+'.safety',JSON.stringify(db));}
  catch{throw Error('无法保存恢复前备份，请先导出完整备份');}
  db=v;resetView();resumeDraft();changed();report='备份已恢复';render();
 });
 if(window.YejianOffline){
  el('h2','离线学习','data-heading',backups);
  window.YejianOffline.mount(backups);
  el('p','点上方状态查看主屏幕安装方法。清理网站数据前，请导出完整备份。','help',backups);
  if(account){
   const row=el('label','','picker-all',backups);
   const check=el('input','','',row);check.type='checkbox';check.checked=offlineAccount()?.id===account.id;
   el('span','允许此设备断网时打开我的账号进度','',row);
   check.onchange=()=>{
    if(!check.checked){forgetOfflineAccount();return;}
    try{
     cache();if(storageError)throw Error();
     localStorage.setItem(offlineKey,JSON.stringify({id:account.id,provider:account.provider,name:'本机离线账号'}));
    }catch{check.checked=false;syncLabel.textContent='未能保存离线设置';}
   };
   el('p','仅在个人设备上开启。退出账号时会关闭，离线答题会在联网后同步。','help',backups);
  }
 }
 if(hosted&&!guest){
  const accountRow=el('div','','account-row',backups);
  if(account?.name||account?.email)el('p',account.name||account.email,'muted',accountRow);
  signOutLink(accountRow);
  btn('重新同步',async()=>{if(!busy){await connect();render();}},'',backups);
  btn('查看云端历史备份',async()=>{
   const list=document.querySelector('#cloud-backups');list.replaceChildren();
   try{const r=await fetch('/api/backups',{headers:accountHeaders(),cache:'no-store'});if(!r.ok)throw Error();const dates=await r.json();
    if(!dates.length)el('p','暂无历史备份','muted',list);
    for(const date of dates)btn('下载 '+date+' 备份',async()=>{
     try{const r=await fetch('/api/backups?date='+encodeURIComponent(date),{headers:accountHeaders(),cache:'no-store'});if(!r.ok)throw Error();const v=await r.json();if(!validDb(v))throw Error();download(v);}
     catch{report='备份读取失败';render();}
    },'',list);
   }catch{list.textContent='云端备份暂不可用';}
  },'',backups);el('div','','',backups).id='cloud-backups';
 }else{
  el('p','更换浏览器或改用网页版时，可以导出进度，再在数据页恢复。','help',backups);
  if(!guest&&!staticApp){const online=el('a','打开网页版','control',backups);online.href=siteUrl;online.target='_blank';online.rel='noopener';}
 }
 if(conflict){
  btn('保留本机备份并读取云端',async()=>{
   try{const r=await fetch('/api/data',{headers:accountHeaders(),cache:'no-store'});if(!r.ok)throw Error();const v=await r.json();if(!validDb(v.data))throw Error();
    localStorage.setItem(cacheKey+'.safety',JSON.stringify(db));db=v.data;rev=v.rev;dirty=false;conflict=false;localOnly=false;ready=true;resetView();resumeDraft();cache();syncLabel.textContent='云端已同步';report='本机旧版可在下方导出';render();
   }catch{report='读取失败，当前数据已保留';render();}
  },'',backups);
 }
 try{const prior=localStorage.getItem(cacheKey+'.safety');if(prior)btn('导出覆盖前的本机备份',()=>download(JSON.parse(prior)),'',backups);}catch{}
}
if(!hosted){
 if(mergePublished()||migrated){dirty=true;cache();}
 resumeDraft();
}
globalThis.speechSynthesis?.getVoices();
render();dictionary().then(()=>{
 const session=db.session,word=session?.queue[0];
 if(expanded==='synonyms'||(page==='练习'&&word&&!reveal&&!picked&&question(session,word)==='选择词义'))render();
}).catch(()=>{});
connect();
