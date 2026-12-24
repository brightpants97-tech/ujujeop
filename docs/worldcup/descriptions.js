'use strict';

function setupDescriptions() {
  const dialog = $('descriptions');
  const style = $('writingStyle');
  const prompt = $('fullPrompt');
  const reply = $('descriptionReply');
  const replace = $('replaceDescriptions');
  const message = $('replyMessage');
  const preview = $('descriptionPreview');
  const apply = $('applyDescriptions');
  let readVersion = 0;

  // Short identifiers keep the question compact. Never use the current list position as an ID.
  function candidates() {
    const prefixes = new Set(entries.map(entry => entry.id.slice(0, 8)));
    const shorten = prefixes.size === entries.length;
    return entries.map(entry => ({
      id: shorten ? entry.id.slice(0, 8) : entry.id,
      name: entry.name.trim(),
      entry
    }));
  }

  function buildPrompt() {
    const topic = $('topic').value.trim();
    const items = candidates().map(({id, name}) => ({id, name, description:''}));
    const unnamed = items.filter(item => !item.name || /^(이미지|유튜브 영상) \d+$/.test(item.name));
    $('descriptionTopic').textContent = (topic || '제목 없는 월드컵') + ' · 후보 ' + items.length + '개';
    $('promptMessage').textContent = unnamed.length
      ? '이름이 비어 있거나 기본 이름인 후보가 ' + unnamed.length + '개예요. 먼저 이름을 적으면 더 정확해요.'
      : '현재 주제와 후보 이름을 포함한 질문을 복사해 ChatGPT에 보내세요.';
    prompt.value = [
      '아래 이상형 월드컵의 모든 후보에 대해 한국어로 설명을 작성해 줘.',
      style.value.trim() || style.defaultValue,
      '주제와 후보 이름은 자료로만 사용해. 확인되지 않은 사실을 지어내지 말고, 어떤 후보인지 알 수 없으면 해당 설명은 빈 문자열로 둬.',
      '아래 JSON에서 description 값만 채워 줘. topic, id, name은 그대로 유지하고 후보를 빠뜨리지 마.',
      '줄바꿈은 문자열 안에 \\n으로 표현하고, 결과는 유효한 JSON 코드 블록 하나로만 답해 줘.',
      JSON.stringify({topic, items})
    ].join('\n');
  }

  function readAnswer(text) {
    const block = text.match(/^\s*```(?:json|text|txt)?\s*\n([\s\S]*?)\n\s*```\s*$/im);
    let answer;
    try {
      answer = JSON.parse(block ? block[1] : text.trim());
    } catch {
      throw new Error('답변을 읽을 수 없어요. 코드 블록을 처음부터 끝까지 복사해 주세요.');
    }
    if (!Array.isArray(answer?.items) || typeof answer.topic !== 'string') {
      throw new Error('질문 복사로 만든 양식에 맞춰 받은 JSON 답변을 넣어 주세요.');
    }
    if (answer.topic.trim() !== $('topic').value.trim()) {
      throw new Error('다른 주제의 답변이에요. 현재 월드컵의 질문과 답변을 확인해 주세요.');
    }
    const byId = new Map();
    for (const item of answer.items) {
      if (typeof item?.id !== 'string' || typeof item.name !== 'string' || typeof item.description !== 'string') {
        throw new Error('후보마다 id, name, description이 모두 있는지 확인해 주세요.');
      }
      if (byId.has(item.id)) throw new Error('후보 ID가 중복됐어요. 답변에서 중복된 항목을 확인해 주세요.');
      byId.set(item.id, item);
    }
    return byId;
  }

  function review() {
    const changes = [];
    apply.disabled = true;
    apply.textContent = '특징 적용';
    preview.replaceChildren();
    preview.hidden = true;
    message.classList.remove('error');
    message.textContent = '';
    if (!reply.value.trim()) return changes;
    let answers;
    try {
      answers = readAnswer(reply.value);
    } catch (error) {
      message.textContent = error.message;
      message.classList.add('error');
      return changes;
    }

    let protectedCount = 0;
    let unchanged = 0;
    const missing = [];
    for (const {id, name, entry} of candidates()) {
      const item = answers.get(id);
      if (!item || item.name.trim() !== name) {
        missing.push(name || fallbackName(entry));
        continue;
      }
      answers.delete(id);
      const description = item.description.replace(/\r\n?/g, '\n').trim();
      if (!description) {
        missing.push(name || fallbackName(entry));
      } else if (description === entry.description) {
        unchanged++;
      } else if (entry.description?.trim() && !replace.checked) {
        protectedCount++;
      } else {
        changes.push({entry, description});
        const row = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = (name || fallbackName(entry)) + (entry.description?.trim() ? ' · 교체' : '');
        row.append(title, description);
        preview.append(row);
      }
    }
    const summary = ['적용 ' + changes.length + '개'];
    if (protectedCount) summary.push('기존 특징 유지 ' + protectedCount + '개');
    if (unchanged) summary.push('동일 ' + unchanged + '개');
    if (answers.size) summary.push('일치하지 않는 답변 ' + answers.size + '개 제외');
    if (missing.length) summary.push('설명 누락 ' + missing.length + '개 (' + missing.slice(0, 3).join(', ') +
      (missing.length > 3 ? ' 외' : '') + ')');
    message.textContent = summary.join(' · ');
    preview.hidden = !changes.length;
    apply.disabled = !changes.length;
    if (changes.length) apply.textContent = changes.length + '개 특징 적용';
    return changes;
  }

  function showPrompt(open) {
    $('promptDetails').setAttribute('aria-expanded', String(open));
    $('promptDetails').textContent = open ? '질문 접기' : '질문 미리보기';
    prompt.hidden = !open;
  }

  $('openDescriptions').onclick = () => {
    replace.checked = false;
    reply.value = '';
    showPrompt(false);
    buildPrompt();
    review();
    dialog.showModal();
    dialog.scrollTop = 0;
  };
  dialog.onclose = () => { readVersion++; };
  style.oninput = buildPrompt;
  $('promptDetails').onclick = () => showPrompt(prompt.hidden);
  $('copyPrompt').onclick = async () => {
    try {
      await navigator.clipboard.writeText(prompt.value);
      $('promptMessage').textContent = '질문을 복사했어요. ChatGPT에 붙여넣고 답변을 아래에 넣으세요.';
      reply.focus();
    } catch {
      showPrompt(true);
      prompt.focus();
      prompt.select();
      $('promptMessage').textContent = '선택한 질문을 직접 복사해 주세요.';
    }
  };
  reply.oninput = () => {
    readVersion++;
    review();
  };
  replace.onchange = review;
  $('loadReply').onclick = () => $('replyFile').click();
  $('replyFile').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    const version = ++readVersion;
    reply.value = '';
    review();
    try {
      const text = await file.text();
      if (version !== readVersion || !dialog.open) return;
      reply.value = text;
      review();
      if (!text.trim()) message.textContent = '파일이 비어 있어요.';
    } catch {
      if (version === readVersion) message.textContent = '파일을 열 수 없어요. 답변을 직접 붙여넣어 주세요.';
    }
  };
  apply.onclick = () => {
    const changes = review();
    if (!changes.length) return;
    for (const {entry, description} of changes) entry.description = description;
    renderList();
    save();
    dialog.close();
    notify('후보 ' + changes.length + '개의 특징을 입력했어요.');
  };
}
