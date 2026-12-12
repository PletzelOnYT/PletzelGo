let model, queries, loading;
const cache = new Map();
async function load() {
  if (loading) return loading;
  loading = Promise.allSettled([
    fetch('/models/query-predictor.json').then(r => { if (!r.ok) throw Error('model unavailable'); return r.json(); }),
    fetch('/models/queries.json').then(r => { if (!r.ok) throw Error('corpus unavailable'); return r.json(); })
  ]).then(([modelResult, corpusResult]) => {
    if (corpusResult.status !== 'fulfilled') throw Error('corpus unavailable');
    const examples = corpusResult.value;
    const weights = modelResult.status === 'fulfilled' ? modelResult.value : null; const decode = tensor => {
      const bytes = atob(tensor.data);
      return Float32Array.from(bytes, character => ((character.charCodeAt(0) << 24) >> 24) * tensor.scale);
    };
    if (weights) model = { ...weights, embedding: decode(weights.embedding), w1: decode(weights.w1),
      b1: decode(weights.b1), w2: decode(weights.w2), b2: decode(weights.b2) };
    queries = examples; });
  return loading;
}
function nextCharacter(prefix) {
  const m = model, alphabet = m.alphabet;
  const chars = ('   ' + prefix.toLowerCase()).slice(-3).split('').map(c => Math.max(0, alphabet.indexOf(c)));
  const x = new Float32Array(72);
  for (let i=0;i<3;i++) x.set(m.embedding.subarray(chars[i]*24, chars[i]*24+24),i*24);
  const hidden = new Float32Array(128);
  for (let j=0;j<128;j++) { let value=m.b1[j]; for(let i=0;i<72;i++)value+=x[i]*m.w1[i*128+j];hidden[j]=Math.tanh(value); }
  const logits = new Float32Array(alphabet.length);
  for (let j=0;j<logits.length;j++){let value=m.b2[j];for(let i=0;i<128;i++)value+=hidden[i]*m.w2[i*logits.length+j];logits[j]=value;}
  const max = Math.max(...logits), exp = logits.map(v => Math.exp(v - max)), sum = exp.reduce((a,b) => a+b,0);
  return exp.map(v => v / sum);
}
self.onmessage = async ({ data }) => {
  if (data.type === 'stop') { cache.clear(); return; }
  const { id, input } = data;
  if (!input || input.length < 2 || input.length > 80 || /[:/]/.test(input) || /^(how|what|when|where|who|why|which|to|is|are|the)(\s+(how|what|when|where|who|why|which|to|is|are|the))*\s*$/i.test(input)) return self.postMessage({ id, suggestions: [], elapsed: 0 });
  const start = performance.now();
  try {
    await load();
    const key = input.toLowerCase();
    if (cache.has(key)) return self.postMessage({ id, suggestions: cache.get(key), elapsed: performance.now() - start });
    const probabilities = model ? nextCharacter(key) : null;
    const candidates = [];
    for (const query of queries) {
      if (query.startsWith(key) && query !== key) {
        const next = query[key.length] || ' ';
        const probability = probabilities ? probabilities[Math.max(0, model.alphabet.indexOf(next))] || 0 : 0;
        candidates.push({ text: query, score: probability - query.length * .002 });
      }
    }
    candidates.sort((a,b) => b.score - a.score);
    const suggestions = candidates.slice(0, 5).map(c => c.text);
    cache.set(key, suggestions);
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    self.postMessage({ id, suggestions, elapsed: performance.now() - start });
  } catch (error) { self.postMessage({ id, suggestions: [], error: String(error), elapsed: performance.now() - start }); }
};
