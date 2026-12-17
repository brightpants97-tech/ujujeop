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
const pdfGraphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('ko', {granularity:'grapheme'}) : null;
function wrapPdfText(ctx, value, width) {
  const output=[];
  for (const paragraph of String(value).replace(/\r\n?/g,'\n').split('\n')) {
    let line='';
    for (const part of pdfGraphemes?.segment(paragraph) ?? paragraph) {
      const char = part.segment ?? part;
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
const pdfFont = (weight, size) => weight+' '+size+'px "Malgun Gothic","Apple SD Gothic Neo",sans-serif';
function fitPdfTitle(ctx, name) {
  for (let size=64; size>=24; size-=2) {
    ctx.font=pdfFont(800,size);
    const lines=wrapPdfText(ctx,name,pdfColumnWidth);
    if (lines.length<=2 || size===24) return {lines,size,leading:Math.ceil(size*1.4)};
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
function layoutPdfPair(ctx, columns) {
  const titleHeight=Math.max(...columns.map(({title})=>title.lines.length*title.leading));
  const fixedHeight=44+26+titleHeight+14+38; // margins and gaps around the image, title and description
  const available=1080-fixedHeight;
  // Both sides share the same image height, body font and first baseline.
  for (let size=34; size>=20; size-=2) {
    ctx.font=pdfFont(600,size);
    for (const column of columns) {
      column.lines=wrapPdfText(ctx,column.entry.description||'',pdfColumnWidth);
    }
    const leading=Math.ceil(size*1.4);
    const bodyHeight=Math.max(...columns.map(column=>column.lines.length))*leading;
    const imageHeight=Math.max(340,Math.min(542,available-bodyHeight));
    if (bodyHeight+imageHeight<=available || size===20) {
      const titleTop=44+imageHeight+26;
      const bodyTop=titleTop+titleHeight+14;
      const height=Math.max(1080,bodyTop+bodyHeight+38);
      return {size,leading,imageHeight,titleTop,bodyTop,height};
    }
  }
}
async function drawPdfPicture(ctx,entry,left,height,signal) {
  const width=pdfColumnWidth,top=44;
  const image=await candidatePicture(entry,signal);
  const w=image.naturalWidth||image.width, h=image.naturalHeight||image.height;
  const scale=Math.min(width/w,height/h);
  ctx.fillStyle='#deded8';
  ctx.fillRect(left,top,width,height);
  try{
    ctx.drawImage(image,left+(width-w*scale)/2,top+(height-h*scale)/2,w*scale,h*scale);
  }finally{image.close?.();}
}
async function drawPdfPair(pdf,canvas,ctx,columns,progress) {
  const layout=layoutPdfPair(ctx,columns);
  // Use strips on a single PDF page so very long notes never exceed canvas height limits.
  const page=pdf.addPage([canvas.width/2,layout.height/2]);
  let top=0;
  while (top<layout.height) {
    progress.signal.throwIfAborted();
    let height=layout.height-top;
    if (height>1080) {
      // End each strip between lines, never through a glyph.
      const header=top===0 ? layout.bodyTop : 0;
      height=header+Math.floor((1080-header)/layout.leading)*layout.leading;
    }
    canvas.height=height;
    ctx.fillStyle='#efeee9';
    ctx.fillRect(0,0,canvas.width,height);
    ctx.textBaseline='top';
    ctx.textAlign='center';
    for (const {entry,left,title,lines} of columns) {
      const center=left+pdfColumnWidth/2;
      if (top===0) {
        await drawPdfPicture(ctx,entry,left,layout.imageHeight,progress.signal);
        ctx.font=pdfFont(800,title.size);
        ctx.fillStyle='#101110';
        title.lines.forEach((line,n)=>ctx.fillText(line,center,layout.titleTop+n*title.leading));
      }
      ctx.font=pdfFont(600,layout.size);
      ctx.fillStyle='#272824';
      const first=Math.max(0,Math.floor((top-layout.bodyTop)/layout.leading));
      for (let i=first; i<lines.length; i++) {
        const y=layout.bodyTop+i*layout.leading-top;
        if (y>=height) break;
        ctx.fillText(lines[i],center,y);
      }
    }
    const image=await canvasBlob(canvas,'image/jpeg',.96);
    const bitmap=await pdf.embedJpg(await image.arrayBuffer());
    top+=height;
    page.drawImage(bitmap,{x:0,y:(layout.height-top)/2,width:canvas.width/2,height:height/2});
  }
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
      const title=fitPdfTitle(ctx,entry.name.trim()||fallbackName(entry));
      return {entry,left:side===0?56:988,title};
    });
    progress.update((completed+columns.length)+' / '+doc.entries.length+' 후보 저장 중…');
    await drawPdfPair(pdf,canvas,ctx,columns,progress);
    completed+=columns.length;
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
