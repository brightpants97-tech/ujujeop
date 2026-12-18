'use strict';

function setupPairImage() {
  const dialog = $('pairDialog');
  const preview = $('pairCanvas');
  const select = $('pairSelect');
  const widthInput = $('frameWidth');
  const heightInput = $('frameHeight');
  const preset = $('framePreset');
  const zoom = [$('zoomLeft'), $('zoomRight')];
  const saveButton = $('savePair');
  const storageKey = 'pickcup/pair-frame';
  const positions = new WeakMap();
  let pairs = [];
  let images = [];
  let views = [];
  let loading;
  let loadError = '';
  let drag;
  let saving = false;

  function readFrame() {
    const width = widthInput.valueAsNumber;
    const height = heightInput.valueAsNumber;
    if (!widthInput.validity.valid || !heightInput.validity.valid ||
        width * height > 16777216) return null;
    return {width, height};
  }

  function setFrame(value) {
    const [width, height] = value.split('x');
    widthInput.value = width;
    heightInput.value = height;
    if (!readFrame()) {
      widthInput.value = 1920;
      heightInput.value = 1080;
    }
    syncFrame();
  }

  function syncFrame() {
    const value = widthInput.value + 'x' + heightInput.value;
    preset.value = value;
    if (!preset.value) preset.value = 'custom';
    if (dialog.open) updatePreview();
  }

  function status(message, error = false) {
    $('frameStatus').textContent = message;
    $('frameStatus').classList.toggle('error', error);
  }

  // Calculate the crop in source pixels. The preview and the PNG use the same crop.
  function sourceRect(side, frame) {
    const image = images[side];
    const view = views[side];
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const scale = Math.max(frame.width / 2 / width, frame.height / height) * view.zoom;
    const cropWidth = Math.min(width, frame.width / 2 / scale);
    const cropHeight = Math.min(height, frame.height / scale);
    return {cropWidth, cropHeight, extraX:width - cropWidth, extraY:height - cropHeight};
  }

  function draw(canvas, frame) {
    const ctx = canvas.getContext('2d');
    const half = canvas.width / 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    images.forEach((image, side) => {
      const {cropWidth, cropHeight, extraX, extraY} = sourceRect(side, frame);
      const {x, y} = views[side];
      ctx.drawImage(image, x * extraX, y * extraY, cropWidth, cropHeight,
        side * half, 0, half, canvas.height);
    });
  }

  function updatePreview() {
    const frame = readFrame();
    const ready = images.length === 2 && !!frame;
    drag = null;
    status('');
    saveButton.disabled = !ready || saving;
    preview.hidden = !ready;
    $('resetFrame').disabled = !ready;
    $('frameNote').textContent = '';
    zoom.forEach((slider, side) => {
      slider.disabled = !ready;
      slider.value = Math.round(100 * views[side].zoom);
    });
    if (!ready) {
      $('frameMessage').textContent = !frame
        ? '가로는 짝수로, 세로는 양의 정수로 입력하세요. 한 변은 최대 8,192px, 전체는 1,678만 화소 이하입니다.'
        : loadError || '이미지를 불러오는 중…';
      return;
    }
    $('frameMessage').textContent = '';
    $('frameNote').textContent = '한쪽 크기 ' + frame.width / 2 + ' × ' + frame.height +
      'px · 각 이미지를 드래그해 보이는 위치를 조절하세요.';
    const scale = Math.min(1, 1440 / frame.width, 1080 / frame.height);
    preview.width = Math.max(2, Math.round(frame.width * scale / 2) * 2);
    preview.height = Math.max(1, Math.round(frame.height * scale));
    preview.style.setProperty('--preview-width', (42 * frame.width / frame.height) + 'dvh');
    preview.style.aspectRatio = frame.width + ' / ' + frame.height;
    draw(preview, frame);
  }

  function clearPictures() {
    loading?.abort();
    images.forEach(image => image.close?.());
    images = [];
    drag = null;
  }

  async function loadPair() {
    clearPictures();
    loadError = '';
    const pair = pairs[select.selectedIndex];
    views = pair.map(entry => {
      if (!positions.has(entry)) positions.set(entry, {x:0.5, y:0.5, zoom:1});
      return positions.get(entry);
    });
    updatePreview();
    loading = new AbortController();
    const {signal} = loading;
    const results = await Promise.allSettled(pair.map(entry => candidatePicture(entry, signal)));
    const failure = results.find(result => result.status === 'rejected');
    if (signal.aborted || failure) {
      results.forEach(result => result.value?.close?.());
      if (!signal.aborted) {
        const message = failure.reason?.message;
        loadError = message?.startsWith('「') ? message : '이미지를 열 수 없어요. 후보 파일을 확인하세요.';
        updatePreview();
      }
      return;
    }
    images = results.map(result => result.value);
    updatePreview();
  }

  function openPairs(rows) {
    pairs = rows;
    select.replaceChildren();
    rows.forEach(([left, right], index) => {
      const title = (index + 1) + '번째 대결 · ' + (left.name || fallbackName(left)) +
        ' vs ' + (right.name || fallbackName(right));
      select.add(new Option(title, String(index)));
    });
    select.hidden = rows.length === 1;
    dialog.showModal();
    loadPair();
  }

  $('seedImage').onclick = () => {
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const rows = firstRoundRows(seedOrder.map(id => byId.get(id)));
    openPairs(rows.filter(row => row.length === 2));
  };
  $('gameImage').onclick = () => openPairs([game.pairs.slice(game.index, game.index + 2)]);
  dialog.onclose = () => {
    clearPictures();
    pairs = [];
    views = [];
    select.replaceChildren();
    preview.width = 0;
  };

  select.onchange = loadPair;
  preset.onchange = () => {
    if (preset.value === 'custom') {
      widthInput.focus();
      widthInput.select();
    } else setFrame(preset.value);
  };
  widthInput.oninput = heightInput.oninput = syncFrame;
  zoom.forEach((slider, side) => {
    slider.oninput = () => {
      views[side].zoom = slider.valueAsNumber / 100;
      status('');
      draw(preview, readFrame());
    };
  });
  $('resetFrame').onclick = () => {
    views.forEach(view => Object.assign(view, {x:0.5, y:0.5, zoom:1}));
    updatePreview();
  };

  preview.onpointerdown = event => {
    if (event.button !== 0 || drag || saving) return;
    const box = preview.getBoundingClientRect();
    const side = event.clientX < box.left + box.width / 2 ? 0 : 1;
    preview.setPointerCapture(event.pointerId);
    drag = {side, box, id:event.pointerId, startX:event.clientX, startY:event.clientY,
      x:views[side].x, y:views[side].y};
  };
  preview.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    const frame = readFrame();
    const {side, box, startX, startY, x, y} = drag;
    const {cropWidth, cropHeight, extraX, extraY} = sourceRect(side, frame);
    const clamp = value => Math.max(0, Math.min(1, value));
    if (extraX > 0.001) views[side].x = clamp(x - (event.clientX - startX) * cropWidth / (box.width / 2 * extraX));
    if (extraY > 0.001) views[side].y = clamp(y - (event.clientY - startY) * cropHeight / (box.height * extraY));
    status('');
    draw(preview, frame);
  };
  preview.onlostpointercapture = () => { drag = null; };

  saveButton.onclick = async () => {
    const frame = readFrame();
    if (saving || !frame || images.length !== 2) return;
    const round = game ? $('round').textContent : '첫 라운드';
    const number = game ? game.index / 2 + 1 : select.selectedIndex + 1;
    const name = $('topic').value.trim() || '월드컵';
    const topic = round + '-' + String(number).padStart(2, '0') + '-' + name;
    const canvas = document.createElement('canvas');
    const {signal} = loading;
    saving = true;
    drag = null;
    const controls = dialog.querySelectorAll('input,select,#resetFrame,#savePair');
    controls.forEach(control => control.disabled = true);
    status('PNG 만드는 중…');
    try {
      canvas.width = frame.width;
      canvas.height = frame.height;
      draw(canvas, frame);
      const blob = await canvasBlob(canvas, 'image/png');
      if (signal.aborted) return;
      downloadDocument(blob, {topic}, 'png');
      try { localStorage.setItem(storageKey, frame.width + 'x' + frame.height); } catch {}
      status('PNG 저장을 요청했어요.');
    } catch {
      if (!signal.aborted) status('PNG를 만들 수 없어요. 프레임 크기를 줄여 다시 시도하세요.', true);
    } finally {
      canvas.width = 0;
      saving = false;
      controls.forEach(control => control.disabled = false);
      saveButton.disabled = images.length !== 2 || !readFrame();
    }
  };

  let lastFrame;
  try { lastFrame = localStorage.getItem(storageKey); } catch {}
  setFrame(lastFrame || '1920x1080');
}
