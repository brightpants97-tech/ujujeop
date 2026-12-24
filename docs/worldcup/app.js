'use strict';
const $ = id => document.getElementById(id);
const paths = {
  cup:'<path d="M7 3h10v5a5 5 0 0 1-10 0zM7 5H3v2a4 4 0 0 0 5 4m9-6h4v2a4 4 0 0 1-5 4m-4 2v5m-4 3h8m-6-3h4"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.4 2.4c-.9.4-.9 1-.9 2M12 16h.01"/>',
  edit:'<path d="m14 5 5 5m-14 9 4-1 12-12-4-4L5 14zM13 20h8"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  image:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1"/><path d="m4 17 5-5 3 3 4-5 5 6"/>',
  video:'<rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3z"/>',
  upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  folder:'<path d="M3 7V5a1 1 0 0 1 1-1h5l3 3h8a1 1 0 0 1 1 1v2M3 8v11a1 1 0 0 0 1 1h14l3-10H7l-3 9"/>',
  play:'<path fill="currentColor" stroke="none" d="M6 3.8c0-.8.9-1.3 1.6-.9l13 8.2a1 1 0 0 1 0 1.8l-13 8.2c-.7.4-1.6-.1-1.6-.9z"/>',
  plus:'<path d="M12 4v16M4 12h16"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',
  undo:'<path d="M9 4 3 10l6 6M3 10h11a6 6 0 0 1 6 6v3"/>',
  replay:'<path d="M4 11a8 8 0 1 1 1.5 6M4 4v7h7"/>'
};
const icon = key => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+paths[key]+'</svg>';
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
if(/Mac|iPhone|iPad/.test(navigator.platform)) $('pasteKey').textContent='⌘';
let entries=[], db, game=null, toastTimer;
const urls=new Map();
function notify(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,3400);}
function switchTab(type){
  for(const tab of ['image','video']){
    $(tab+'Box').hidden=tab!==type;
    $(tab+'Tab').setAttribute('aria-pressed',String(tab===type));
  }
}
function thumbnail(entry){
  if(entry.type==='video'&&!entry.poster)return 'https://i.ytimg.com/vi/'+entry.video+'/hqdefault.jpg';
  if(!urls.has(entry.id))urls.set(entry.id,URL.createObjectURL(entry.poster||entry.blob));
  return urls.get(entry.id);
}
function fallbackName(entry){return entry.type==='video'?'유튜브 영상':'이미지 후보';}
function orderControls(entry,index){
  const group=document.createElement('div');
  group.className='orderControls';
  for(const [step,label] of [[-1,'위로'],[1,'아래로']]){
    const target=index+step;
    const button=document.createElement('button');
    button.type='button';button.textContent=label;button.dataset.move=String(step);
    button.setAttribute('aria-label',(entry.name||fallbackName(entry))+' '+label);
    button.disabled=target<0||target>=entries.length;
    button.onclick=()=>{
      [entries[index],entries[target]]=[entries[target],entries[index]];
      seedOrder=entries.map(candidate=>candidate.id);
      renderList();save();
      const row=$('list').children[target];
      const next=row.querySelector('[data-move="'+step+'"]:enabled')||row.querySelector('[data-move]:enabled');
      next?.focus({preventScroll:true});
      row.scrollIntoView({block:'nearest'});
    };
    group.append(button);
  }
  return group;
}
function renderList(){
  reconcileSeeds();
  $('list').replaceChildren();
  for(const [index,entry] of entries.entries()){
    const row=document.createElement('div');row.className='row';
    const img=document.createElement('img');img.className='thumb';img.src=thumbnail(entry);img.alt='';img.loading='lazy';
    const name=document.createElement('input');name.className='name';name.value=entry.name;name.maxLength=100;name.setAttribute('aria-label','후보 이름');name.placeholder=fallbackName(entry);
    name.oninput=()=>{entry.name=name.value;save();};
    const remove=document.createElement('button');remove.className='remove';remove.setAttribute('aria-label',(entry.name||fallbackName(entry))+' 삭제');remove.innerHTML='<i>'+icon('close')+'</i>';
    remove.onclick=()=>{entries=entries.filter(e=>e.id!==entry.id);if(urls.has(entry.id)){URL.revokeObjectURL(urls.get(entry.id));urls.delete(entry.id);}renderList();save();};
    const fields=document.createElement('div');fields.className='entryFields';
    const detail=document.createElement('textarea');
    detail.rows=2;detail.placeholder='특징 입력 · Enter로 줄바꿈';
    detail.value=entry.description||'';detail.setAttribute('aria-label','후보 특징');
    detail.oninput=()=>{
      entry.description=detail.value;save();
    };
    fields.append(name,detail);
    if(entry.type==='video'){
      const poster=document.createElement('input');poster.type='file';poster.accept='image/*';poster.hidden=true;
      const button=document.createElement('button');button.className='posterButton';button.textContent='대표 이미지 선택';
      button.onclick=()=>poster.click();
      poster.onchange=async()=>{
        const file=poster.files[0];poster.value='';if(!file)return;
        const url=URL.createObjectURL(file);
        try{
          const preview=new Image();preview.src=url;await preview.decode();
          if(!entries.includes(entry))return;
          if(urls.has(entry.id))URL.revokeObjectURL(urls.get(entry.id));
          urls.delete(entry.id);entry.poster=file;renderList();save();
        }catch{notify('이미지 파일을 확인해 주세요.');}finally{URL.revokeObjectURL(url);}
      };
      fields.append(button,poster);
    }
    if(entries.length>1)fields.append(orderControls(entry,index));
    row.append(img,fields,remove);$('list').append(row);
  }
  const n=entries.length;$('empty').hidden=n>0;$('count').textContent=n+'개';$('start').disabled=n<2;
  $('openSeeds').disabled=n<2;
  $('openDescriptions').disabled=n===0;
  $('status').textContent=n<2?'후보 2개부터 시작할 수 있어요.':'후보 '+n+'개 · 첫 라운드 대진을 설정할 수 있어요.';
}
function addFiles(files){
  const images=Array.from(files).filter(file=>file.type.startsWith('image/'));
  if(!images.length){notify('이미지 파일을 선택해 주세요.');return;}
  for(const blob of images){
    const name=(blob.name||'').replace(/\.[^.]+$/,'');
    entries.push({type:'image',id:crypto.randomUUID(),blob,name:(!name||name==='image'?'이미지 '+(entries.length+1):name).slice(0,100)});
  }
  switchTab('image');renderList();save();notify('이미지 '+images.length+'개를 추가했어요.');
}
function parseVideo(raw){
  try{
    const str=raw.trim(),url=new URL(/^https?:\/\//i.test(str)?str:'https://'+str);
    const host=url.hostname.replace(/^(www\.|m\.)/,'');const parts=url.pathname.split('/').filter(Boolean);
    let id;
    if(host==='youtu.be')id=parts[0];
    else if(host==='youtube.com'||host==='youtube-nocookie.com'){
      if(parts[0]==='watch')id=url.searchParams.get('v');
      else if(['shorts','embed','live'].includes(parts[0]))id=parts[1];
    }
    if(!/^[a-zA-Z0-9_-]{11}$/.test(id||''))return null;
    const time=url.searchParams.get('t')||url.searchParams.get('start')||'0';
    const match=time.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i);
    const start=match?Number(match[1]||0)*3600+Number(match[2]||0)*60+Number(match[3]||0):0;
    return {video:id,start};
  }catch{return null;}
}
function addVideo(video,name){
  entries.push({...video,type:'video',id:crypto.randomUUID(),name:name.trim()||'유튜브 영상 '+(entries.length+1)});
  renderList();save();notify('영상을 추가했어요.');
}
function shuffle(items){
  const out=[...items];for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;
}
function prepareRound(pool, previousRounds = []){
  const rows=firstRoundRows(pool);
  game={size:pool.length,previousRounds,pairs:rows.filter(row=>row.length===2).flat(),
    next:rows.filter(row=>row.length===1).flat(),index:0,champion:null};
}
function start(){
  if(entries.length<2)return;
  $('editor').hidden=true;$('game').hidden=false;$('gameTopic').textContent=$('topic').value.trim()||'나의 이상형 월드컵';
  ensureSeeds(true);
  const lookup=new Map(entries.map(entry=>[entry.id,entry]));
  prepareRound(seedOrder.map(id=>lookup.get(id)));
  save();renderGame();window.scrollTo(0,0);
}
function mediaCard(entry,winner){
  const card=document.createElement('article');card.className=winner?'card winner':'card';
  const frame=document.createElement('div');frame.className='media';
  const name=entry.name.trim()||fallbackName(entry);
  if(entry.type==='video'){
    const player=document.createElement('iframe');player.title=name+' 유튜브 영상';player.allow='accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen';player.allowFullscreen=true;
    player.referrerPolicy='strict-origin-when-cross-origin';
    player.src='https://www.youtube.com/embed/'+entry.video+'?playsinline=1'+(entry.start?'&start='+entry.start:'');
    frame.append(player);
  }else{const img=document.createElement('img');img.src=thumbnail(entry);img.alt=name;frame.append(img);}
  const title=document.createElement('h2');title.textContent=name;card.append(frame,title);
  title.title=name;
  const caption=document.createElement('p');caption.className='entryCaption';
  caption.textContent=entry.description||'';card.append(caption);
  if(!winner){const btn=document.createElement('button');btn.className='primary';btn.textContent='이 후보 선택';btn.setAttribute('aria-label',name+' 선택');btn.onclick=()=>choose(entry);card.append(btn);}
  return card;
}
function choose(entry){
  game.next.push(entry);game.index+=2;
  if(game.index>=game.pairs.length){
    if(game.next.length===1)game.champion=game.next[0];
    else {
      game.previousRounds.push(roundPool(game));
      prepareRound(game.next, game.previousRounds);
    }
  }
  save();renderGame();window.scrollTo(0,0);
}
function undoChoice() {
  if (!game) return;
  if (game.index === 0) {
    const previous = game.previousRounds.pop();
    if (!previous) return;
    // The current draw is the complete list of qualifiers from the previous round.
    const qualifiers = roundPool(game);
    prepareRound(previous, game.previousRounds);
    game.next = qualifiers;
    game.index = game.pairs.length;
  }
  game.champion = null;
  game.next.pop();
  game.index -= 2;
  save();
  renderGame();
  window.scrollTo(0, 0);
}
function renderGame(){
  $('undoChoice').disabled = game.index === 0 && !game.previousRounds.length;
  $('gameImage').hidden = $('copyGame').hidden = !!game.champion;
  const m=$('match');m.replaceChildren();$('resultActions').hidden=!game.champion;
  if(game.champion){$('round').textContent='우승';$('progress').textContent='최종 우승 후보';m.append(mediaCard(game.champion,true));return;}
  $('round').textContent=game.size===2?'결승':game.size+'강';
  $('progress').textContent=(game.index/2+1)+' / '+(game.pairs.length/2)+' 대결';
  const vs=document.createElement('span');vs.textContent='VS';vs.className='vs';
  m.append(mediaCard(game.pairs[game.index],false),vs,mediaCard(game.pairs[game.index+1],false));
}
function back(){game=null;save();$('match').replaceChildren();$('game').hidden=true;$('editor').hidden=false;window.scrollTo(0,0);}
async function init(){
  $('editor').inert=true;await restore();setupProjects();$('editor').inert=false;
  $('openHelp').onclick=()=>$('guide').showModal();$('topic').oninput=save;
  $('imageTab').onclick=()=>switchTab('image');$('videoTab').onclick=()=>{switchTab('video');$('youtube').focus();};
  setupPdf();setupSeeding();setupTeam();setupPairImage();setupDescriptions();
  $('browse').onclick=()=>$('files').click();$('files').onchange=e=>{addFiles(e.target.files);e.target.value='';};
  $('drop').ondragover=e=>{e.preventDefault();$('drop').classList.add('over');};
  $('drop').ondragleave=()=>$('drop').classList.remove('over');
  $('drop').ondrop=e=>{e.preventDefault();$('drop').classList.remove('over');addFiles(e.dataTransfer.files);};
  document.addEventListener('paste',e=>{
    if(game||document.querySelector('dialog[open]'))return;
    const images=Array.from(e.clipboardData.files).filter(f=>f.type.startsWith('image/'));
    if(images.length){e.preventDefault();addFiles(images);return;}
    if(e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement)return;
    const clip=parseVideo(e.clipboardData.getData('text/plain'));if(clip){e.preventDefault();addVideo(clip,'');}
  });
  $('videoBox').onsubmit=e=>{e.preventDefault();const video=parseVideo($('youtube').value);
    if(!video){notify('영상의 유튜브 링크를 확인해 주세요.');$('youtube').focus();return;}
    addVideo(video,$('videoName').value);$('videoBox').reset();$('youtube').focus();};
  $('start').onclick=start;$('again').onclick=start;
  $('undoChoice').onclick=undoChoice;
  $('edit').onclick=()=>game.champion?back():$('leave').showModal();
  $('stay').onclick=()=>$('leave').close();
  $('exitGame').onclick=()=>{
    $('leave').close();
    const copy=snapshot();
    copy.game=null;copy.topic=((copy.topic.trim()||'나의 이상형 월드컵').slice(0,113)+' · 편집본');
    loadProject(newProject(copy));save();
    notify('진행 중인 원본은 내 월드컵에서 이어갈 수 있어요.');
  };
}
init();
