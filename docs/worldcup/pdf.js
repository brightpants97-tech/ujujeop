const embeddedProjectName = 'PickCup.pickcup';
async function isPdfFile(file) {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '') ||
    (await file.slice(0, 5).text()) === '%PDF-';
}
async function withPdfProgress(title, work) {
  const dialog = $('pdfProgress');
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
    $('pdfMessage').textContent = '취소 중…';
  };
  $('pdfProgressTitle').textContent = title;
  $('pdfMessage').textContent = '파일 준비 중…';
  $('cancelPdf').onclick = cancel;
  dialog.oncancel = event => { event.preventDefault(); cancel(); };
  dialog.showModal();
  try {
    const value = await work({
      signal:controller.signal,
      update(message) { controller.signal.throwIfAborted(); $('pdfMessage').textContent = message; }
    });
    controller.signal.throwIfAborted();
    return value;
  } catch (error) {
    controller.signal.throwIfAborted();
    throw error;
  } finally { dialog.close(); }
}
async function readPdf(file, progress) {
  const pdfjs = await import('./vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', document.baseURI).href;
  const vendor = new URL('vendor/', document.baseURI).href;
  const loading = pdfjs.getDocument({
    data:new Uint8Array(await file.arrayBuffer()), isEvalSupported:false,
    cMapUrl:vendor+'cmaps/', cMapPacked:true, standardFontDataUrl:vendor+'standard_fonts/',
    wasmUrl:vendor+'wasm/', iccUrl:vendor+'iccs/', useSystemFonts:true
  });
  const stop = () => { loading.destroy().catch(()=>{}); };
  progress.signal.addEventListener('abort', stop, {once:true});
  try {
    progress.update('PDF 읽는 중…');
    const pdf = await loading.promise;
    const attachments = await pdf.getAttachments();
    const backup = Object.values(attachments || {}).find(item => item.filename === embeddedProjectName);
    if (backup) return await readProjectFile(new Blob([backup.content]));
    throw Error('PickCup에서 저장한 PDF를 선택해 주세요.');
  } finally {
    progress.signal.removeEventListener('abort',stop);
    await loading.destroy();
  }
}
function canvasBlob(canvas,type,quality) {
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('이미지 변환 실패')),type,quality));
}
function wrapPdfText(ctx, value, width) {
  const output=[];
  for (const paragraph of String(value).replace(/\r\n?/g,'\n').split('\n')) {
    let line='';
    for (const char of paragraph) {
      if (line && ctx.measureText(line+char).width>width) {
        output.push(line); line='';
      }
      line+=char;
    }
    output.push(line);
  }
  return output;
}
async function loadPdfWriter() {
  if (window.PDFLib) return window.PDFLib;
  await new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='vendor/pdf-lib.min.js';script.onload=resolve;script.onerror=reject;
    document.head.append(script);
  });
  return window.PDFLib;
}
function fitPdfText(ctx,text,width,maxLines,startSize,minSize,weight) {
  for(let size=startSize;size>=minSize;size-=2){
    ctx.font=weight+' '+size+'px "Malgun Gothic","Apple SD Gothic Neo",sans-serif';
    const lines=wrapPdfText(ctx,text,width);
    const leading=Math.ceil(size*1.4);
    if(lines.length<=maxLines)return {lines,size,leading};
    if(size===minSize){
      const visible=lines.slice(0,maxLines);
      const last=Array.from(visible.pop().trimEnd());
      while(last.length && ctx.measureText(last.join('')+'…').width>width)last.pop();
      visible.push(last.join('')+'…');
      return {lines:visible,size,leading};
    }
  }
}
async function candidatePicture(entry,signal) {
  signal.throwIfAborted();
  if(entry.type==='image'||entry.poster){
    const url=URL.createObjectURL(entry.poster||entry.blob);
    try{
      const image=new Image();image.src=url;await image.decode();return image;
    }finally{URL.revokeObjectURL(url);}
  }
  for(const quality of ['maxresdefault','hqdefault']){
    try{
      const path='https://i.ytimg.com/vi/'+entry.video+'/'+quality+'.jpg';
      const response=await fetch(path,{signal:AbortSignal.any([signal,AbortSignal.timeout(6500)]),credentials:'omit'});
      if(!response.ok)continue;
      const blob=await response.blob();
      const image=await createImageBitmap(blob);
      if(image.width>120)return image;
      image.close();
    }catch(error){signal.throwIfAborted();}
  }
  throw Error('「'+entry.name+'」 썸네일을 가져올 수 없어요. 후보 목록에서 대표 이미지를 선택한 뒤 다시 저장해 주세요.');
}
const pdfColumnWidth=876;
const pdfBodyFont='600 34px "Malgun Gothic","Apple SD Gothic Neo",sans-serif';
async function drawPdfPicture(ctx,entry,left,signal) {
  const width=pdfColumnWidth,top=44,height=542;
  const image=await candidatePicture(entry,signal);
  const w=image.naturalWidth||image.width, h=image.naturalHeight||image.height;
  const scale=Math.min(width/w,height/h);
  ctx.fillStyle='#deded8';
  ctx.fillRect(left,top,width,height);
  try{
    ctx.drawImage(image,left+(width-w*scale)/2,top+(height-h*scale)/2,w*scale,h*scale);
  }finally{image.close?.();}
}
function drawPdfColumn(ctx,column,firstPage,offset,capacity) {
  const {left,title,lines}=column;
  const center=left+pdfColumnWidth/2;
  ctx.textBaseline='top';
  ctx.textAlign='center';
  ctx.font='800 '+title.size+'px "Malgun Gothic","Apple SD Gothic Neo",sans-serif';
  ctx.fillStyle='#101110';
  const titleTop=firstPage?612:44;
  title.lines.forEach((line,n)=>ctx.fillText(line,center,titleTop+n*title.leading));
  ctx.font=pdfBodyFont;
  ctx.fillStyle='#272824';
  const bodyTop=firstPage?802:236;
  lines.slice(offset,offset+capacity).forEach((line,n)=>ctx.fillText(line,center,bodyTop+n*48));
}
async function exportPdfDocument(doc,progress) {
  const lib=await loadPdfWriter();
  const pdf=await lib.PDFDocument.create();
  pdf.setTitle(doc.topic.trim()||'나의 이상형 월드컵');pdf.setCreator('PickCup');
  const canvas=document.createElement('canvas');
  canvas.width=1920;canvas.height=1080;
  const ctx=canvas.getContext('2d');
  const lookup=new Map(doc.entries.map(entry=>[entry.id,entry]));
  const rows=firstRoundRows(doc.seeds??[...lookup.keys()]);
  let completed=0;
  for(const row of rows){
    const columns=row.map((id,side)=>{
      const entry=lookup.get(id);
      const name=(entry.name.trim()||fallbackName(entry)).slice(0,100);
      const title=fitPdfText(ctx,name,pdfColumnWidth,2,64,36,800);
      ctx.font=pdfBodyFont;
      const lines=wrapPdfText(ctx,entry.description||'',pdfColumnWidth);
      return {entry,left:side===0?56:988,title,lines};
    });
    const lineCount=Math.max(...columns.map(column=>column.lines.length));
    let offset=0;
    do {
      progress.signal.throwIfAborted();
      const firstPage=offset===0;
      const capacity=firstPage?5:17;
      ctx.fillStyle='#efeee9';ctx.fillRect(0,0,canvas.width,canvas.height);
      for(const column of columns){
        if(firstPage){
          progress.update((++completed)+' / '+doc.entries.length+' 후보 저장 중…');
          await drawPdfPicture(ctx,column.entry,column.left,progress.signal);
        }
        drawPdfColumn(ctx,column,firstPage,offset,capacity);
      }
      const bitmap=await pdf.embedJpg(await (await canvasBlob(canvas,'image/jpeg',.96)).arrayBuffer());
      pdf.addPage([960,540]).drawImage(bitmap,{x:0,y:0,width:960,height:540});
      offset+=capacity;
    } while(offset<lineCount);
  }

  progress.update('월드컵 파일 저장 중…');
  await pdf.attach(await makeProjectFile(doc).arrayBuffer(),embeddedProjectName,{mimeType:'application/octet-stream',description:'PickCup project'});
  return new Blob([await pdf.save()],{type:'application/pdf'});
}
async function savePdf(errorBox){
    ensureSeeds();
    const doc=snapshot();
    errorBox.textContent='';
    try{
      const blob=await withPdfProgress('월드컵 PDF 저장',progress=>exportPdfDocument(doc,progress));
      downloadDocument(blob,doc,'pdf');
    }catch(error){if(error.name!=='AbortError')errorBox.textContent=error.message?.startsWith('「')?error.message:'PDF 저장에 실패했어요. 후보 이미지를 확인해 주세요.';}
}
function setupPdf(){
  $('exportPdf').onclick=()=>savePdf($('importError'));
}
