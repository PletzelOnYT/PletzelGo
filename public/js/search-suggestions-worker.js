let model, queries, loading;
const cache = new Map();
async function load() {
  if (loading) return loading;
  loading = Promise.allSettled([
    fetch('/models/glinter-model.json').then(r => { if (!r.ok) throw Error('model unavailable'); return r.json(); }),
    fetch('/models/queries.json').then(r => { if (!r.ok) throw Error('corpus unavailable'); return r.json(); }),
    fetch('/models/topics.json').then(r => { if (!r.ok) throw Error('topics unavailable'); return r.json(); })
  ]).then(([modelResult, corpusResult, topicsResult]) => {
    if (corpusResult.status !== 'fulfilled') throw Error('corpus unavailable');
    const examples = corpusResult.value.concat(topicsResult.status === 'fulfilled' ? topicsResult.value : []);
    const weights = modelResult.status === 'fulfilled' ? modelResult.value : null; const decode = tensor => {
      const bytes = atob(tensor.data);
      return Float32Array.from(bytes, character => ((character.charCodeAt(0) << 24) >> 24) * tensor.scale);
    };
    if (weights) model = { ...weights, embedding: decode(weights.embedding), w1: decode(weights.w1),
      b1: decode(weights.b1), wmid: decode(weights.wmid), bmid: decode(weights.bmid),
      w2: decode(weights.w2), b2: decode(weights.b2) };
    queries = Array.from(new Set(examples)).sort(); });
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
self.onmessage = async ({ data }) => {
  if (data.type === 'stop') { cache.clear(); return; }
  const { id, input } = data;
  if (!input || input.length < 2 || input.length > 80 || /[:/]/.test(input)) return self.postMessage({ id, suggestions: [], elapsed: 0 });
  const start = performance.now();
  try {
    await load();
    const key = input.trim().toLowerCase();
    if (cache.has(key)) return self.postMessage({ id, suggestions: cache.get(key), elapsed: performance.now() - start });
    const probabilities = model ? nextCharacter(key) : null;
    const candidates = [];
    for (let i = lowerBound(queries, key); i < queries.length && queries[i].startsWith(key); i++) {
      const query = queries[i];
      if (query === key || /\b(?:[a-z] ){3,}[a-z]\b/.test(query)) continue;
      const next = query[key.length] || ' ';
      const probability = probabilities ? probabilities[Math.max(0, model.alphabet.indexOf(next))] || 0 : 0;
      candidates.push({ text: query, score: probability - query.length * .001 });
    }
    candidates.sort((a,b) => b.score - a.score);
    const suggestions = candidates.slice(0, 5).map(c => c.text);
    cache.set(key, suggestions);
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    self.postMessage({ id, suggestions, elapsed: performance.now() - start });
  } catch (error) { self.postMessage({ id, suggestions: [], error: String(error), elapsed: performance.now() - start }); }
};
