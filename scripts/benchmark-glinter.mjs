// Benchmark the real worker and its neural fallback without a browser UI.
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = name => readFileSync(new URL(name, root));
const source = read('public/js/search-suggestions-worker.js').toString();
const corpus = new Map(['glinter-model', 'queries', 'topics', 'simple-topics', 'topic-popularity']
  .map(name => [name, JSON.parse(read(`public/models/${name}.json`))]));
const compressed = process.env.GLINTER_MODEL ? readFileSync(process.env.GLINTER_MODEL) : read('public/models/glinter-ngrams.bin.gz');
const fixture = JSON.parse(read(`tests/fixtures/glinter-quality-${process.argv.includes('--test') ? 'test' : 'validation'}.json`));

async function predictor(withNgrams) {
  const messages = [];
  const sandbox = vm.createContext({
    self: { postMessage: message => messages.push(message) },
    fetch: async url => {
      if (url.endsWith('.bin.gz')) return withNgrams ? new Response(compressed) : { ok: false };
      const name = url.split('/').pop().replace('.json', '');
      return { ok: true, json: async () => corpus.get(name) };
    },
    atob, Float32Array, Float64Array, Uint32Array, Uint8Array, DataView,
    Response, DecompressionStream, Math, performance, Promise, Error
  });
  vm.runInContext(source, sandbox);
  let id = 0;
  return async input => {
    await sandbox.self.onmessage({ data: { id: ++id, input } });
    return messages.at(-1);
  };
}

async function benchmark(label, withNgrams) {
  global.gc?.();
  const rssBefore = process.memoryUsage().rss;
  let peakRss = rssBefore;
  const sampling = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 5);
  const predict = await predictor(withNgrams);
  const start = performance.now();
  const first = await predict('python');
  if (first.error) throw Error(first.error);
  const loadMs = performance.now() - start;
  const results = [];
  for (const item of fixture) {
    const result = await predict(item.input);
    if (result.error) throw Error(result.error);
    const rank = result.suggestions.findIndex(value => value === item.expected || value.startsWith(item.expected + ' ')) + 1;
    results.push({ ...item, actual: result.suggestions, elapsed: result.elapsed,
      relevant: rank > 0, rank });
  }
  const times = results.map(result => result.elapsed);
  for (const input of ['climat', 'javascrip', 'weath', 'minecraf', 'machine learn', 'how to cod',
    'new yor', 'python tutoria', 'science new', 'best lapto', 'recipe fo', 'solar syste']) {
    const response = await predict(input);
    if (response.error) throw Error(response.error);
    times.push(response.elapsed);
  }
  times.sort((a, b) => a - b);
  clearInterval(sampling);
  const endRss = process.memoryUsage().rss;
  peakRss = Math.max(peakRss, endRss);
  console.log(JSON.stringify({ label, loadMs: +loadMs.toFixed(1),
    quality: `${results.filter(result => result.relevant).length}/${results.length}`,
    meanReciprocalRank: +(results.reduce((sum, result) => sum + (result.rank ? 1 / result.rank : 0), 0) / results.length).toFixed(4),
    averageMs: +(times.reduce((sum, value) => sum + value, 0) / times.length).toFixed(2),
    p95Ms: +times[Math.floor(times.length * .95)].toFixed(2),
    rssMiB: +(endRss / 1048576).toFixed(1),
    rssIncreaseMiB: +((endRss - rssBefore) / 1048576).toFixed(1),
    peakRssMiB: +(peakRss / 1048576).toFixed(1),
    peakRssIncreaseMiB: +((peakRss - rssBefore) / 1048576).toFixed(1),
    failures: results.filter(result => !result.relevant).map(({ input, expected, actual }) => ({ input, expected, actual }))
  }, null, 2));
}

if (!process.argv.includes('--ngram-only')) await benchmark('neural fallback', false);
if (!process.argv.includes('--neural-only')) await benchmark('neural + statistical Glinter', true);
