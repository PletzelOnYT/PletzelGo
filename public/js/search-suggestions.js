const GLINT_SUGGESTION_PREFS = 'glint_suggestion_preferences';
const GLINT_SEARCH_HISTORY = 'glint_search_history';
const GLINT_VISIT_HISTORY = 'glint_visit_history';
const DEFAULT_SUGGESTION_PREFS = { ai: true, searches: true, history: true };
const GLINT_INTERNAL_SUGGESTIONS = [
  ['glint://settings', 'Settings'], ['glint://settings/appearance', 'Appearance'],
  ['glint://settings/search', 'Search engine'], ['glint://settings/searchEngines', 'Manage search engines'],
  ['glint://settings/help', 'About Glint'], ['glint://settings/help/technical', 'Technical information'],
  ['glint://settings/help/licenses', 'Open-source licenses'], ['glint://settings/help/whats-new', "What's new"]
];
function readSuggestionJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
}
function getSuggestionPreferences() {
  return { ...DEFAULT_SUGGESTION_PREFS, ...readSuggestionJson(GLINT_SUGGESTION_PREFS, {}) };
}
function setSuggestionPreference(key, enabled) {
  if (!Object.hasOwn(DEFAULT_SUGGESTION_PREFS, key)) return;
  localStorage.setItem(GLINT_SUGGESTION_PREFS, JSON.stringify({ ...getSuggestionPreferences(), [key]: Boolean(enabled) }));
  window.dispatchEvent(new CustomEvent('glint:suggestion-preferences'));
}
function recordSuggestionHistory(key, value) {
  if (!value || value.length > 500) return;
  const saved = readSuggestionJson(key, []);
  const list = Array.isArray(saved) ? saved : [];
  const text = value.trim();
  if (!text) return;
  const existing = list.find(item => item.text.toLowerCase() === text.toLowerCase());
  const next = [{ text, count: (existing?.count || 0) + 1, last: Date.now() },
    ...list.filter(item => item !== existing)].slice(0, 150);
  localStorage.setItem(key, JSON.stringify(next));
}
function removeSuggestionHistory(key, text) {
  const saved = readSuggestionJson(key, []);
  const next = (Array.isArray(saved) ? saved : []).filter(item => item.text !== text);
  localStorage.setItem(key, JSON.stringify(next));
}
function suggestionCandidates(input) {
  const q = input.toLowerCase(), pref = getSuggestionPreferences(), results = [];
  const add = item => { if (item.text.toLowerCase().includes(q)) results.push(item); };
  if (pref.searches) for (const item of (Array.isArray(readSuggestionJson(GLINT_SEARCH_HISTORY, [])) ? readSuggestionJson(GLINT_SEARCH_HISTORY, []) : [])) add({ ...item, type:'search', source:'searches' });
  if (pref.history) {
    for (const item of (Array.isArray(readSuggestionJson(GLINT_VISIT_HISTORY, [])) ? readSuggestionJson(GLINT_VISIT_HISTORY, []) : [])) {
      const tab = Object.values(window.tabs || {}).find(tab => tab.url === item.text);
      add({ ...item, favicon: tab?.favicon || item.favicon, title: tab?.title, type:'history', source:'history' });
    }
    for (const tab of Object.values(window.tabs || {})) if (/^https?:/.test(tab.url || '')) add({ text: tab.url, title:tab.title, favicon:tab.favicon, count:1, last:Date.now(), type:'history', source:'tabs' });
  }
  for (const [text,title] of GLINT_INTERNAL_SUGGESTIONS) add({ text,title,type:'internal',count:1,last:0 });
  return results.sort((a,b) => {
    const score = item => (item.text.toLowerCase().startsWith(q) ? 100 : 0) + Math.log1p(item.count || 1)*12 + (Date.now() - (item.last || 0) < 86400000 ? 10 : 0);
    return score(b)-score(a);
  });
}
window.glintSuggestions = { getPreferences:getSuggestionPreferences, setPreference:setSuggestionPreference,
  recordSearch:text=>recordSuggestionHistory(GLINT_SEARCH_HISTORY,text),
  recordVisit:text=>recordSuggestionHistory(GLINT_VISIT_HISTORY,text),
  candidates:suggestionCandidates, remove:item=>removeSuggestionHistory(item.type==='search'?GLINT_SEARCH_HISTORY:GLINT_VISIT_HISTORY,item.text) };

document.addEventListener('DOMContentLoaded', () => {
  let worker, timer, requestId=0, activeInput=null, selected=-1, rows=[];
  const controls = [document.querySelector('.address-bar-input'),document.querySelector('.main-search-input')].filter(Boolean);
  for (const input of controls) {
    const popup=document.createElement('div'); popup.className='glint-suggestions'; popup.setAttribute('role','listbox'); popup.hidden=true;
    popup.id=input===controls[0]?'address-suggestions':'new-tab-suggestions';
    input.setAttribute('aria-controls',popup.id); input.setAttribute('aria-expanded','false'); input.setAttribute('autocomplete','off');
    input.parentElement.append(popup);
    input.addEventListener('input',()=>update(input));
    input.addEventListener('focus',()=>update(input));
    input.addEventListener('keydown',event=>{
      if (event.key==='Escape') { close(); return; }
      if (!rows.length || popup.hidden) return;
      if (event.key==='ArrowDown'||event.key==='ArrowUp') {
        event.preventDefault(); selected=(selected+(event.key==='ArrowDown'?1:-1)+rows.length)%rows.length; render(input); return;
      }
      if (event.key==='Enter'&&selected>=0) { event.preventDefault(); choose(rows[selected],input); return; }
      if (event.key==='Delete'&&event.shiftKey&&selected>=0&&(rows[selected].type==='search'||rows[selected].source==='history')) {
        event.preventDefault();window.glintSuggestions.remove(rows[selected]);update(input);
      }
    });
    popup.addEventListener('pointerdown',event=>event.preventDefault());
  }
  document.addEventListener('pointerdown',event=>{if(!event.target.closest('.glint-suggestions,.address-bar-container,.search-bar'))close();});
  function close(){ clearTimeout(timer);requestId++;for(const input of controls){const popup=document.getElementById(input.getAttribute('aria-controls'));popup.hidden=true;input.setAttribute('aria-expanded','false');}activeInput=null;rows=[];selected=-1; }
  function choose(row,input){close();input.value=row.text;window.handleSearch(row.text,window.activeTabId||'newtab'); if(row.type==='search'||row.type==='ai'||row.type==='search-action')window.glintSuggestions.recordSearch(row.text);}
  function render(input){
    const popup=document.getElementById(input.getAttribute('aria-controls'));popup.replaceChildren();
    for(const [index,row] of rows.entries()){
      const item=document.createElement('div');item.className='glint-suggestion'+(index===selected?' selected':'');item.setAttribute('role','option');item.setAttribute('aria-selected',String(index===selected));
      const icon=document.createElement('span');icon.className='glint-suggestion-icon';
      if(row.type==='history'&&row.favicon){const img=document.createElement('img');img.src=row.favicon;img.alt='';icon.append(img);}else if(row.type==='internal'){const img=document.createElement('img');img.src='/images/logo.png';img.alt='';icon.append(img);}else {icon.innerHTML=row.type==='history'
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 1 3 6.7M3 17v-5h5M12 7v5l3 2"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';}
      const copy=document.createElement('span');copy.className='glint-suggestion-copy';const label=document.createElement('span');label.className='glint-suggestion-label';
      const text=row.title||row.text, match=text.toLowerCase().indexOf(input.value.trim().toLowerCase());
      if(match>=0){label.append(document.createTextNode(text.slice(0,match)));const strong=document.createElement('strong');strong.textContent=text.slice(match,match+input.value.trim().length);label.append(strong,document.createTextNode(text.slice(match+input.value.trim().length)));}else label.textContent=text;
      copy.append(label);if(row.title){const secondary=document.createElement('small');secondary.textContent=row.text;copy.append(secondary);}
      item.append(icon,copy);item.addEventListener('pointerenter',()=>{selected=index;for(const [i,element] of [...popup.children].entries()){element.classList.toggle('selected',i===selected);element.setAttribute('aria-selected',String(i===selected));}});item.addEventListener('click',()=>choose(row,input));popup.append(item);
    }
    popup.hidden=!rows.length;input.setAttribute('aria-expanded',String(!!rows.length));
  }
  function update(input){
    clearTimeout(timer); const id=++requestId; activeInput=input;selected=-1;const query=input.value.trim();
    if(!query){close();return;}
    const seen=new Set();rows=[{text:query,type:'search-action'}];seen.add(query.toLowerCase());
    for(const row of window.glintSuggestions.candidates(query)) {const key=row.text.toLowerCase();if(!seen.has(key)){rows.push(row);seen.add(key);}if(rows.length===7)break;}
    render(input);
    if(!getSuggestionPreferences().ai||/^\w+:\/\//.test(query))return;
    timer=setTimeout(()=>{
      if(!worker) {worker=new Worker('/js/search-suggestions-worker.js');worker.onmessage=({data})=>{
        if(data.id!==requestId||!activeInput||!getSuggestionPreferences().ai)return;
        for(const text of data.suggestions){const key=text.toLowerCase();if(!rows.some(r=>r.text.toLowerCase()===key))rows.push({text,type:'ai'});}
        rows=rows.slice(0,7);render(activeInput);
      };}
      worker.postMessage({id,input:query});
    },80);
  }
  window.addEventListener('glint:suggestion-preferences',()=>{if(!getSuggestionPreferences().ai){clearTimeout(timer);requestId++;worker?.terminate();worker=null;}if(activeInput)update(activeInput);});
  window.glintSuggestions.close=close;
});
