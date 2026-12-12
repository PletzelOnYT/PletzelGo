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
  assert.equal(model.name,'Glinter');
  assert.equal(model.quantization,'symmetric int8 per tensor');
  assert.ok(model.parameters>=1000000);
  assert.ok(queries.length>90000);
  assert.ok(topics.length>10000);
  async function predict(withModel,input='climate') {
    const messages=[];
    const sandbox=vm.createContext({self:{postMessage:m=>messages.push(m)},fetch:async url=>url.includes('glinter-model')
      ? {ok:withModel,json:async()=>model} : {ok:true,json:async()=>url.includes('topics')?topics:queries},
      atob,Float32Array,Math,performance,Promise,Error});
    vm.runInContext(workerSource,sandbox);
    await sandbox.self.onmessage({data:{id:1,input}});
    await sandbox.self.onmessage({data:{id:2,input:input+'x'}});
    return {initial:messages[0],warm:messages[1]};
  }
  const neural=(await predict(true)).initial, fallback=(await predict(false)).initial;
  assert.ok(neural.suggestions.every(q=>q.startsWith('climate')));
  assert.ok(fallback.suggestions.every(q=>q.startsWith('climate')));
  assert.ok(fallback.suggestions.length>0);
  const warm=(await predict(true,'how to')).warm;
  assert.ok(warm.elapsed<100, `warm inference took ${warm.elapsed} ms`);
  const general=(await predict(true,'javas')).initial;
  assert.ok(general.suggestions.some(q=>q.startsWith('javascript')));
  const question=(await predict(true,'how to')).initial;
  assert.ok(question.suggestions.length>0);
});
