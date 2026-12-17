// Keep original image bytes outside the JSON header so large photos need no base64 copy.
const projectMagic = 'PICKCUP1';
const projectFormat = 'application/octet-stream';

// A bye is last in the draw but first in the following round.
function roundPool(round) {
  return round.size % 2 ? [...round.pairs, round.next[0]] : round.pairs;
}

function advancedFrom(pool, survivors, candidates) {
  if (!Array.isArray(pool) || pool.length <= survivors.length ||
      Math.ceil(pool.length / 2) !== survivors.length ||
      new Set(pool).size !== pool.length || !pool.every(id => candidates.has(id))) return false;
  const bye = pool.length % 2;
  if (bye && pool[pool.length - 1] !== survivors[0]) return false;
  for (let i = 0; i < pool.length - bye; i += 2) {
    const winner = survivors[bye + i / 2];
    if (winner !== pool[i] && winner !== pool[i + 1]) return false;
  }
  return true;
}

function packGame(round) {
  if (!round) return null;
  return {
    size: round.size, index: round.index,
    pairs: round.pairs.map(entry => entry.id),
    next: round.next.map(entry => entry.id),
    previousRounds: round.previousRounds.map(pool => pool.map(entry => entry.id)),
    champion: round.champion?.id ?? null
  };
}
function unpackGame(state, candidates, seeds = null) {
  if (state === null) return null;
  const ids = new Map(candidates.map(entry => [entry.id, entry]));
  const valid = test => { if (!test) throw Error('대진 기록을 읽을 수 없어요.'); };
  valid(state && Array.isArray(state.pairs) && Array.isArray(state.next));
  const {size, index, pairs, next, champion} = state;
  valid(Number.isSafeInteger(size) && size >= 2 &&
        size <= 2 ** Math.ceil(Math.log2(candidates.length)));
  valid(pairs.length >= 2 && pairs.length <= size && pairs.length % 2 === 0 &&
        Number.isInteger(index) && index >= 0 && index <= pairs.length && index % 2 === 0);
  const pairIds = new Set(pairs);
  valid(pairIds.size === pairs.length && new Set(next).size === next.length &&
        [...pairs, ...next].every(id => ids.has(id)));
  const legacy = size-pairs.length>1;
  valid(!legacy || Number.isInteger(Math.log2(size)));
  const byes = legacy ? (size-pairs.length)/2 : size-pairs.length;
  valid(Number.isInteger(byes) && pairs.length+byes<=candidates.length);
  valid(next.length === byes + index / 2 && next.slice(0, byes).every(id => !pairIds.has(id)));
  for (let i = 0; i < index; i += 2) {
    valid(pairs.slice(i, i + 2).includes(next[byes + i / 2]));
  }
  valid(champion === null ? index < pairs.length :
        size === 2 && index === 2 && next.length === 1 && next[0] === champion);
  // Older saves put several entrants in the next round automatically. Pair them
  // after the existing matches, retaining every winner already chosen.
  const waiting=next.slice(0,byes);
  const playable=waiting.length-waiting.length%2;
  const activePairs=pairs.concat(waiting.slice(0,playable));
  const advancing=waiting.slice(playable).concat(next.slice(byes));
  const round = {
    size: pairs.length + byes, index,
    pairs: activePairs.map(id => ids.get(id)),
    next: advancing.map(id => ids.get(id)),
    champion: champion === null ? null : ids.get(champion),
    previousRounds: []
  };
  let survivors = roundPool(round).map(entry => entry.id);
  const history = state.previousRounds ?? [];
  valid(Array.isArray(history));
  for (let i = history.length - 1; i >= 0; i--) {
    valid(advancedFrom(history[i], survivors, ids));
    survivors = history[i];
  }
  round.previousRounds = history.map(pool => pool.map(id => ids.get(id)));
  // Older projects can recover the first round if the saved seeds prove every pairing.
  if (!state.previousRounds && advancedFrom(seeds, survivors, ids)) {
    round.previousRounds.push(seeds.map(id => ids.get(id)));
  }
  return round;
}
function makeProjectFile(doc) {
  const images = [];
  const candidates = doc.entries.map(entry => {
    const {id, name, type} = entry;
    const description = entry.description || '';
    if (type === 'video') {
      const video={id, name, description, type, video:entry.video, start:entry.start || 0};
      if(entry.poster){
        video.poster={mime:entry.poster.type,bytes:entry.poster.size};
        images.push(entry.poster);
      }
      return video;
    }
    images.push(entry.blob);
    return {id, name, description, type, mime:entry.blob.type, bytes:entry.blob.size};
  });
  const header = new TextEncoder().encode(JSON.stringify({topic:doc.topic, entries:candidates, game:doc.game, seeds:doc.seeds??null}));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, header.length);
  return new Blob([projectMagic, length, header, ...images], {type:projectFormat});
}
async function readProjectFile(file) {
  const requireValid = flag => { if (!flag) throw Error('올바른 PickCup 파일인지 확인해 주세요.'); };
  const prefix = await file.slice(0, 12).arrayBuffer();
  requireValid(prefix.byteLength === 12 && new TextDecoder().decode(prefix.slice(0, 8)) === projectMagic);
  const length = new DataView(prefix).getUint32(8);
  let offset = 12 + length;
  requireValid(length > 0 && offset <= file.size);
  const meta = JSON.parse(await file.slice(12, offset).text());
  requireValid(meta && typeof meta.topic === 'string' && Array.isArray(meta.entries));
  const ids = new Set();
  const candidates = meta.entries.map(entry => {
    requireValid(entry && typeof entry.id === 'string' && entry.id.length > 0 &&
      !ids.has(entry.id) && typeof entry.name === 'string');
    const {id, name, type} = entry;
    ids.add(id);
    const description = entry.description ?? '';
    requireValid(typeof description === 'string');
    if (type === 'video') {
      requireValid(typeof entry.video === 'string' && /^[\w-]{11}$/.test(entry.video) &&
        Number.isSafeInteger(entry.start) && entry.start >= 0);
      const result={id, name, description, type, video:entry.video, start:entry.start};
      if(entry.poster){
        const {mime,bytes}=entry.poster;
        requireValid(typeof mime==='string' && /^image\/[\w.+-]+$/i.test(mime) && Number.isSafeInteger(bytes) && bytes>=0 && bytes<=file.size-offset);
        result.poster=file.slice(offset,offset+bytes,mime);
        offset+=bytes;
      }
      return result;
    }
    requireValid(type === 'image' && typeof entry.mime === 'string' && /^image\/[\w.+-]+$/i.test(entry.mime) &&
      Number.isSafeInteger(entry.bytes) && entry.bytes >= 0 && entry.bytes <= file.size - offset);
    const blob = file.slice(offset, offset + entry.bytes, entry.mime);
    offset += entry.bytes;
    return {id, name, description, type, blob};
  });
  requireValid(offset === file.size);
  unpackGame(meta.game, candidates);
  const seeds=meta.seeds??null;
  requireValid(seeds===null || (Array.isArray(seeds) && seeds.length===ids.size && new Set(seeds).size===ids.size && seeds.every(id=>ids.has(id))));
  return {topic:meta.topic, entries:candidates, game:meta.game,seeds};
}

