const localExamPdfs=new Map(),examTextCache=new Map();
let examReader;

function loadPdfReader(){
 return examReader??=(async()=>{
  const embedded=document.querySelector('#offline-pdf');
  const files=embedded?JSON.parse(embedded.textContent):null;
  const moduleUrl=name=>{
   if(!files)return new URL(name,document.baseURI).href;
   const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(files[name]):Uint8Array.from(atob(files[name]),c=>c.charCodeAt(0));
   return URL.createObjectURL(new Blob([bytes],{type:'text/javascript'}));
  };
  const path=moduleUrl('exam-reader.mjs');
  try{
   const pdf=await import(path);
   pdf.GlobalWorkerOptions.workerSrc=moduleUrl('exam-reader-worker.mjs');
   return pdf;
  }finally{
   if(files)URL.revokeObjectURL(path);
  }
 })().catch(error=>{examReader=null;throw error;});
}

async function openExamPdf(file){
 if(file.size>65*1024*1024)throw Error('请选择下载的英语一或英语二真题试卷 PDF。');
 const [catalog,pdf,bytes]=await Promise.all([loadCatalog(),loadPdfReader(),file.arrayBuffer()]);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 const series=catalog.pdfSha256.indexOf(digest)+1;
 if(!series)throw Error('这份 PDF 和词表使用的版本不同。请选原文链接中的英语一或英语二题卷。');
 if(!localExamPdfs.has(series)){
  localExamPdfs.set(series,await pdf.getDocument({
   data:new Uint8Array(bytes),isEvalSupported:false,disableFontFace:true,useSystemFonts:false,enableXfa:false
  }).promise);
 }
 return series;
}

async function examQuote({series,pdfPage,term,forms}){
 const pdf=localExamPdfs.get(series);
 if(!pdf)return '';
 const key=series+':'+pdfPage;
 if(!examTextCache.has(key)){
  const page=await pdf.getPage(pdfPage);
  const {items}=await page.getTextContent();
  const text=items.map(item=>(item.str||'')+(item.hasEOL?'\n':'')).join('')
   .normalize('NFKC').replace(/[’‘]/g,"'").replace(/^Text\s+[1-5]\s*/i,'').replace(/\n\s*\d+\s*$/,'')
   .replace(/(?<=\w)-\s*\n(?=[a-z])/g,'').replace(/\s+/g,' ').trim();
  examTextCache.set(key,typeof Intl.Segmenter==='function'
   ? [...new Intl.Segmenter('en',{granularity:'sentence'}).segment(text)].map(row=>row.segment.trim())
   : text.split(/(?<=[.!?])\s+(?=[A-Z“"‘])/));
 }
 const variants=(forms||[term]).filter(form=>/^[a-z'-]+$/i.test(form));
 if(!variants.length)return '';
 const word=new RegExp('(^|[^a-z])(?:'+variants.join('|')+')(?=[^a-z]|$)','i');
 return examTextCache.get(key).filter(sentence=>word.test(sentence)&&sentence.length>=28)
  .sort((a,b)=>Math.abs(a.length-120)-Math.abs(b.length-120))[0]||'';
}

function bindExamPdf(details,refs){
 const label=el('label','选择真题 PDF，在卡片内查看原句','field-title',details);
 const file=el('input','','',label);file.type='file';file.accept='.pdf,application/pdf';
 const status=el('small','','muted',details);status.setAttribute('role','status');
 async function show(){
  const quotes=await Promise.all(refs.map(examQuote));
  refs.forEach(({quote},index)=>{quote.textContent=quotes[index];quote.hidden=!quotes[index];});
  if(quotes.some(Boolean))status.textContent='原句从此设备上的真题读取。';
 }
 details.ontoggle=()=>{if(details.open)show().catch(()=>{status.textContent='原句读取失败，可按页码查看原文。';});};
 file.onchange=async()=>{
  const selected=file.files[0];file.value='';if(!selected)return;
  file.disabled=true;status.textContent='正在读取本机真题…';
  try{
   const series=await openExamPdf(selected);
   status.textContent=refs.some(ref=>ref.series===series)?'已读取题卷，可按页码查看原文。':'已载入这册试卷。当前词条可查看另一册的例句。';
   await show();
  }catch(error){status.textContent=error.message||'原句读取失败，可按页码查看原文。';}
  finally{file.disabled=false;}
 };
}
