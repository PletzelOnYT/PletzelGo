import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../public/js/search-suggestions.js', import.meta.url), 'utf8');
function context() {
  const storage = new Map();
  const localStorage = { getItem:key=>storage.get(key)||null, setItem:(key,value)=>storage.set(key,value) };
  const window = { tabs:{}, dispatchEvent() {} };
  const sandbox = vm.createContext({ window, localStorage, CustomEvent:class{}, Date, Object, document:{addEventListener(){} } });
  vm.runInContext(source.slice(0, source.indexOf("document.addEventListener('DOMContentLoaded'")), sandbox);
  return { window, storage };
}
test('preferences persist and history is ranked without leaking into disabled sources', () => {
  const {window,storage}=context();
  window.glintSuggestions.recordSearch('glint browser');
  window.glintSuggestions.recordVisit('https://glint.example/docs');
  assert.ok(window.glintSuggestions.candidates('glint').some(x=>x.type==='search'));
  assert.ok(window.glintSuggestions.candidates('glint').some(x=>x.type==='history'));
  window.glintSuggestions.setPreference('searches',false);
  window.glintSuggestions.setPreference('history',false);
  assert.ok(!window.glintSuggestions.candidates('glint').some(x=>['search','history'].includes(x.type)));
  assert.equal(window.glintSuggestions.getPreferences().ai,true);
  assert.ok(storage.has('glint_suggestion_preferences'));
});
test('history deletion and invalid stored data are safe', () => {
  const {window,storage}=context();
  window.glintSuggestions.recordSearch('search example');
  const row=window.glintSuggestions.candidates('search example').find(x=>x.type==='search');
  window.glintSuggestions.remove(row);
  assert.ok(!window.glintSuggestions.candidates('search example').some(x=>x.type==='search'));
  storage.set('glint_search_history','{}');
  assert.doesNotThrow(()=>window.glintSuggestions.candidates('search'));
});
test('quantized worker predicts locally and keeps a statistical corpus fallback', async () => {
  const workerSource=readFileSync(new URL('../public/js/search-suggestions-worker.js', import.meta.url),'utf8');
  const model=JSON.parse(readFileSync(new URL('../public/models/glinter-model.json', import.meta.url)));
  const queries=JSON.parse(readFileSync(new URL('../public/models/queries.json', import.meta.url)));
  const topics=JSON.parse(readFileSync(new URL('../public/models/topics.json', import.meta.url)));
  const simulated=JSON.parse(readFileSync(new URL('../public/models/simulated.json', import.meta.url)));
  const simple=JSON.parse(readFileSync(new URL('../public/models/simple-topics.json', import.meta.url)));
  const popularity=JSON.parse(readFileSync(new URL('../public/models/topic-popularity.json', import.meta.url)));
  assert.equal(model.name,'Glinter');
  assert.equal(model.quantization,'symmetric int8 per tensor');
  assert.ok(model.parameters>=3000000);
  assert.ok(queries.length>90000);
  assert.ok(topics.length>10000);
  assert.equal(simulated.length,100000);
  assert.ok(simple.length>150000);
  function createPredictor(withModel) {
    const messages=[];
    const sandbox=vm.createContext({self:{postMessage:m=>messages.push(m)},fetch:async url=>url.includes('glinter-model')
      ? {ok:withModel,json:async()=>model}
      : {ok:true,json:async()=>url.includes('topic-popularity')?popularity:url.includes('simple-topics')?simple:url.includes('topics')?topics:url.includes('simulated')?simulated:queries},
      atob,Float32Array,Math,performance,Promise,Error});
    vm.runInContext(workerSource,sandbox);
    return async input => {
      const id=messages.length+1;
      await sandbox.self.onmessage({data:{id,input}});
      return messages.at(-1);
    };
  }
  const predict=createPredictor(true), fallbackPredict=createPredictor(false);
  const neural=await predict('climate'), fallback=await fallbackPredict('climate');
  assert.ok(neural.suggestions.every(q=>q.startsWith('climate')));
  assert.ok(fallback.suggestions.every(q=>q.startsWith('climate')));
  assert.ok(fallback.suggestions.length>0);
  const warm=await predict('climatex');
  assert.ok(warm.elapsed<100, `warm inference took ${warm.elapsed} ms`);
  const general=await predict('javas');
  assert.ok(general.suggestions.some(q=>q.startsWith('javascript')));
  const programming=await predict('pytho');
  assert.ok(programming.suggestions.some(q=>q.startsWith('python')));
  const everyday=await predict('weath');
  assert.ok(everyday.suggestions.some(q=>q.startsWith('weather')));
  const typo=await predict('javascrpt');
  assert.ok(typo.suggestions.some(q=>q.startsWith('javascript')));
  const exact=await predict('recipe');
  assert.equal(exact.suggestions.length,0);
  const generic=await predict('how to');
  assert.equal(generic.suggestions.length,0);
  const question=await predict('how to ma');
  assert.ok(question.suggestions.length>0);
});

test('Glinter loads the compressed local character model and keeps warm predictions responsive', async () => {
  const workerSource=readFileSync(new URL('../public/js/search-suggestions-worker.js', import.meta.url),'utf8');
  const compressed=readFileSync(new URL('../public/models/glinter-ngrams.bin.gz', import.meta.url));
  const files=Object.fromEntries(['glinter-model','queries','topics','simple-topics','topic-popularity']
    .map(name=>[name,JSON.parse(readFileSync(new URL(`../public/models/${name}.json`,import.meta.url)))]));
  const messages=[];
  const sandbox=vm.createContext({self:{postMessage:message=>messages.push(message)},
    fetch:async url=>url.endsWith('.bin.gz')?new Response(compressed):
      {ok:true,json:async()=>files[url.split('/').pop().replace('.json','')]},
    atob,Float32Array,Float64Array,Uint32Array,Uint8Array,DataView,Response,DecompressionStream,
    Math,performance,Promise,Error});
  vm.runInContext(workerSource,sandbox);
  await sandbox.self.onmessage({data:{id:1,input:'computer s'}});
  assert.equal(messages[0].error,undefined);
  assert.ok(messages[0].suggestions.some(value=>value.startsWith('computer science')));
  await sandbox.self.onmessage({data:{id:2,input:'climate c'}});
  assert.equal(messages[1].error,undefined);
  assert.ok(messages[1].elapsed<100,`warm inference took ${messages[1].elapsed} ms`);
});
