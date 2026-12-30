'use strict';

const motionAllowed=()=>matchMedia('(prefers-reduced-motion: no-preference)').matches;
const scheme=document.querySelector('meta[name="color-scheme"]');
const systemTheme=matchMedia('(prefers-color-scheme: dark)');
const themeToggle=document.querySelector('#theme-toggle');
const root=document.documentElement;
let activeTransition;

function transitionView(kind,update,effect,direction){
 activeTransition?.skipTransition();
 if(!document.startViewTransition||!motionAllowed()){update();return;}
 root.dataset.transition=kind;
 if(effect)root.dataset.transitionEffect=effect;else delete root.dataset.transitionEffect;
 if(direction)root.dataset.transitionDirection=direction;else delete root.dataset.transitionDirection;
 const supportsTypes=CSS.supports('selector(:active-view-transition-type(forward))');
 const transition=document.startViewTransition(supportsTypes?{update,types:[kind,effect,direction].filter(Boolean)}:update);
 activeTransition=transition;
 const clear=()=>{
  if(activeTransition!==transition)return;
  delete root.dataset.transition;
  delete root.dataset.transitionEffect;
  delete root.dataset.transitionDirection;
  activeTransition=null;
 };
 transition.ready.catch(()=>{});
 transition.finished.then(clear,clear);
}

function darkTheme(){
 return scheme.content==='dark'||(scheme.content!=='light'&&systemTheme.matches);
}
function updateThemeSwitch(){
 const dark=darkTheme();
 themeToggle.setAttribute('aria-checked',String(dark));
 themeToggle.title=dark?'切换到浅色':'切换到深色';
}
themeToggle.onclick=()=>{
 const target=darkTheme()?'light':'dark';
 const followSystem=(target==='dark')===systemTheme.matches;
 const rect=themeToggle.getBoundingClientRect(),x=rect.x+rect.width/2,y=rect.y+rect.height/2;
 const radius=Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y));
 root.style.setProperty('--theme-origin',x+'px '+y+'px');
 root.style.setProperty('--theme-radius',radius+'px');
 transitionView('theme',()=>{
  scheme.content=followSystem?'light dark':target;
  try {
   if(followSystem)localStorage.removeItem('yejian.theme');
   else localStorage.setItem('yejian.theme',target);
  }catch{}
  updateThemeSwitch();
 });
};
systemTheme.addEventListener('change',updateThemeSwitch);
window.addEventListener('storage',event=>{
 if(event.key!==null&&event.key!=='yejian.theme')return;
 const value=event.newValue;
 scheme.content=value==='dark'||value==='light'?value:'light dark';
 updateThemeSwitch();
});
updateThemeSwitch();

function contourField(stage,canvas){
 const ctx=canvas.getContext('2d');
 if(!ctx)return ()=>{};
 const step=12,spacing=.075,first=-.50,levelCount=30;
 const pointer={x:0,y:0,strength:0};
 let width,height,cols,rows,base,values,hover=false,ripple,raf=0;
 const requestDraw=()=>{if(!raf)raf=requestAnimationFrame(draw);};
 const resize=()=>{
  width=stage.clientWidth;height=stage.clientHeight;
  const ratio=Math.min(devicePixelRatio||1,2);
  canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
  ctx.setTransform(ratio,0,0,ratio,0,0);
  cols=Math.ceil(width/step)+1;rows=Math.ceil(height/step)+1;
  base=new Float32Array(cols*rows);values=new Float32Array(base.length);
  const scale=Math.min(width*.92,height*.84)||1;
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
   const x=(c*step-width*.48)/scale,y=(r*step-height*.52)/scale;
   base[r*cols+c]=1.45*Math.exp(-((x+.64)**2*2.6+(y+.46)**2*3.3))
    +1.2*Math.exp(-((x-.67)**2*2.2+(y-.43)**2*3.9))
    +.23*Math.sin(x*5.3+y*3.6)+.15*Math.cos(y*8-x*3);
  }
  requestDraw();
 };
 function draw(now){
  raf=0;
  const allowMotion=motionAllowed();
  const target=hover&&allowMotion?1:0;
  pointer.strength=allowMotion?pointer.strength+(target-pointer.strength)*.22:0;
  if(Math.abs(target-pointer.strength)<.01)pointer.strength=target;
  const age=ripple?(now-ripple.at)/830:1;
  if(age>=1||!allowMotion)ripple=null;
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
   const x=c*step,y=r*step,i=r*cols+c;
   let uplift=0;
   if(pointer.strength)uplift=.45*pointer.strength*Math.exp(-((x-pointer.x)**2+(y-pointer.y)**2)/22500);
   if(ripple){
    const distance=Math.hypot(x-ripple.x,y-ripple.y)-age*330;
    uplift+=.42*(1-age)*Math.exp(-(distance**2)/850);
   }
   values[i]=base[i]+uplift;
  }
  const paths=Array.from({length:levelCount},()=>new Path2D());
  for(let r=0;r<rows-1;r++)for(let c=0;c<cols-1;c++){
   const i=r*cols+c,x=c*step,y=r*step;
   const a=values[i],b=values[i+1],d=values[i+cols],e=values[i+cols+1];
   const start=Math.max(0,Math.ceil((Math.min(a,b,d,e)-first)/spacing));
   const end=Math.min(levelCount-1,Math.floor((Math.max(a,b,d,e)-first)/spacing));
   for(let level=start;level<=end;level++){
    const value=first+level*spacing,path=paths[level];
    let pending=false;
    const cross=(v,w,px,py,dx,dy)=>{
     if((v>=value)===(w>=value))return;
     const t=(value-v)/(w-v);
     if(pending)path.lineTo(px+dx*t,py+dy*t);
     else path.moveTo(px+dx*t,py+dy*t);
     pending=!pending;
    };
    cross(a,b,x,y,step,0);cross(b,e,x+step,y,0,step);
    cross(e,d,x+step,y+step,-step,0);cross(d,a,x,y+step,0,-step);
   }
  }
  ctx.clearRect(0,0,width,height);
  paths.forEach((path,i)=>{
   ctx.strokeStyle=i%5===0?'rgba(173,176,220,.46)':'rgba(150,154,195,.25)';
   ctx.lineWidth=i%5===0?1.22:.83;
   ctx.stroke(path);
  });
  if(pointer.strength!==target||ripple)requestDraw();
 }
 const locate=event=>{
  const rect=stage.getBoundingClientRect();
  return {x:event.clientX-rect.left,y:event.clientY-rect.top};
 };
 stage.onpointermove=event=>{
  if(event.pointerType==='touch'||!motionAllowed())return;
  Object.assign(pointer,locate(event));hover=true;
  requestDraw();
 };
 stage.onpointerleave=()=>{hover=false;requestDraw();};
 stage.onpointerdown=event=>{
  if(event.target.closest('button')||!motionAllowed())return;
  ripple={...locate(event),at:performance.now()};requestDraw();
 };
 const observer=new ResizeObserver(resize);
 observer.observe(stage);
 resize();
 return ()=>{observer.disconnect();cancelAnimationFrame(raf);};
}

function watchPointer(scope,watcher){
 const track=event=>{
  if(event.pointerType==='touch'||!motionAllowed())return;
  const rect=watcher.getBoundingClientRect();
  const dx=event.clientX-rect.x-rect.width/2,dy=event.clientY-rect.y-rect.height/2;
  watcher.style.setProperty('--look-x',8*Math.tanh(dx/145)+'px');
  watcher.style.setProperty('--look-y',6*Math.tanh(dy/110)+'px');
 };
 const rest=()=>{
  watcher.style.removeProperty('--look-x');watcher.style.removeProperty('--look-y');
 };
 scope.addEventListener('pointermove',track);
 scope.addEventListener('pointerleave',rest);
 return ()=>{
  scope.removeEventListener('pointermove',track);
  scope.removeEventListener('pointerleave',rest);
 };
}

function markExample(line,sentence,word){
 if(typeof sentence!=='string')return;
 const forms=new Set([word,word+'s',word+'es']);
 if(/[^aeiou]y$/.test(word)){
  forms.add(word.slice(0,-1)+'ies');
  forms.add(word.slice(0,-1)+'ied');
 }
 if(/e$/.test(word)){
  forms.add(word+'d');
  forms.add(word.slice(0,-1)+'ing');
 }else{
  forms.add(word+'ed');
  forms.add(word+'ing');
 }
 const normalize=text=>text.toLowerCase().replaceAll('’',"'");
 let end=0;
 for(const term of sentence.matchAll(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)){
  const text=normalize(term[0]);
  if(!forms.has(text)&&!forms.has(text.replace(/'s$/,'')))continue;
  line.append(sentence.slice(end,term.index));
  const mark=document.createElement('mark');
  mark.className='ink-highlight';mark.textContent=term[0];line.append(mark);
  end=term.index+term[0].length;
 }
 line.append(sentence.slice(end));
}
