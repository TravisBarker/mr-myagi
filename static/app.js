// Mr MyAGI — app.js (Streaming + Multi-Chat + Mixer Presets + Safe Markdown + highlight.js)

// ------- DOM -------
const qs  = (s) => document.querySelector(s);
const messagesEl = qs('#messages');
const modelEl    = qs('#model');
const systemEl   = qs('#system');
const inputEl    = qs('#input');
const formEl     = qs('#composer');
const statusEl   = qs('#status');
const clearBtn   = qs('#clear');
const stopBtn    = qs('#stop');
const newChatBtn = qs('#newChat');
const chatListEl = qs('#chatList');

// mixer sliders + value labels
const slTemp = qs('#sl_temp'),  valTemp = qs('#val_temp');
const slTopP = qs('#sl_topp'),  valTopP = qs('#val_topp');
const slTopK = qs('#sl_topk'),  valTopK = qs('#val_topk');
const slRep  = qs('#sl_rep'),   valRep  = qs('#val_rep');
const slMax  = qs('#sl_max'),   valMax  = qs('#val_max');

// presets
const btnCoding   = qs('#presetCoding');
const btnQA       = qs('#presetQA');
const btnCreative = qs('#presetCreative');

const setStatus  = (t) => { if (statusEl) statusEl.textContent = t; };

function sleep(ms){ return new Promise(r=>setTimeout(r,ms)); }
function genId(){ return Math.random().toString(36).slice(2) + Date.now().toString(36); }

// ------- Markdown (safe) -------
function escHtml(s){ return String(s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }

// Fence-first renderer + newline normalization inside code blocks.
// Emits <code class="language-XYZ"> which highlight.js recognizes too.
function renderMarkdown(text) {
  const fenceRe = /```([a-zA-Z0-9_\-]*)\s*\n?([\s\S]*?)```/g;
  const segments = [];
  let last = 0;

  text.replace(fenceRe, (m, lang = '', code = '', idx) => {
    if (idx > last) segments.push({ type: 'text', value: text.slice(last, idx) });
    segments.push({ type: 'code', lang, code });
    last = idx + m.length;
    return '';
  });
  if (last < text.length) segments.push({ type: 'text', value: text.slice(last) });

  const out = segments.map(seg => {
    if (seg.type === 'code') {
      const codeNorm = seg.code.replace(/\r\n?/g, '\n');
      const langClass = `language-${escHtml((seg.lang || 'plaintext').toLowerCase())}`;
      return `<pre><code class="${langClass}">${escHtml(codeNorm)}</code></pre>`;
    } else {
      let html = escHtml(seg.value);
      html = html.replace(/`([^`]+)`/g, (_, code) => `<code>${escHtml(code)}</code>`);
      html = html.replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br/>');
      return `<p>${html}</p>`;
    }
  }).join('');

  return out || '';
}
function safeRender(text) {
  try { return renderMarkdown(text || ''); }
  catch (e) {
    console.error('renderMarkdown failed:', e);
    return `<pre><code class="language-plaintext">${escHtml(String(text || ''))}</code></pre>`;
  }
}

// ------- Highlight.js helper -------
function highlightUnder(root){
  if (!window.hljs) return;
  root.querySelectorAll('pre code').forEach(el => {
    try { hljs.highlightElement(el); } catch {}
  });
}

// Copy buttons inside code blocks
function attachCopyButtons(rootEl){
  rootEl.querySelectorAll('pre').forEach(pre => {
    if (pre.querySelector('.copy-btn')) return;
    const btn = document.createElement('button');
    btn.className = 'copy-btn';
    btn.textContent = 'Copy';
    btn.addEventListener('click', () => {
      const code = pre.querySelector('code')?.innerText || '';
      navigator.clipboard.writeText(code).then(()=>{
        const old = btn.textContent; btn.textContent = 'Copied'; setTimeout(()=>btn.textContent=old, 1200);
      });
    });
    pre.appendChild(btn);
  });
}

// ------- State (multi-chat + mixer) -------
const STORAGE_KEY = 'myagi-state-v1';

function defaultMixer(){
  return {
    temperature: Number(slTemp?.value || 0.2),
    top_p:       Number(slTopP?.value || 0.9),
    top_k:       Number(slTopK?.value || 40),
    repeat_penalty: Number(slRep?.value || 1.1),
    num_predict: Number(slMax?.value || 512),
  };
}

function loadState(){
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (s && Array.isArray(s.chats)) return s;
  } catch {}
  const id = genId();
  return {
    chats: [{ id, title: 'Chat', model: '', system: '', messages: [], createdAt: Date.now() }],
    activeChatId: id,
    mixer: defaultMixer()
  };
}
function saveState(){ localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }

let state = loadState();
let inflight = null; // AbortController for current stream

function currentChat(){
  const id = state.activeChatId;
  const c = state.chats.find(x => x.id === id);
  return c || state.chats[0];
}

// ------- Chat list UI -------
function renderChatList(){
  if (!chatListEl) return;
  chatListEl.innerHTML = '';
  for (const chat of state.chats.slice().sort((a,b)=> b.createdAt - a.createdAt)) {
    const li = document.createElement('li');
    li.dataset.id = chat.id;
    if (chat.id === state.activeChatId) li.classList.add('active');

    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = chat.title || 'Chat';

    const actions = document.createElement('div');
    actions.className = 'actions';
    const ren = document.createElement('button'); ren.textContent = 'Rename';
    const del = document.createElement('button'); del.textContent = 'Delete';
    actions.appendChild(ren); actions.appendChild(del);

    li.appendChild(title); li.appendChild(actions);
    chatListEl.appendChild(li);

    title.addEventListener('click', ()=> switchChat(chat.id));
    ren.addEventListener('click', (e)=> { e.stopPropagation(); renameChat(chat.id); });
    del.addEventListener('click', (e)=> { e.stopPropagation(); deleteChat(chat.id); });
  }
}
function switchChat(id){
  if (state.activeChatId === id) return;
  state.activeChatId = id;
  saveState();
  renderChatList();
  renderHistory();
}
function newChat(){
  const id = genId();
  const modelGuess = modelEl?.value || '';
  state.chats.push({
    id,
    title: modelGuess ? `Chat (${modelGuess})` : 'Chat',
    model: modelGuess,
    system: '',
    messages: [],
    createdAt: Date.now()
  });
  state.activeChatId = id;
  saveState();
  renderChatList();
  renderHistory();
}
function renameChat(id){
  const chat = state.chats.find(x => x.id === id);
  if (!chat) return;
  const t = prompt('New title', chat.title || 'Chat');
  if (t == null) return;
  chat.title = t.trim() || 'Chat';
  saveState();
  renderChatList();
}
function deleteChat(id){
  if (!confirm('Delete this chat?')) return;
  const idx = state.chats.findIndex(x => x.id === id);
  if (idx === -1) return;
  state.chats.splice(idx, 1);
  if (state.chats.length === 0) {
    const nid = genId();
    state.chats.push({ id: nid, title: 'Chat', model: '', system: '', messages: [], createdAt: Date.now() });
    state.activeChatId = nid;
  } else if (state.activeChatId === id) {
    state.activeChatId = state.chats[0].id;
  }
  saveState();
  renderChatList();
  renderHistory();
}

// ------- History render -------
function addMsg(role, content){
  const div = document.createElement('div');
  div.className = `msg ${role}`;
  const r = document.createElement('div'); r.className = 'role'; r.textContent = role;
  const c = document.createElement('div');
  if (role === 'assistant') {
    c.innerHTML = safeRender(content || '');
  } else {
    c.textContent = content || '';
  }
  div.appendChild(r); div.appendChild(c);
  messagesEl.appendChild(div);
  if (role === 'assistant') {
    highlightUnder(div);
    attachCopyButtons(div);
  }
}
function renderHistory(){
  messagesEl.innerHTML = '';
  const chat = currentChat();
  for (const m of chat.messages) addMsg(m.role, m.content);
  messagesEl.scrollTop = messagesEl.scrollHeight;

  if (modelEl)  modelEl.value = chat.model || modelEl.value || '';
  if (systemEl) systemEl.value = chat.system || '';

  syncMixerToUI(state.mixer);
  renderPresetStatus();
}

// ------- Models (retry + auto-heal) -------
async function fetchModelsOnce(){
  const res = await fetch('/models', { cache: 'no-store' });
  if (!res.ok) throw new Error(`/models -> ${res.status} ${res.statusText}`);
  const data = await res.json();
  return Array.isArray(data.models) ? data.models : [];
}
async function loadModelsRetry(){
  setStatus('Loading models…');
  const delays = [0, 800, 2000];
  let list = [];
  for (const d of delays){
    if (d) await sleep(d);
    try { list = await fetchModelsOnce(); break; }
    catch(e){ console.warn('loadModels attempt failed:', e); }
  }
  modelEl.innerHTML = '';
  for (const name of list){
    const opt = document.createElement('option');
    opt.value = name; opt.textContent = name;
    modelEl.appendChild(opt);
  }
  if (!list.length) { setStatus('No models found on Ollama'); return; }

  const chat = currentChat();
  const preferred = (chat.model && list.includes(chat.model))
    ? chat.model
    : (list.find(m => /qwen|llama|mistral|phi|gemma|deepseek|coder/i.test(m)) || list[0]);

  modelEl.value = preferred;
  chat.model = preferred;
  saveState();
  setStatus('Ready');
}

// ------- Mixer helpers -------
function getMixerFromUI(){
  return {
    temperature: Number(slTemp.value),
    top_p:       Number(slTopP.value),
    top_k:       Number(slTopK.value),
    repeat_penalty: Number(slRep.value),
    num_predict: Number(slMax.value),
  };
}
function syncMixerToUI(m){
  slTemp.value = m.temperature; valTemp.textContent = m.temperature.toFixed(2);
  slTopP.value = m.top_p;       valTopP.textContent = m.top_p.toFixed(2);
  slTopK.value = m.top_k;       valTopK.textContent = String(m.top_k);
  slRep.value  = m.repeat_penalty; valRep.textContent = m.repeat_penalty.toFixed(2);
  slMax.value  = m.num_predict;    valMax.textContent = String(m.num_predict);
}
function renderPresetStatus(){
  const active = presetNameFromMixer(state.mixer);
  [btnCoding, btnQA, btnCreative].forEach(b => b && b.classList.remove('active'));
  if (active === 'Coding' && btnCoding) btnCoding.classList.add('active');
  if (active === 'Q&A (terse)' && btnQA) btnQA.classList.add('active');
  if (active === 'Creative' && btnCreative) btnCreative.classList.add('active');
}
function presetNameFromMixer(m){
  const near = (a,b,eps) => Math.abs(a-b) <= eps;
  if (near(m.temperature,0.20,0.05) && near(m.top_p,0.90,0.05) && near(m.top_k,40,10) && near(m.repeat_penalty,1.10,0.1))
    return 'Coding';
  if (near(m.temperature,0.10,0.05) && near(m.top_p,0.80,0.05) && near(m.top_k,20,10) && near(m.repeat_penalty,1.15,0.1))
    return 'Q&A (terse)';
  if (near(m.temperature,0.80,0.1) && near(m.top_p,0.95,0.05) && near(m.top_k,64,32) && near(m.repeat_penalty,1.00,0.1))
    return 'Creative';
  return '';
}
function applyPreset(name){
  let m;
  if (name === 'Coding') {
    m = { temperature:0.20, top_p:0.90, top_k:40, repeat_penalty:1.10, num_predict:Number(slMax.value) };
  } else if (name === 'Q&A (terse)') {
    m = { temperature:0.10, top_p:0.80, top_k:20, repeat_penalty:1.15, num_predict:Number(slMax.value) };
  } else if (name === 'Creative') {
    m = { temperature:0.80, top_p:0.95, top_k:64, repeat_penalty:1.00, num_predict:Number(slMax.value) };
  } else return;

  state.mixer = { ...state.mixer, ...m };
  saveState();
  syncMixerToUI(state.mixer);
  renderPresetStatus();
  setStatus(`Preset: ${name}`);
}

// ------- Send/Stream -------
function buildOutboundMessages(chat, userText){
  const outbound = [];
  const sys = (chat.system || '').trim();
  if (sys) outbound.push({ role:'system', content: sys });
  for (const m of chat.messages) outbound.push({ role:m.role, content:m.content });
  outbound.push({ role:'user', content:userText });
  return outbound;
}
function buildOptions(){
  const m = state.mixer;
  return {
    temperature: m.temperature,
    top_p: m.top_p,
    top_k: m.top_k,
    repeat_penalty: m.repeat_penalty,
    num_predict: m.num_predict
  };
}

async function sendMessage(userText){
  if (!modelEl || !modelEl.value) {
    try { setStatus('Loading models…'); await loadModelsRetry(); }
    catch (e) {
      const msg = `Cannot send: no model selected (${e.message || e})`;
      const chat = currentChat();
      chat.messages.push({ role:'assistant', content: msg });
      if (!chat.title || chat.title === 'Chat' || /^Chat \(/.test(chat.title)) {
        const cleaned = userText.trim().split('\n')[0].slice(0, 50);
        chat.title = cleaned || chat.title || 'Chat';
      }
      saveState(); renderHistory(); setStatus('Error');
      return;
    }
  }

  const chat = currentChat();
  chat.model = modelEl.value;
  chat.system = systemEl.value;
  saveState();

  const outbound = buildOutboundMessages(chat, userText);
  const options  = buildOptions();

  // append user locally
  chat.messages.push({ role:'user', content:userText });
  saveState(); renderHistory();
  setStatus(`Thinking with ${chat.model}…`);

  // create assistant bubble (live-updated)
  const assistantDiv = document.createElement('div');
  assistantDiv.className = 'msg assistant';
  const roleSpan = document.createElement('div'); roleSpan.className = 'role'; roleSpan.textContent = 'assistant';
  const contentSpan = document.createElement('div'); contentSpan.textContent = '';
  assistantDiv.appendChild(roleSpan); assistantDiv.appendChild(contentSpan);
  messagesEl.appendChild(assistantDiv);

  // cancel any in-flight stream
  if (inflight) inflight.abort();
  inflight = new AbortController();

  // streaming
  try{
    const res = await fetch('/chat_stream', {
      method: 'POST',
      headers: { 'Content-Type':'application/json' },
      body: JSON.stringify({ model: chat.model, messages: outbound, options }),
      signal: inflight.signal
    });
    if (!res.ok || !res.body) throw new Error(`stream HTTP ${res.status}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let assistantText = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      if (chunk) {
        assistantText += chunk;
        contentSpan.innerHTML = safeRender(assistantText);
        attachCopyButtons(assistantDiv);
        messagesEl.scrollTop = messagesEl.scrollHeight;
      }
    }

    // one final highlight when the full block is ready
    highlightUnder(assistantDiv);

    chat.messages.push({ role:'assistant', content: assistantText || '(no content)' });
    saveState(); renderHistory(); setStatus('Ready');
    return;
  } catch (e) {
    console.warn('Streaming failed, falling back to buffered:', e.message);
  }

  // buffered fallback
  try{
    const res = await fetch('/chat', {
      method: 'POST',
      headers: { 'Content-Type':'application/json' },
      body: JSON.stringify({ model: chat.model, messages: outbound, options })
    });
    if(!res.ok){
      const body = await res.text().catch(()=> '');
      const msg = `Error: ${res.status} ${res.statusText} ${body}`;
      chat.messages.push({ role:'assistant', content: msg });
      saveState(); renderHistory(); setStatus('Error');
      return;
    }
    const textResp = await res.text();
    chat.messages.push({ role:'assistant', content: textResp || '(no content)' });
    saveState(); renderHistory(); setStatus('Ready');
  }catch(e){
    const msg = `Network error: ${e.message}`;
    chat.messages.push({ role:'assistant', content: msg });
    saveState(); renderHistory(); setStatus('Error');
  }
}

// ------- Events -------
formEl.addEventListener('submit', (e)=>{
  e.preventDefault();
  const text = (inputEl.value || '').trim();
  if(!text) return;
  inputEl.value = '';
  sendMessage(text);
});
inputEl.addEventListener('keydown', (e)=>{
  if(e.key === 'Enter' && !e.shiftKey){
    e.preventDefault();
    const text = (inputEl.value || '').trim();
    if(!text) return;
    inputEl.value = '';
    sendMessage(text);
  }
});
clearBtn.addEventListener('click', ()=>{
  const chat = currentChat();
  chat.messages = [];
  saveState(); renderHistory();
});
if (stopBtn) {
  stopBtn.addEventListener('click', ()=>{
    if (inflight) inflight.abort();
    setStatus('Stopped');
  });
}
if (newChatBtn) newChatBtn.addEventListener('click', newChat);

modelEl.addEventListener('change', ()=>{
  const chat = currentChat();
  chat.model = modelEl.value;
  saveState();
});

// mixer listeners
[
  [slTemp, valTemp, v => Number(v).toFixed(2)],
  [slTopP, valTopP, v => Number(v).toFixed(2)],
  [slTopK, valTopK, v => String(Math.round(Number(v)))],
  [slRep,  valRep,  v => Number(v).toFixed(2)],
  [slMax,  valMax,  v => String(Math.round(Number(v)))]
].forEach(([slider, label, fmt])=>{
  slider.addEventListener('input', ()=>{
    label.textContent = fmt(slider.value);
  });
  slider.addEventListener('change', ()=>{
    state.mixer = getMixerFromUI();
    saveState();
    renderPresetStatus();
  });
});

// preset buttons
if (btnCoding)   btnCoding.addEventListener('click',   ()=> applyPreset('Coding'));
if (btnQA)       btnQA.addEventListener('click',       ()=> applyPreset('Q&A (terse)'));
if (btnCreative) btnCreative.addEventListener('click', ()=> applyPreset('Creative'));

// ------- Init -------
(async function init(){
  try { await loadModelsRetry(); } catch(e){ console.error(e); }
  renderChatList();
  renderHistory();

  // retry models once after 2s if empty
  setTimeout(async ()=>{
    if (!modelEl.options.length) await loadModelsRetry().catch(()=>{});
  }, 2000);

  // auto-heal every 15s if select becomes empty
  setInterval(() => {
    if (!modelEl || modelEl.options.length === 0) {
      loadModelsRetry().catch(err => console.warn('auto-heal loadModels failed:', err));
    }
  }, 15000);
})();

