// Keep credentials in memory and save to the shared space only on explicit request.
function setupTeam() {
  const base = window.UJU_TEAM.url.trim().replace(/\/+$/, '');
  const key = window.UJU_TEAM.publishableKey.trim();
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base) && key.startsWith('sb_publishable_');
  const dialog = $('team');
  const known = new WeakMap();
  const mediaPath = '/storage/v1/object/';
  const table = '/rest/v1/uju_cups';
  let session, busy = false;
  const conflicts = new Set();
  const deleteForm = $('deleteShared');
  const passwordInput = $('sharedPassword');
  let pendingDelete = null;
  const params = new URLSearchParams(location.search);
  const route = params.get('open');
  const cupParam = route === 'team' ? params.get('cup') : null;
  const validId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  let requestedCup = validId.test(cupParam) ? cupParam.toLowerCase() : null;
  const fallback = $('teamLinkFallback');

  function status(message, error = false) {
    fallback.hidden = true;
    fallback.value = '';
    $('teamStatus').textContent = message;
    $('teamStatus').classList.toggle('error', error);
  }

  async function copyCupLink(id) {
    const url = new URL('./', location.href);
    url.searchParams.set('open', 'team');
    url.searchParams.set('cup', id);
    try {
      await navigator.clipboard.writeText(url.href);
      status('링크를 복사했어요. 팀원에게 붙여넣어 공유하세요.');
    } catch {
      status('아래 링크를 직접 복사해 팀원에게 보내세요.');
      fallback.value = url.href;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
    }
    $('teamStatus').scrollIntoView({block:'nearest'});
  }

  function clearCupRoute() {
    requestedCup = null;
    if (location.protocol !== 'file:' && location.search) {
      history.replaceState(null, '', location.pathname);
    }
  }

  async function request(path, options = {}, credentials = session) {
    const headers = { apikey: key, ...options.headers };
    if (credentials) headers.Authorization = 'Bearer ' + credentials.access_token;
    const response = await fetch(base + path, {
      ...options, headers, cache: 'no-store', signal: AbortSignal.timeout(90000)
    });
    if (response.ok) return response;
    const info = await response.json().catch(() => ({}));
    if (options.body instanceof Blob && (response.status === 409 || info.error === 'Duplicate' || info.code === 'KeyAlreadyExists')) {
      // The hash identifies an immutable image already uploaded by this team.
      return null;
    }
    if (response.status === 429) throw Error('요청이 많아요. 잠시 후 다시 시도해 주세요.');
    if (path.startsWith('/auth/v1/token')) {
      if (credentials === null) {
        const incorrect = (info.error_code || info.code) === 'invalid_credentials';
        throw Error(incorrect ? '비밀번호가 일치하지 않아요.' : '비밀번호를 확인할 수 없어요. 다시 시도해 주세요.');
      }
      session = null;
      throw Error('로그인 정보를 확인하고 다시 로그인해 주세요.');
    }
    if (response.status === 401) {
      if (credentials !== session) throw Error('인증 시간이 지났어요. 비밀번호를 다시 입력해 주세요.');
      session = null;
      throw Error('로그인 시간이 지났어요. 다시 로그인해 주세요.');
    }
    if (response.status === 403) throw Error('팀 접근 권한을 확인해 주세요.');
    if (response.status === 413) throw Error('이미지가 저장소의 업로드 한도를 넘었어요.');
    throw Error('팀 보관함 요청에 실패했어요. 연결과 설정을 확인해 주세요. (' + response.status + ')');
  }

  async function authenticate(grant, data) {
    const response = await request('/auth/v1/token?grant_type=' + grant, {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(data)
    });
    const token = await response.json();
    token.renewAt = Date.now() + (token.expires_in - 90) * 1000;
    session = token;
    const member = await request('/rest/v1/rpc/uju_is_member');
    if (!await member.json()) {
      session = null;
      throw Error('팀원으로 등록된 계정만 사용할 수 있어요.');
    }
  }

  function showAccount() {
    $('teamSetup').hidden = configured;
    $('login').hidden = !configured || !!session;
    $('teamLoginHint').textContent = requestedCup
      ? '공유받은 월드컵을 열려면 등록된 팀원 계정으로 로그인하세요.'
      : '등록된 팀원 계정으로 로그인하세요.';
    if (!session) pendingDelete = null;
    deleteForm.hidden = !pendingDelete;
    $('teamView').hidden = !session || !!pendingDelete;
    $('who').textContent = session?.user.email || '';
    if (!session) $('teamList').replaceChildren();
    const link = activeProject.doc.team;
    const linked = link?.base === base;
    const conflict = linked && conflicts.has(link.id);
    $('pushTeam').disabled = busy || conflict || (!entries.length && !$('topic').value.trim());
    $('pushTeam').textContent = linked ? '변경 사항 저장' : '팀에 저장';
    $('forkTeam').hidden = !linked;
    $('copyCurrentCup').hidden = !linked;
    $('copyCurrentCup').onclick = linked ? () => copyCupLink(link.id) : null;
    $('currentTopic').textContent = $('topic').value.trim() || '제목 없는 월드컵';
    $('teamHint').textContent = conflict ? '다른 팀원이 먼저 저장했어요. 새 사본으로 저장하거나 목록에서 최신본을 여세요.'
      : linked ? '팀이 공유 중인 월드컵에 현재 내용을 반영합니다.'
      : '현재 주제와 후보, 대진 기록을 팀원에게 공유합니다.';
  }

  async function run(task) {
    if (busy) return;
    busy = true;
    status('연결 중…');
    dialog.setAttribute('aria-busy','true');
    dialog.querySelectorAll('button').forEach(button => button.disabled = true);
    passwordInput.disabled = true;
    try {
      if (session && Date.now() >= session.renewAt) {
        await authenticate('refresh_token', {refresh_token:session.refresh_token});
      }
      await task();
    } catch (error) {
      status(error.name === 'TypeError' || error.name === 'TimeoutError'
        ? '연결이 끊겼어요. 팀 목록을 새로고침해 저장 여부를 확인해 주세요.' : error.message, true);
    } finally {
      busy = false;
      dialog.removeAttribute('aria-busy');
      dialog.querySelectorAll('button').forEach(button => button.disabled = false);
      passwordInput.disabled = false;
      showAccount();
      if (pendingDelete) passwordInput.focus();
    }
  }

  async function refresh() {
    const response = await request(table + '?select=id,topic,candidates,stage,updated_at,revision&order=updated_at.desc');
    const rows = await response.json();
    const list = $('teamList');
    list.replaceChildren();
    for (const row of rows) {
      const link = activeProject.doc.team;
      if (link?.base === base && link.id === row.id && link.revision !== row.revision) conflicts.add(row.id);
      const button = document.createElement('button');
      button.className = 'projectRow';
      const name = document.createElement('strong');
      name.textContent = row.topic || '제목 없는 월드컵';
      const details = document.createElement('small');
      const stage = {edit:'편집 중',play:'대결 중',done:'대결 완료'}[row.stage];
      details.textContent = '후보 ' + row.candidates + '개 · ' + stage + ' · ' + new Date(row.updated_at).toLocaleString('ko-KR');
      const action = document.createElement('span');
      action.textContent = '열기';
      button.append(name, details, action);
      button.onclick = () => run(() => openCup(row.id));
      const item = document.createElement('div');
      item.className = 'projectItem';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'copyCupLink';
      copy.textContent = '링크 복사';
      copy.setAttribute('aria-label', name.textContent + ' 링크 복사');
      copy.onclick = () => copyCupLink(row.id);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'deleteTopic';
      remove.textContent = '삭제';
      remove.setAttribute('aria-label', name.textContent + ' 공유본 삭제');
      remove.onclick = () => {
        pendingDelete = row;
        $('sharedTitle').textContent = name.textContent;
        status('');
        showAccount();
        passwordInput.focus();
      };
      item.append(button, copy, remove);
      list.append(item);
    }
    if (!rows.length) list.textContent = '아직 공유된 월드컵이 없어요.';
    status('');
  }

  async function deletionRpc(name, body, credentials = session) {
    const response = await request('/rest/v1/rpc/' + name, {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)
    }, credentials);
    return response.json();
  }

  async function deleteSharedCup(row, password) {
    const ticket = await deletionRpc('uju_prepare_delete', {
      cup_id: row.id, expected_revision: row.revision
    });
    let result = 'changed';
    if (ticket) {
      const response = await request('/auth/v1/token?grant_type=password', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({email:session.user.email, password})
      }, null);
      const proof = await response.json();
      try {
        result = await deletionRpc('uju_confirm_delete', {ticket}, proof);
      } finally {
        // Close only the temporary password session, even after a failed deletion.
        await request('/auth/v1/logout?scope=local', {method:'POST'}, proof).catch(() => {});
      }
    }
    if (result !== 'deleted' && result !== 'changed') {
      throw Error('삭제 요청이 만료됐어요. 비밀번호를 다시 입력해 주세요.');
    }
    pendingDelete = null;
    const deleted = result === 'deleted';
    if (deleted) {
      conflicts.delete(row.id);
      const link = activeProject.doc.team;
      if (link?.base === base && link.id === row.id) {
        delete activeProject.doc.team;
        save();
      }
    }
    $('teamList').replaceChildren();
    const message = deleted ? '공유본을 삭제했어요.' : '이미 수정되거나 삭제된 월드컵이에요. 최신 목록을 확인해 주세요.';
    try {
      await refresh();
      status(message, !deleted);
    } catch {
      status(message + ' 목록을 새로고침해 주세요.', true);
    }
  }

  async function digest(blob) {
    const hash = await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
  }

  async function upload(blob) {
    if (known.has(blob)) return known.get(blob);
    const hash = await digest(blob);
    await request(mediaPath + 'uju-media/' + hash, {
      method:'POST', headers:{'Content-Type':'application/octet-stream','x-upsert':'false'}, body:blob
    });
    known.set(blob, hash);
    return hash;
  }

  async function download(hash) {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw Error('저장된 이미지 주소를 확인해 주세요.');
    const response = await request(mediaPath + 'authenticated/uju-media/' + hash);
    const blob = await response.blob();
    if (await digest(blob) !== hash) throw Error('이미지를 온전히 불러오지 못했어요. 다시 열어 주세요.');
    return blob;
  }

  async function transfer(items, action) {
    const output = [];
    let next = 0, finished = 0, failure;
    async function worker() {
      while (!failure && next < items.length) {
        const index = next++;
        try {
          output[index] = await action(items[index]);
          status('이미지 전송 중 · ' + (++finished) + ' / ' + items.length);
        } catch (error) { failure = error; }
      }
    }
    await Promise.all(Array.from({length:Math.min(items.length,4)}, worker));
    if (failure) throw failure;
    return output;
  }

  // Reuse the native project format so files, PDF backups and shared cups agree.
  const media = doc => doc.entries.map(e => e.type === 'image' ? e.blob : e.poster).filter(Boolean);

  async function saveCup(copy) {
    const doc = snapshot();
    const previous = activeProject.doc.team;
    const update = !copy && previous?.base === base;
    const id = update ? previous.id : crypto.randomUUID();
    const revision = crypto.randomUUID();
    const file = makeProjectFile(doc);
    const prefix = await file.slice(0,12).arrayBuffer();
    const length = new DataView(prefix).getUint32(8);
    const header = JSON.parse(await file.slice(12,12+length).text());
    const hashes = await transfer(media(doc), upload);
    const record = {
      id, revision, topic:doc.topic, candidates:doc.entries.length,
      stage:doc.game ? (doc.game.champion ? 'done' : 'play') : 'edit',
      manifest:{header,hashes}
    };
    const query = update ? '?id=eq.' + encodeURIComponent(id) + '&revision=eq.' + encodeURIComponent(previous.revision) : '';
    const response = await request(table + query, {
      method:update ? 'PATCH' : 'POST',
      headers:{'Content-Type':'application/json',Prefer:'return=representation'},
      body:JSON.stringify(record)
    });
    const changes = await response.json();
    if (!changes.length) {
      conflicts.add(id);
      await refresh();
      throw Error('팀의 최신 저장본을 보호했어요. 내 작업은 새 사본으로 저장할 수 있어요.');
    }
    activeProject.doc.team = {base,id,revision};
    save();
    conflicts.delete(id);
    $('teamList').replaceChildren();
    status('팀에 저장했어요.');
    try { await refresh(); } catch { status('팀에 저장했어요. 목록은 새로고침해 주세요.'); return; }
    status('팀에 저장했어요. 링크 복사를 눌러 팀원에게 공유하세요.');
  }

  async function openCup(id) {
    const response = await request(table + '?id=eq.' + encodeURIComponent(id) + '&select=manifest,revision');
    const [row] = await response.json();
    if (!row) throw Error('공유한 월드컵을 찾을 수 없어요. 삭제됐거나 접근할 수 없는 링크예요.');
    const {header,hashes} = row.manifest;
    const parts = await transfer(hashes, download);
    const metadata = new TextEncoder().encode(JSON.stringify(header));
    const size = new DataView(new ArrayBuffer(4));
    size.setUint32(0,metadata.length);
    const doc = await readProjectFile(new Blob([projectMagic,size,metadata,...parts]));
    media(doc).forEach((blob,index) => known.set(blob,hashes[index]));
    doc.team = {base,id,revision:row.revision};
    loadProject(newProject(doc));
    save();
    conflicts.delete(id);
    dialog.close();
    notify('팀 월드컵을 열었어요.');
  }

  function openTeam() {
    status('');
    showAccount();
    dialog.showModal();
    if (session) run(openRequestedCup);
  }

  async function openRequestedCup() {
    if (!requestedCup) return refresh();
    try {
      status('공유한 월드컵을 여는 중…');
      await openCup(requestedCup);
    } catch (error) {
      if (session) {
        await refresh().catch(() => {});
        if (session) clearCupRoute();
      }
      throw error;
    }
  }

  $('openTeam').onclick = openTeam;
  document.querySelectorAll('.shareTeam').forEach(button => button.onclick = openTeam);
  function cancelDeletion() {
    pendingDelete = null;
    deleteForm.reset();
    status('');
    showAccount();
    $('refreshTeam').focus();
  }
  dialog.oncancel = event => {
    if (busy || pendingDelete) event.preventDefault();
    if (!busy && pendingDelete) cancelDeletion();
  };
  dialog.onclose = () => {
    if (requestedCup) clearCupRoute();
    pendingDelete = null;
    deleteForm.reset();
  };
  $('cancelSharedDelete').onclick = cancelDeletion;
  deleteForm.onsubmit = event => {
    event.preventDefault();
    if (busy || !pendingDelete || !session) return;
    const row = pendingDelete;
    const password = passwordInput.value;
    passwordInput.value = '';
    run(() => deleteSharedCup(row, password));
  };
  $('login').onsubmit = event => {
    event.preventDefault();
    const email = $('teamEmail').value.trim(), password = $('teamPassword').value;
    $('teamPassword').value = '';
    run(async () => {
      try { await authenticate('password',{email,password}); }
      catch (error) { session = null; throw error; }
      await openRequestedCup();
    });
  };
  $('logout').onclick = () => run(async () => {
    try { await request('/auth/v1/logout?scope=local',{method:'POST'}); }
    finally { session = null; $('login').reset(); conflicts.clear(); }
    status('로그아웃했어요.');
  });
  $('refreshTeam').onclick = () => run(refresh);
  $('pushTeam').onclick = () => run(() => saveCup(false));
  $('forkTeam').onclick = () => run(() => saveCup(true));
  if (route && !requestedCup) clearCupRoute();
  if (route === 'team') {
    openTeam();
    if (cupParam !== null && !requestedCup) status('공유 링크가 올바르지 않아요. 팀원에게 링크를 다시 요청해 주세요.', true);
  }
  if (route === 'local' || route === 'import') showProjects();
  if (route === 'import') $('importProject').focus();
}
