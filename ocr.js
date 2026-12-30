const ocrFiles=['ocr-client.js','ocr-worker.js','ocr-core.js','eng.traineddata.gz'];
let ocrClient;

// Estimate the paper shade locally so that a shadow isn't mistaken for ink.
async function preparePrint(bitmap,signal){
 const canvas=document.createElement('canvas');
 const {width:w,height:h}=bitmap;
 const scale=Math.min(3,Math.max(1,1400/Math.max(w,h)),3000/Math.max(w,h),Math.sqrt(5200000/(w*h)));
 const width=canvas.width=Math.max(1,Math.round(w*scale));
 const height=canvas.height=Math.max(1,Math.round(h*scale));
 const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
 ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
 ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap,0,0,width,height);
 const pixels=ctx.getImageData(0,0,width,height);
 const paper=document.createElement('canvas');
 paper.width=Math.ceil(width/36);paper.height=Math.ceil(height/36);
 const small=paper.getContext('2d',{alpha:false});
 small.imageSmoothingQuality='high';small.drawImage(canvas,0,0,paper.width,paper.height);
 ctx.drawImage(paper,0,0,width,height);
 const shade=ctx.getImageData(0,0,width,height).data,ink=pixels.data;
 for(let i=0;i<ink.length;i+=4){
  if(i && i%4000000===0){
   await (globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0)));
   signal.throwIfAborted();
  }
  const gray=ink[i]+2*ink[i+1]+ink[i+2];
  const background=shade[i]+2*shade[i+1]+shade[i+2];
  ink[i]=ink[i+1]=ink[i+2]=267*gray/Math.max(100,background);
 }
 ctx.putImageData(pixels,0,0);
 return canvas;
}

// AUTO can miss whole paragraphs on a steep tilt. Find the rotation that
// concentrates dark pixels into horizontal lines before the second pass.
function straightenPrint(canvas){
 const {width,height}=canvas;
 const data=canvas.getContext('2d').getImageData(0,0,width,height).data;
 const step=Math.max(1,Math.floor(Math.sqrt(width*height/160000)));
 const dots=[];
 for(let y=0;y<height;y+=step)for(let x=0;x<width;x+=step){
  if(data[4*(y*width+x)]<130)dots.push(x,y);
 }
 if(dots.length<100)return canvas;
 const rows=new Uint32Array(height+width+2);
 function score(angle){
  const slope=Math.tan(angle*Math.PI/180);
  rows.fill(0);
  let total=0;
  for(let i=0;i<dots.length;i+=2){
   const y=Math.round(dots[i+1]+(width/2-dots[i])*slope);
   const row=Math.floor((y+width/2)/step);
   total+=2*rows[row]+1;rows[row]++;
  }
  return total;
 }
 const flat=score(0);
 let best=flat,tilt=0;
 for(let angle=-15;angle<=15;angle+=.5){
  const value=score(angle);
  if(value>best){best=value;tilt=angle;}
 }
 if(best<flat*1.1)return canvas;
 const rotated=document.createElement('canvas'),angle=-tilt*Math.PI/180;
 const c=Math.cos(angle),s=Math.abs(Math.sin(angle));
 rotated.width=Math.ceil(width*c+height*s)+24;rotated.height=Math.ceil(height*c+width*s)+24;
 const ctx=rotated.getContext('2d',{alpha:false});
 ctx.fillStyle='#fff';ctx.fillRect(0,0,rotated.width,rotated.height);
 ctx.translate(rotated.width/2,rotated.height/2);ctx.rotate(angle);
 ctx.drawImage(canvas,-width/2,-height/2);
 return rotated;
}

async function readPhoto(file,signal,report){
 if(file.size>20*1024*1024)throw Error('图片超过 20 MB，请裁剪或压缩后重试。');
 let bitmap;
 try{bitmap=await createImageBitmap(file);}
 catch{throw Error('这张图片无法打开，请选用 JPG、PNG 或 WebP 图片。');}
 let canvas;
 try{
  signal.throwIfAborted();
  report('正在校正试卷亮度和清晰度…');
  canvas=await preparePrint(bitmap,signal);
 }finally{bitmap.close();}
 const embed=document.querySelector('#offline-ocr');
 const files=embed?JSON.parse(embed.textContent):null;
 const urls=[];
 const decode=name=>Uint8Array.fromBase64?Uint8Array.fromBase64(files[name]):Uint8Array.from(atob(files[name]),character=>character.charCodeAt(0));
 const objectUrl=(chunks,type)=>{
  const url=URL.createObjectURL(new Blob(chunks,{type}));
  urls.push(url);return url;
 };
 const scriptUrl=name=>{
  if(!files)return new URL(name,document.baseURI).href;
  return objectUrl([decode(name)],'text/javascript');
 };
 let worker,rejectRun,timeout,closed=false;
 const interrupted=new Promise((_,reject)=>{rejectRun=reject;});
 const stop=()=>rejectRun(signal.reason);
 signal.addEventListener('abort',stop,{once:true});
 try{
  signal.throwIfAborted();
  ocrClient??=new Promise((resolve,reject)=>{
   const script=document.createElement('script');
   script.onload=()=>{script.remove();resolve(window.Tesseract);};
   script.onerror=()=>{script.remove();ocrClient=null;reject(Error('识别组件加载失败，请重试。'));};
   script.src=scriptUrl(ocrFiles[0]);document.head.append(script);
  });
  timeout=setTimeout(()=>rejectRun(Error('Recognition timed out')),45000);
  const result=await Promise.race([interrupted,(async()=>{
   const Tesseract=await ocrClient;
   if(closed)return;
   // The scalar LSTM core also runs on older browsers without SIMD support.
   const core=files?null:scriptUrl(ocrFiles[2]);
   const localBase=files?new URL('.',location.href).href.replace(/\/$/,''):null;
   // The offline worker serves its model from the HTML's embedded bytes.
   const route=localBase?JSON.stringify(localBase+'/'+ocrFiles[3]):'';
   const model=files?JSON.stringify('data:application/gzip;base64,'+files[ocrFiles[3]]):'';
   const prefix=files?'const embeddedFetch=globalThis.fetch;globalThis.fetch=(url,...args)=>embeddedFetch(url==='+route+'?'+model+':url,...args);\n':'';
   const workerPath=files?objectUrl([prefix,decode(ocrFiles[2]),'\n',decode(ocrFiles[1])],'text/javascript'):scriptUrl(ocrFiles[1]);
   worker=await Tesseract.createWorker('eng',Tesseract.OEM.LSTM_ONLY,{
    corePath:core,workerPath,workerBlobURL:false,langPath:localBase||new URL('.',document.baseURI).href.replace(/\/$/,''),
    cacheMethod:files?'none':undefined,errorHandler:rejectRun,
    logger:message=>{
     if(message.status==='recognizing text')report('正在识别英文 · '+Math.round(message.progress*100)+'%');
    }
   });
   if(closed){await worker.terminate();return;}
   await worker.setParameters({tessedit_pageseg_mode:Tesseract.PSM.AUTO});
   const output={text:true,tsv:true};
   const first=await worker.recognize(canvas,{rotateAuto:true},output);
   if(closed||(first.data.confidence>=70&&/[a-z]{2}/i.test(first.data.text)))return first;
   report('正在校正倾斜并重新识别…');
   const aligned=straightenPrint(canvas);
   const mode=aligned.width>aligned.height*9?Tesseract.PSM.SINGLE_LINE:Tesseract.PSM.SINGLE_BLOCK;
   await worker.setParameters({tessedit_pageseg_mode:mode});
   const retry=await worker.recognize(aligned,{},output);
   return (retry.data.confidence>first.data.confidence||!first.data.text.trim())?retry:first;
  })()]);
  const {data}=result;
  const confidence=new Map();
  for(const row of data.tsv.split('\n')){
   const fields=row.split('\t');
   if(fields[0]!=='5')continue;
   const word=fields[11]?.normalize('NFKC').toLowerCase().replace(/’/g,"'").match(/[a-z]+(?:['-][a-z]+)*/)?.[0];
   if(word)confidence.set(word,Math.max(confidence.get(word)||0,Number(fields[10])));
  }
  return {text:data.text.normalize('NFKC'),confidence};
 }catch(error){
  if(signal.aborted)throw error;
  throw Error('照片识别失败，可换一张清晰照片或粘贴原文。');
 }finally{
  closed=true;clearTimeout(timeout);
  signal.removeEventListener('abort',stop);
  await worker?.terminate();
  for(const url of urls)URL.revokeObjectURL(url);
 }
}
