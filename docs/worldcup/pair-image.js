'use strict';

function setupPairImage() {
  const dialog = $('pairDialog');
  const preview = $('pairCanvas');
  const select = $('pairSelect');
  const widthInput = $('frameWidth');
  const heightInput = $('frameHeight');
  const preset = $('framePreset');
  const zoom = [$('zoomLeft'), $('zoomRight')];
  const fit = [$('fitLeft'), $('fitRight')];
  const backdrop = document.createElement('canvas');
  const background = backdrop.getContext('2d');
  backdrop.width = backdrop.height = 'filter' in background ? 128 : 16;
  const saveButton = $('savePair');
  const copyButton = $('copyPair');
  const quickCopy = $('copyGame');
  const modifier = $('pasteKey').textContent;
  const copied = '이미지를 복사했어요. ' + modifier + '+V로 붙여넣으세요.';
  for (const button of [copyButton, quickCopy]) {
    button.title = '대진 이미지 복사 (' + modifier + '+C)';
    button.setAttribute('aria-keyshortcuts', modifier === '⌘' ? 'Meta+C' : 'Control+C');
  }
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
  function sourceRect(image, view, frame) {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const scale = Math.max(frame.width / 2 / width, frame.height / height) * view.zoom;
    const cropWidth = Math.min(width, frame.width / 2 / scale);
    const cropHeight = Math.min(height, frame.height / scale);
    return {cropWidth, cropHeight, extraX:width - cropWidth, extraY:height - cropHeight};
  }

  function drawFullImage(ctx, image, frame, left, half, height) {
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    const scale = Math.min(half / sourceWidth, height / sourceHeight);
    const fitWidth = Math.min(half, sourceWidth * scale);
    const fitHeight = Math.min(height, sourceHeight * scale);

    // Blur a small center crop and sample its interior to avoid faded borders.
    const size = backdrop.width;
    const {cropWidth, cropHeight, extraX, extraY} = sourceRect(image, {zoom:1}, frame);
    background.fillStyle = '#181818';
    background.fillRect(0, 0, size, size);
    background.save();
    background.filter = 'blur(6px)';
    background.globalAlpha = 0.75;
    background.drawImage(image, extraX / 2, extraY / 2, cropWidth, cropHeight, 0, 0, size, size);
    background.restore();
    ctx.drawImage(backdrop, size / 8, size / 8, size * 0.75, size * 0.75, left, 0, half, height);
    ctx.drawImage(image, left + (half - fitWidth) / 2, (height - fitHeight) / 2, fitWidth, fitHeight);
  }

  function draw(canvas, frame, pictures = images, crops = views) {
    const ctx = canvas.getContext('2d');
    const half = canvas.width / 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    pictures.forEach((image, side) => {
      if (crops[side].fit) {
        drawFullImage(ctx, image, frame, side * half, half, canvas.height);
        return;
      }
      const {cropWidth, cropHeight, extraX, extraY} = sourceRect(image, crops[side], frame);
      const {x, y} = crops[side];
      ctx.drawImage(image, x * extraX, y * extraY, cropWidth, cropHeight,
        side * half, 0, half, canvas.height);
    });
  }

  function updatePreview() {
    const frame = readFrame();
    const ready = images.length === 2 && !!frame;
    drag = null;
    status('');
    copyButton.disabled = saveButton.disabled = !ready || saving;
    preview.hidden = !ready;
    preview.style.cursor = '';
    $('resetFrame').disabled = !ready;
    $('frameNote').textContent = '';
    zoom.forEach((slider, side) => {
      fit[side].disabled = !ready;
      fit[side].checked = views[side].fit;
      slider.disabled = !ready || views[side].fit;
      slider.value = views[side].fit ? 100 : Math.round(100 * views[side].zoom);
    });
    if (!ready) {
      $('frameMessage').textContent = !frame
        ? '가로는 짝수로, 세로는 양의 정수로 입력하세요. 한 변은 최대 8,192px, 전체는 1,678만 화소 이하입니다.'
        : loadError || '이미지를 불러오는 중…';
      return;
    }
    $('frameMessage').textContent = '';
    $('frameNote').textContent = '한쪽 크기 ' + frame.width / 2 + ' × ' + frame.height +
      'px · ' + (views.some(view => view.fit)
        ? '전체 보기는 사진을 원본 비율로 보여주고 남는 공간을 흐린 배경으로 채워요.'
        : '이미지를 드래그해 위치를 조절하세요. 사진이 잘리면 전체 보기를 켜세요.');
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

  function pairViews(pair) {
    return pair.map(entry => {
      if (!positions.has(entry)) positions.set(entry, {x:0.5, y:0.5, zoom:1, fit:false});
      return positions.get(entry);
    });
  }

  async function picturesFor(pair, signal) {
    const results = await Promise.allSettled(pair.map(entry => candidatePicture(entry, signal)));
    const failure = results.find(result => result.status === 'rejected');
    if (signal.aborted || failure) {
      results.forEach(result => result.value?.close?.());
      const message = failure?.reason?.message;
      throw new Error(message?.startsWith('「') ? message : '이미지를 열 수 없어요. 후보 파일을 확인하세요.');
    }
    return results.map(result => result.value);
  }

  async function loadPair() {
    clearPictures();
    loadError = '';
    const pair = pairs[select.selectedIndex];
    views = pairViews(pair);
    updatePreview();
    loading = new AbortController();
    const {signal} = loading;
    try {
      const loaded = await picturesFor(pair, signal);
      if (signal.aborted) return loaded.forEach(image => image.close?.());
      images = loaded;
    } catch (error) {
      if (signal.aborted) return;
      loadError = error.message;
    }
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
    fit[side].onchange = () => {
      views[side].fit = fit[side].checked;
      updatePreview();
    };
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
    if (views[side].fit) return;
    preview.setPointerCapture(event.pointerId);
    drag = {side, box, id:event.pointerId, startX:event.clientX, startY:event.clientY,
      x:views[side].x, y:views[side].y};
  };
  preview.onpointermove = event => {
    if (!drag) {
      const side = event.offsetX < preview.clientWidth / 2 ? 0 : 1;
      preview.style.cursor = views[side].fit ? 'default' : '';
      return;
    }
    if (drag.id !== event.pointerId) return;
    const frame = readFrame();
    const {side, box, startX, startY, x, y} = drag;
    const {cropWidth, cropHeight, extraX, extraY} = sourceRect(images[side], views[side], frame);
    const clamp = value => Math.max(0, Math.min(1, value));
    if (extraX > 0.001) views[side].x = clamp(x - (event.clientX - startX) * cropWidth / (box.width / 2 * extraX));
    if (extraY > 0.001) views[side].y = clamp(y - (event.clientY - startY) * cropHeight / (box.height * extraY));
    status('');
    draw(preview, frame);
  };
  preview.onlostpointercapture = () => { drag = null; };

  async function renderPng(frame, pictures, crops) {
    const canvas = document.createElement('canvas');
    try {
      canvas.width = frame.width;
      canvas.height = frame.height;
      draw(canvas, frame, pictures, crops);
      return await canvasBlob(canvas, 'image/png');
    } catch {
      throw new Error('PNG를 만들 수 없어요. 프레임 크기를 줄여 다시 시도하세요.');
    } finally {
      canvas.width = 0;
    }
  }

  function rememberFrame(frame) {
    try { localStorage.setItem(storageKey, frame.width + 'x' + frame.height); } catch {}
  }

  async function copyPng(createPng) {
    if (!navigator.clipboard?.write || !window.ClipboardItem) {
      throw new Error('이 브라우저에서는 이미지 복사를 지원하지 않아요. PNG 저장을 이용해 주세요.');
    }
    // Start the write during the click, even if the images still need to load.
    const pending = createPng();
    let renderError;
    pending.catch(error => { renderError = error; });
    try {
      await navigator.clipboard.write([new ClipboardItem({'image/png':pending})]);
    } catch {
      throw renderError || new Error('이미지 복사가 차단됐어요. 클립보드 권한을 확인하거나 PNG 저장을 이용해 주세요.');
    }
  }

  async function exportPreview(copy) {
    const frame = readFrame();
    if (saving || !frame || images.length !== 2) return;
    const {signal} = loading;
    saving = true;
    drag = null;
    const controls = dialog.querySelectorAll('input,select,#resetFrame,#savePair,#copyPair');
    controls.forEach(control => control.disabled = true);
    status(copy ? '이미지 복사 중…' : 'PNG 만드는 중…');
    try {
      if (copy) {
        await copyPng(() => renderPng(frame, images, views));
      } else {
        const round = game ? $('round').textContent : '첫 라운드';
        const number = game ? game.index / 2 + 1 : select.selectedIndex + 1;
        const name = $('topic').value.trim() || '월드컵';
        const topic = round + '-' + String(number).padStart(2, '0') + '-' + name;
        const blob = await renderPng(frame, images, views);
        if (signal.aborted) return;
        downloadDocument(blob, {topic}, 'png');
      }
      rememberFrame(frame);
      if (!signal.aborted) status(copy ? copied : 'PNG 저장을 요청했어요.');
    } catch (error) {
      if (!signal.aborted) status(error.message, true);
    } finally {
      saving = false;
      controls.forEach(control => control.disabled = false);
      if (signal.aborted && dialog.open) {
        updatePreview();
      } else {
        zoom.forEach((slider, side) => slider.disabled = !!views[side]?.fit);
      }
      copyButton.disabled = saveButton.disabled = images.length !== 2 || !readFrame();
    }
  }

  saveButton.onclick = () => exportPreview(false);
  copyButton.onclick = () => exportPreview(true);
  quickCopy.onclick = async () => {
    if (!game || game.champion || quickCopy.disabled) return;
    const frame = readFrame();
    if (!frame) return notify('프레임·저장에서 이미지 크기를 확인하세요.');
    const pair = game.pairs.slice(game.index, game.index + 2);
    const crops = pairViews(pair).map(view => ({...view}));
    const controller = new AbortController();
    quickCopy.disabled = true;
    notify('이미지 복사 중…');
    try {
      await copyPng(async () => {
        const pictures = await picturesFor(pair, controller.signal);
        try {
          return await renderPng(frame, pictures, crops);
        } finally {
          pictures.forEach(image => image.close?.());
        }
      });
      rememberFrame(frame);
      notify(copied);
    } catch (error) {
      notify(error.message);
    } finally {
      controller.abort();
      quickCopy.disabled = false;
    }
  };

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) ||
        event.code !== 'KeyC' || event.target.isContentEditable || !window.getSelection()?.isCollapsed ||
        event.target.closest('textarea, input:not([type=range])')) return;
    const button = dialog.open ? copyButton : quickCopy;
    if (!dialog.open && (!game || game.champion || $('game').hidden || document.querySelector('dialog[open]'))) return;
    if (button.disabled) return;
    event.preventDefault();
    if (!event.repeat) button.click();
  });

  let lastFrame;
  try { lastFrame = localStorage.getItem(storageKey); } catch {}
  setFrame(lastFrame || '1920x1080');
}
