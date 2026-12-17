const collections = new Map();
let activeProject;
const recoveryPrefix='pickcup/recovery/';
const writerId=crypto.randomUUID();
let sequence=0;
const unsavedProjects=new Set();
function guardClose(event){
  event.preventDefault();
  event.returnValue='';
}
function updateCloseGuard(){
  const unfinished=game && !game.champion;
  if(unfinished || unsavedProjects.size)window.addEventListener('beforeunload',guardClose);
  else window.removeEventListener('beforeunload',guardClose);
}
function stageRound(project,doc){
  if(!doc.game)return null;
  const key=recoveryPrefix+project.id+'/'+writerId;
  const record={projectId:project.id,base:project.revision,writer:writerId,seq:doc.seq,
    updated:doc.updated,ids:doc.entries.map(e=>e.id),game:doc.game,seeds:doc.seeds};
  try{localStorage.setItem(key,JSON.stringify(record));return key;}
  catch{return null;} // IndexedDB still saves when this storage area is unavailable.
}
function clearCheckpoint(key,seq){
  if(!key)return;
  try{
    const value=JSON.parse(localStorage.getItem(key));
    if(value?.seq===seq)localStorage.removeItem(key);
  }catch{}
}
async function recoverRounds(){
  const records=[];
  try{
    for(const key of Object.keys(localStorage)){
      if(!key.startsWith(recoveryPrefix))continue;
      try{records.push([key,JSON.parse(localStorage.getItem(key))]);}catch{}
    }
  }catch{return;}
  for(const [key,record] of records.sort((a,b)=>(a[1]?.updated||0)-(b[1]?.updated||0))){
    if(!record || !Array.isArray(record.ids))continue;
    const source=collections.get(record.projectId);
    if(!source)continue;
    const doc=source.doc;
    if(doc.writer===record.writer && doc.seq>=record.seq){
      clearCheckpoint(key,record.seq);continue;
    }
    if(doc.entries.length!==record.ids.length || doc.entries.some((e,i)=>e.id!==record.ids[i]))continue;
    try{unpackGame(record.game,doc.entries);}catch{continue;}
    // The transaction rechecks the latest revision before applying this record.
    const tx=db.transaction('draft','readwrite',{durability:'strict'});
    const store=tx.objectStore('draft');
    const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
    const [revision,latest]=await Promise.all([requestResult(store.get('revision/'+source.id)),requestResult(store.get('project/'+source.id))]);
    if(!latest){await done;clearCheckpoint(key,record.seq);continue;}
    if(latest.writer===record.writer && latest.seq>=record.seq){
      await done;clearCheckpoint(key,record.seq);continue;
    }
    const sameBase=revision===record.base || latest.writer===record.writer;
    const recovered={...doc,seeds:record.seeds??doc.seeds,game:record.game,updated:record.updated,writer:record.writer,seq:record.seq};
    const id=sameBase?source.id:source.id+'-recovery-'+record.writer;
    const newRevision=crypto.randomUUID();
    store.put(recovered,'project/'+id);store.put(newRevision,'revision/'+id);
    const resume=activeProject.id===source.id;
    if(resume)store.put(id,'active');
    await done;
    const item={id,doc:recovered,revision:newRevision,status:'saved'};
    collections.set(id,item);if(resume)activeProject=item;
    clearCheckpoint(key,record.seq);
  }
}

function newProject(doc = {topic:'', entries:[], game:null}) {
  return {id:crypto.randomUUID(), revision:null, doc:{...doc, updated:Date.now()}, status:'new'};
}
function snapshot() {
  return {topic:$('topic').value, entries:entries.map(entry => ({...entry})), seeds:seedOrder?.slice()??null, game:packGame(game), updated:Date.now()};
}
function save() {
  const project = activeProject;
  const doc = snapshot();
  if (project.doc.team) doc.team = project.doc.team;
  doc.writer=writerId;doc.seq=++sequence;
  const checkpoint=stageRound(project,doc);
  project.doc = doc;
  collections.set(project.id, project);
  project.status = db ? 'pending' : 'memory';
  unsavedProjects.add(project);updateStorageStatus();
  if (!db) return;
  function failed() {
    if (project.doc === doc) project.status = 'memory';
    updateStorageStatus();
    notify('기기에 저장하지 못했어요. 내 월드컵에서 파일로 내보내세요.');
  }
  try {
    const tx = db.transaction('draft', 'readwrite',{durability:'strict'});
    const store = tx.objectStore('draft');
    const revision = crypto.randomUUID();
    let committedId;
    // Preserve both edits if another tab updated this topic since it was opened.
    function checkRevision() {
      const id = project.id;
      const read = store.get('revision/' + id);
      read.onsuccess = () => {
        if (id !== project.id) { checkRevision(); return; }
        committedId = (read.result ?? null) === project.revision ? id : crypto.randomUUID();
        store.put(doc, 'project/' + committedId);
        store.put(revision, 'revision/' + committedId);
        store.put(committedId, 'active');
      };
    }
    tx.oncomplete = () => {
      if (project.id !== committedId) {
        collections.delete(project.id);
        project.id = committedId;
        collections.set(project.id, project);
        notify('다른 창의 변경 내용을 보존하고, 이 창의 작업을 별도로 저장했어요.');
      }
      project.revision = revision;
      if (project.doc === doc) {project.status = 'saved';unsavedProjects.delete(project);}
      clearCheckpoint(checkpoint,doc.seq);
      updateStorageStatus();
    };
    tx.onabort = failed;
    checkRevision();
  } catch { failed(); }
}
function requestResult(request) {
  return new Promise((resolve,reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function restore() {
  activeProject = newProject();
  try {
    const open = indexedDB.open('pickcup-editor', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('draft');
    db = await requestResult(open);
    const store = db.transaction('draft').objectStore('draft');
    const keys = await requestResult(store.getAllKeys());
    const ids = keys.filter(key => typeof key === 'string' && key.startsWith('project/')).map(key => key.slice(8));
    const records = db.transaction('draft').objectStore('draft');
    const [currentId, legacy, projects] = await Promise.all([
      requestResult(records.get('active')), requestResult(records.get('current')),
      Promise.all(ids.map(async id => {
        const [doc, revision] = await Promise.all([
          requestResult(records.get('project/' + id)), requestResult(records.get('revision/' + id))
        ]);
        return {id, doc, revision, status:'saved'};
      }))
    ]);
    projects.filter(project=>project.doc).forEach(project => collections.set(project.id, project));
    activeProject = collections.get(currentId) || collections.values().next().value || activeProject;
    try{await recoverRounds();}catch{notify('복구 기록을 보관했어요. 다음 실행 때 다시 확인합니다.');}
    if (!projects.length && legacy) {
      activeProject = newProject({topic:legacy.topic, entries:legacy.entries, game:null});
      activeProject.id = 'original-draft';
      loadProject(activeProject);
      save();
    }
  } catch {
    db = null;
    notify('이 브라우저에서는 작업을 파일로 내보내 보관해 주세요.');
  }
  loadProject(activeProject);
}
function loadProject(project) {
  for (const url of urls.values()) URL.revokeObjectURL(url);
  urls.clear();
  activeProject = project;
  const doc = project.doc;
  entries = doc.entries.map(entry => ({...entry}));
  $('topic').value = doc.topic;
  game = unpackGame(doc.game, entries);
  seedOrder=doc.seeds?.slice()??null;
  if(!seedOrder && game && game.size===entries.length){
    seedOrder=[...game.pairs,...game.next.slice(0,game.size%2)].map(entry=>entry.id);
  }
  $('editor').hidden = !!game;
  $('game').hidden = !game;
  $('match').replaceChildren();
  $('videoBox').reset();
  switchTab('image');
  renderList();
  if (game) {
    $('gameTopic').textContent = doc.topic.trim() || '나의 이상형 월드컵';
    renderGame();
  }
  updateStorageStatus();
  window.scrollTo(0,0);
}
function updateStorageStatus() {
  if (!activeProject) return;
  const message = {new:'주제와 후보를 추가하면 이 브라우저에 자동 저장됩니다.',
    saved:'이 브라우저에 자동 저장됨',pending:'이 브라우저에 저장 중…',
    memory:'현재 탭에만 있어요. 닫기 전에 파일로 내보내세요.'};
  $('storageStatus').textContent = !db ? message.memory : message[activeProject.status];
  $('liveSave').textContent=({new:'',pending:'저장 중…',saved:'저장됨',memory:'저장 실패 · 내 월드컵에서 내보내세요'})[activeProject.status];
  updateCloseGuard();
}
function showProjects() {
  const list = $('projectList');
  list.replaceChildren();
  const projects = [...collections.values()].sort((a,b) => b.doc.updated - a.doc.updated);
  for (const project of projects) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'projectRow';
    const current = project === activeProject;
    if (current) button.setAttribute('aria-current','true');
    const title = document.createElement('strong');
    title.textContent = project.doc.topic.trim() || '제목 없는 월드컵';
    const details = document.createElement('small');
    const stage = project.doc.game ? (project.doc.game.champion ? '대결 완료' : '대결 중') : '편집 중';
    details.textContent = '후보 ' + project.doc.entries.length + '개 · ' + stage +
      ' · ' + new Date(project.doc.updated).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
    const action = document.createElement('span');
    action.textContent = current ? '현재 주제' : '열기';
    button.append(title,details,action);
    button.onclick = () => {
      if (!current) { loadProject(project); save(); }
      $('projects').close();
    };
    const row=document.createElement('div');
    row.className='projectItem';
    const remove=document.createElement('button');
    remove.type='button';remove.className='deleteTopic';remove.textContent='삭제';
    remove.setAttribute('aria-label',title.textContent+' 주제 삭제');
    remove.onclick=()=>confirmTopicDeletion(project);
    row.append(button,remove);list.append(row);
  }
  $('noProjects').hidden = projects.length > 0;
  $('exportProject').disabled = !entries.length && !$('topic').value.trim();
  $('exportPdf').disabled = !entries.length;
  updateStorageStatus();
  if(!$('projects').open)$('projects').showModal();
}
function confirmTopicDeletion(project){
  const dialog=$('deleteTopicDialog'),confirm=$('deleteTopicConfirm');
  $('deleteTopicName').textContent='「'+(project.doc.topic.trim()||'제목 없는 월드컵')+'」';
  $('deleteTopicError').textContent='';
  confirm.onclick=async()=>{
    dialog.inert=true;
    try{
      await deleteTopic(project);
      dialog.close();showProjects();notify('주제를 삭제했어요.');
    }catch(error){
      $('deleteTopicError').textContent=error.message==='changed'
        ?'다른 창에서 주제가 변경됐어요. 다시 열어 최신 내용을 확인해 주세요.'
        :'삭제를 완료하지 못했어요. 다시 시도해 주세요.';
    }finally{dialog.inert=false;}
  };
  dialog.showModal();
}
async function deleteTopic(project){
  // Drain pending saves, which may have assigned the topic a new ID after a conflict.
  if(db)await requestResult(db.transaction('draft').objectStore('draft').get('active'));
  const id=project.id;
  let fallback=[...collections.values()].filter(p=>p!==project).sort((a,b)=>b.doc.updated-a.doc.updated)[0];
  if(db){
    const tx=db.transaction('draft','readwrite',{durability:'strict'});
    const store=tx.objectStore('draft');
    const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
    const [current,revision,keys]=await Promise.all([
      requestResult(store.get('active')),requestResult(store.get('revision/'+id)),requestResult(store.getAllKeys())
    ]);
    if(revision!=null && revision!==project.revision){
      await done;throw Error('changed');
    }
    const remaining=keys.filter(k=>typeof k==='string' && k.startsWith('project/') && k!=='project/'+id);
    if(fallback && !remaining.includes('project/'+fallback.id) && fallback.status==='saved')fallback=null;
    store.delete('project/'+id);store.delete('revision/'+id);
    if(id==='original-draft')store.delete('current');
    if(current===id){
      const next=remaining.includes('project/'+fallback?.id)?fallback.id:remaining[0]?.slice(8);
      if(next)store.put(next,'active');else store.delete('active');
    }
    await done;
  }
  try{
    const prefix=recoveryPrefix+id+'/';
    for(const key of Object.keys(localStorage))if(key.startsWith(prefix))localStorage.removeItem(key);
  }catch{}
  collections.delete(id);unsavedProjects.delete(project);
  if(activeProject===project)loadProject(fallback||newProject());
  updateStorageStatus();
}
function exportProject() {
  const doc = snapshot();
  downloadDocument(makeProjectFile(doc),doc,'pickcup');
}
function downloadDocument(blob, doc, extension) {
  const filename = (doc.topic.trim() || '제목 없는 월드컵').replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/[. ]+$/,'').slice(0,100) || '월드컵';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'PickCup-' + filename + '.' + extension;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function setupProjects() {
  $('openProjects').onclick = showProjects;
  function openNewTopic() {
    loadProject(newProject());
    // A new empty editor stays out of the collection until the first edit.
    if($('projects').open)$('projects').close();
    $('topic').focus();
  }
  $('createTopic').onclick = openNewTopic;
  $('newProject').onclick = openNewTopic;
  $('exportProject').onclick = exportProject;
  $('importProject').onclick = () => $('projectFile').click();
  $('projectFile').onchange = async event => {
    const input = event.target, file = input.files[0];
    input.value = '';
    if (!file) return;
    const dialog = $('projects');
    dialog.inert = true;
    try {
      const doc = await isPdfFile(file) ? await withPdfProgress('PDF 가져오기', progress => readPdf(file,progress)) : await readProjectFile(file);
      loadProject(newProject(doc));
      save();
      dialog.close();
      notify('월드컵을 새 항목으로 가져왔어요.');
    } catch (error) {
      $('importError').textContent = error.name==='AbortError' ? '' : '파일을 읽을 수 없어요. PDF 또는 .pickcup 파일을 확인해 주세요.';
    } finally { dialog.inert = false; }
  };
  $('projects').addEventListener('close', () => { $('importError').textContent = ''; });
}

