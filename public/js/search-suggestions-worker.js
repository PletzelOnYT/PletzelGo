let model, ngrams, queries, topicSet, topicPopularity, firstWords, loading;
const cache = new Map();
const alphabet = ' abcdefghijklmnopqrstuvwxyz0123456789-?';
function decodeNgrams(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer);
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== 'GLNG1') throw Error('invalid Glinter model');
  let offset = 41;
  const readVarint = () => {
    let value = 0, multiplier = 1, byte;
    do { byte = bytes[offset++]; value += (byte & 127) * multiplier; multiplier *= 128; } while (byte & 128);
    return value;
  };
  const levels = [];
  for (let order = 0; order <= 8; order++) {
    const length = view.getUint32(5 + order * 4, true);
    const keys = new Float64Array(length), counts = new Uint32Array(length);
    let key = 0;
    for (let i = 0; i < length; i++) {
      key += readVarint();
      keys[i] = key;
      counts[i] = readVarint();
    }
    levels.push({ keys, counts });
  }
  if (offset !== bytes.length) throw Error('invalid Glinter model length');
  const total = levels[0].counts.reduce((sum, count) => sum + count, 0);
  const base = Float32Array.from({ length: alphabet.length }, (_, i) =>
    (lookupCount(levels[0], i + 1 + 40) + .5) / (total + .5 * alphabet.length));
  return { levels, base };
}
function lookupCount(level, key) {
  const keys = level.keys;
  let low = 0, high = keys.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (keys[middle] < key) low = middle + 1;
    else high = middle;
  }
  return low < keys.length && keys[low] === key ? level.counts[low] : 0;
}
function ngramProbabilities(prefix) {
  const context = (' '.repeat(8) + prefix.toLowerCase()).slice(-8);
  let probabilities = ngrams.base;
  for (let order = 1; order <= 8; order++) {
    const stem = context.slice(-order);
    let key = 1;
    for (const char of stem) key = key * 40 + Math.max(0, alphabet.indexOf(char)) + 1;
    const counts = new Float32Array(alphabet.length);
    let total = 0, types = 0;
    for (let i = 0; i < counts.length; i++) {
      const count = lookupCount(ngrams.levels[order], key * 40 + i + 1);
      counts[i] = count;
      total += count;
      if (count) types++;
    }
    if (total) {
      const smoothing = 12 * types;
      probabilities = counts.map((count, i) => (count + smoothing * probabilities[i]) / (total + smoothing));
    }
  }
  return probabilities;
}
function mergeSorted(lists) {
  const offsets = lists.map(() => 0), result = [];
  for (;;) {
    let smallest = null;
    for (let i = 0; i < lists.length; i++) {
      const value = lists[i][offsets[i]];
      if (value !== undefined && (smallest === null || value < smallest)) smallest = value;
    }
    if (smallest === null) break;
    if (result[result.length - 1] !== smallest) result.push(smallest);
    for (let i = 0; i < lists.length; i++) {
      if (lists[i][offsets[i]] === smallest) offsets[i]++;
    }
  }
  return result;
}
async function load() {
  if (loading) return loading;
  loading = Promise.allSettled([
    fetch('/models/glinter-model.json').then(r => { if (!r.ok) throw Error('model unavailable'); return r.json(); }),
    fetch('/models/queries.json').then(r => { if (!r.ok) throw Error('corpus unavailable'); return r.json(); }),
    fetch('/models/topics.json').then(r => { if (!r.ok) throw Error('topics unavailable'); return r.json(); }),
    fetch('/models/simple-topics.json').then(r => { if (!r.ok) throw Error('simple topics unavailable'); return r.json(); }),
    fetch('/models/topic-popularity.json').then(r => { if (!r.ok) throw Error('popularity unavailable'); return r.json(); }),
    fetch('/models/glinter-ngrams.bin.gz').then(async r => {
      if (!r.ok || !r.body || typeof DecompressionStream === 'undefined') throw Error('local Glinter model unavailable');
      const data = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      return decodeNgrams(data);
    })
  ]).then(([modelResult, corpusResult, topicsResult, simpleResult, popularityResult, ngramResult]) => {
    if (corpusResult.status !== 'fulfilled') throw Error('corpus unavailable');
    const topics = topicsResult.status === 'fulfilled' ? topicsResult.value : [];
    const simpleTopics = simpleResult.status === 'fulfilled' ? simpleResult.value : [];
    const weights = modelResult.status === 'fulfilled' ? modelResult.value : null; const decode = tensor => {
      const bytes = atob(tensor.data);
      return Float32Array.from(bytes, character => ((character.charCodeAt(0) << 24) >> 24) * tensor.scale);
    };
    if (weights) model = { ...weights, embedding: decode(weights.embedding), w1: decode(weights.w1),
      b1: decode(weights.b1), wmid: decode(weights.wmid), bmid: decode(weights.bmid),
      w2: decode(weights.w2), b2: decode(weights.b2) };
    ngrams = ngramResult.status === 'fulfilled' ? ngramResult.value : null;
    queries = mergeSorted([corpusResult.value, topics, simpleTopics]);
    topicSet = new Set(topics.concat(simpleTopics));
    topicPopularity = popularityResult.status === 'fulfilled' ? popularityResult.value : {};
    firstWords = new Map();
    for (const query of queries) {
      const word = query.split(/[\s?]/, 1)[0];
      if (word.length > 2) firstWords.set(word, (firstWords.get(word) || 0) + 1);
    }
  });
  return loading;
}
function nextCharacter(prefix) {
  const m = model, alphabet = m.alphabet;
  const { contextLength: n, embeddingSize: e, hiddenSize: h } = m;
  const chars = (' '.repeat(n) + prefix.toLowerCase()).slice(-n).split('').map(c => Math.max(0, alphabet.indexOf(c)));
  const x = new Float32Array(n * e);
  for (let i=0;i<n;i++) x.set(m.embedding.subarray(chars[i]*e, chars[i]*e+e),i*e);
  const hidden = new Float32Array(h);
  for (let j=0;j<h;j++) { let value=m.b1[j]; for(let i=0;i<x.length;i++)value+=x[i]*m.w1[i*h+j];hidden[j]=Math.tanh(value); }
  const second = new Float32Array(h);
  for (let j=0;j<h;j++) { let value=m.bmid[j]; for(let i=0;i<h;i++)value+=hidden[i]*m.wmid[i*h+j];second[j]=Math.tanh(value); }
  const logits = new Float32Array(alphabet.length);
  for (let j=0;j<logits.length;j++){let value=m.b2[j];for(let i=0;i<h;i++)value+=second[i]*m.w2[i*logits.length+j];logits[j]=value;}
  const max = Math.max(...logits), exp = logits.map(v => Math.exp(v - max)), sum = exp.reduce((a,b) => a+b,0);
  return exp.map(v => v / sum);
}
function lowerBound(items, key) {
  let low = 0, high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (items[middle] < key) low = middle + 1;
    else high = middle;
  }
  return low;
}
function oneEditApart(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const differences = [];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) differences.push(i);
    return differences.length === 1 ||
      (differences.length === 2 && differences[1] === differences[0] + 1 &&
        a[differences[0]] === b[differences[1]] && a[differences[1]] === b[differences[0]]);
  }
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  let i = 0, j = 0, skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) { i++; j++; }
    else if (skipped) return false;
    else { skipped = true; j++; }
  }
  return true;
}
function typoSuggestions(key) {
  const boundary = key.lastIndexOf(' ') + 1;
  const stem = key.slice(0, boundary), word = key.slice(boundary);
  if (word.length < 4 || word.length > 24 || !/^[a-z]+$/.test(word)) return [];
  const counts = new Map();
  const add = (candidate, count) => {
    if (candidate[0] === word[0] && oneEditApart(word, candidate)) counts.set(candidate, (counts.get(candidate) || 0) + count);
  };
  if (!stem) for (const [candidate, count] of firstWords) add(candidate, count);
  else {
    for (let i = lowerBound(queries, stem); i < queries.length && queries[i].startsWith(stem); i++) {
      add(queries[i].slice(stem.length).split(/[\s?]/, 1)[0], 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([candidate]) => stem + candidate);
}
function rankCandidates(key, probabilities) {
  const candidates = [], continuations = new Map();
  for (let i = lowerBound(queries, key); i < queries.length && queries[i].startsWith(key); i++) {
    const query = queries[i];
    if (query === key || /\b(?:[a-z] ){3,}[a-z]\b/.test(query)) continue;
    const word = query.slice(key.length).trimStart().split(/[\s?]/, 1)[0];
    continuations.set(word, (continuations.get(word) || 0) + 1);
    candidates.push({ text: query, word });
  }
  const question = /^(how|what|when|where|who|why|which)\s/.test(key);
  for (const candidate of candidates) {
    const query = candidate.text, next = query[key.length] || ' ';
    const probability = probabilities ? probabilities[Math.max(0, alphabet.indexOf(next))] || 0 : 0;
    const popularity = Math.log1p(topicPopularity[query] || 0) * .015;
    const topicBoost = topicSet.has(query) ? (question ? -.12 : .04) : 0;
    candidate.score = probability + Math.log1p(continuations.get(candidate.word)) * .025 +
      popularity + topicBoost - query.length * .001;
  }
  candidates.sort((a, b) => b.score - a.score || a.text.localeCompare(b.text));
  const selected = [], groups = new Map();
  for (const candidate of candidates) {
    const count = groups.get(candidate.word) || 0;
    if (count >= 2) continue;
    selected.push(candidate.text);
    groups.set(candidate.word, count + 1);
    if (selected.length === 5) break;
  }
  return selected;
}
self.onmessage = async ({ data }) => {
  if (data.type === 'stop') { cache.clear(); return; }
  const { id, input } = data;
  if (!input || input.length < 2 || input.length > 80 || /[:/]/.test(input) ||
      /^(how|what|when|where|who|why|which)(\s+(is|are|to|do|does|the|a|an))*\s*$/i.test(input)) {
    return self.postMessage({ id, suggestions: [], elapsed: 0 });
  }
  const start = performance.now();
  try {
    await load();
    const key = input.trim().toLowerCase();
    if (cache.has(key)) return self.postMessage({ id, suggestions: cache.get(key), elapsed: performance.now() - start });
    const probabilities = ngrams ? ngramProbabilities(key) : model ? nextCharacter(key) : null;
    let suggestions = rankCandidates(key, probabilities);
    if (!suggestions.length && queries[lowerBound(queries, key)] !== key) {
      const corrected = typoSuggestions(key);
      suggestions = corrected.flatMap(term => [term, ...rankCandidates(term, null).slice(0, 2)]).slice(0, 5);
    }
    cache.set(key, suggestions);
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    self.postMessage({ id, suggestions, elapsed: performance.now() - start });
  } catch (error) { self.postMessage({ id, suggestions: [], error: String(error), elapsed: performance.now() - start }); }
};
