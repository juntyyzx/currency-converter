/* ============ 1. CONFIG — change only this block to connect your API ============ */
const CONFIG = {
  // Free "Open Access" endpoint: no key, no sign-up, updates once a day, attribution required.
  OPEN_URL: 'https://open.er-api.com/v6/latest',   // GET {OPEN_URL}/{BASE}
  // Optional keyed endpoint (1.5k requests/month). Leave API_KEY empty to use OPEN_URL.
  KEYED_URL: 'https://v6.exchangerate-api.com/v6', // GET {KEYED_URL}/{API_KEY}/latest/{BASE}
  API_KEY: '',
  CACHE_MS: 60 * 60_000,        // provider refreshes daily; docs recommend <= 1 request/hour
  REFRESH_MS: 60 * 60_000,      // background refresh interval
  REQUEST_TIMEOUT_MS: 8_000,    // abort a hanging request
  FALLBACK_TO_MOCK: true,       // show demo rates when the API is unreachable
  STORAGE_KEY: 'fx.saved.v1',   // localStorage key for saved conversions
  LISTS_KEY: 'fx.lists.v1'      // localStorage key for shopping lists
};

/* ============ 2. STATIC DATA ============
   The API returns ~160 currencies (including KGS and RUB). The currency list is built from the API response,
   names come from Intl.DisplayNames, so nothing has to be hard-coded per currency. */
const POPULAR = ['USD','EUR','GBP','RUB','KGS','KZT','CNY','TRY','AED','JPY']; // shown first in the picker
const PANEL   = ['EUR','GBP','RUB','KGS','KZT','CNY'];                          // "Popular rates" side panel
// Demo values used only when the API is unreachable (placeholders, not real rates).
const MOCK_USD = {USD:1,EUR:.9214,GBP:.7852,JPY:151.32,CHF:.8821,CAD:1.3675,AUD:1.52,CNY:7.24,RUB:79.84,KGS:87.457,KZT:521.3,TRY:34.2,AED:3.6725,INR:83.4,UZS:12700,TJS:10.9};

let displayNames = null;
try { displayNames = new Intl.DisplayNames(['en'], { type: 'currency' }); } catch { /* old browser: fall back to codes */ }
const curName  = c => { try { return displayNames?.of(c) || c; } catch { return c; } };
const curColor = c => `hsl(${[...c].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 360, 7)} 55% 42%)`;

/* ============ 3. API LAYER — the only place that talks to the network ============
   Contract: getRates(base) → Promise<{ base, rates:{CODE:number}, updatedAt:Date, source:'live'|'mock' }>
   Different provider? Edit normalize() only; the UI never touches the raw response. */
const RatesApi = {
  _cache: new Map(),
  normalize(raw) {
    // open.er-api.com shape: { result, base_code, rates, time_last_update_unix }
    if (raw.result && raw.result !== 'success') throw new Error(raw['error-type'] || 'API error');
    return {
      base: raw.base_code,
      rates: raw.rates,
      updatedAt: new Date(raw.time_last_update_unix * 1000),
      nextUpdateAt: raw.time_next_update_unix ? new Date(raw.time_next_update_unix * 1000) : null,
      source: 'live'
    };
  },
  async fetchLive(base) {
    const url = CONFIG.API_KEY
      ? `${CONFIG.KEYED_URL}/${CONFIG.API_KEY}/latest/${base}`
      : `${CONFIG.OPEN_URL}/${base}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONFIG.REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (res.status === 429) throw new Error('rate limit reached');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return this.normalize(await res.json());
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('request timed out');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  },
  mock(base) {
    const k = MOCK_USD[base] || 1;
    return { base, rates: Object.fromEntries(Object.entries(MOCK_USD).map(([c, v]) => [c, v / k])), updatedAt: new Date(), source: 'mock' };
  },
  async getRates(base) {
    const hit = this._cache.get(base);
    if (hit && Date.now() - hit.at < CONFIG.CACHE_MS) return hit.data;
    try {
      const data = await this.fetchLive(base);
      this._cache.set(base, { at: Date.now(), data });
      return data;
    } catch (e) {
      if (!CONFIG.FALLBACK_TO_MOCK) throw e;
      const data = this.mock(base); data.error = e.message; return data;
    }
  }
};

/* ============ 4. STORAGE — saved conversions (localStorage) ============ */
const Store = {
  load() { try { const v = JSON.parse(localStorage.getItem(CONFIG.STORAGE_KEY)); return Array.isArray(v) ? v : []; } catch { return []; } },
  save(list) { try { localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(list)); } catch { toast('Could not save: browser storage is unavailable'); } }
};

Store.loadLists = () => { try { const v = JSON.parse(localStorage.getItem(CONFIG.LISTS_KEY)); return Array.isArray(v) ? v : []; } catch { return []; } };
Store.saveLists = list => { try { localStorage.setItem(CONFIG.LISTS_KEY, JSON.stringify(list)); } catch { toast('Could not save: browser storage is unavailable'); } };

/* ============ 5. STATE + LOGIC ============ */
const $ = id => document.getElementById(id);
const VIEWS = ['convert', 'rates', 'lists', 'saved'];
const state = { view:'convert', from:'USD', to:'EUR', amount:'1000', data:null, status:'loading', saved:Store.load(), lists:Store.loadLists(), listId:null, itemCur:null, rateQuery:'' };
const fmt = (n, d = 2) => new Intl.NumberFormat('en-US', { minimumFractionDigits:d, maximumFractionDigits:d }).format(n);
const fmtIn = n => new Intl.NumberFormat('en-US', { maximumFractionDigits:2 }).format(n);
const fmtAuto = n => fmt(n, n >= 1 ? 2 : n >= 0.01 ? 4 : 6);
const fmtRate = r => fmt(r, r >= 100 ? 2 : 4);
const rateOf = to => state.data?.rates?.[to];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const codes = () => {
  const all = Object.keys(state.data?.rates || MOCK_USD);
  const pop = POPULAR.filter(c => all.includes(c));
  return [...pop, ...all.filter(c => !pop.includes(c)).sort()];
};

let loadSeq = 0;
async function load({ quiet = false } = {}) {
  const seq = ++loadSeq;
  if (!quiet) {
    if (state.data && state.data.base !== state.from) state.data = null;
    // Render a usable screen immediately. Live data replaces this fallback when available.
    if (!state.data) state.data = RatesApi.mock(state.from);
    state.status = 'offline'; render();
  }
  try {
    const data = await RatesApi.getRates(state.from);
    if (seq !== loadSeq) return; // a newer load already started
    state.data = data;
    state.status = data.source === 'live' ? 'live' : 'offline';
  } catch (e) {
    if (seq !== loadSeq) return;
    state.data = null; state.status = 'error'; state.errorMsg = e.message;
  }
  render();
}

/* ============ 6. RENDER ============ */
const ICON = {
  pen:   '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
  trash: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h14M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3"/></svg>'
};
const flag = (c, lg) => `<span class="flag${lg ? ' lg' : ''}" style="background:${curColor(c)}">${c.slice(0, 2)}</span>`;
const dateShort = d => new Date(d).toLocaleDateString('en-US', { month:'short', day:'numeric' });

function render() {
  renderNav(); renderBadge();
  if (state.view === 'convert') renderConvert();
  else if (state.view === 'rates') renderRates();
  else if (state.view === 'lists') renderLists();
  else renderSaved();
}

function renderNav() {
  document.querySelectorAll('[data-view]').forEach(a => {
    if (a.dataset.view === state.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  VIEWS.forEach(v => { $('view-' + v).hidden = v !== state.view; });
}

const menu = $('mobileMenu'), menuToggle = $('menuToggle');
function closeMenu() {
  menu.hidden = true;
  menuToggle.setAttribute('aria-expanded', 'false');
  menuToggle.setAttribute('aria-label', 'Open menu');
}
menuToggle.onclick = () => {
  menu.hidden = !menu.hidden;
  menuToggle.setAttribute('aria-expanded', String(!menu.hidden));
  menuToggle.setAttribute('aria-label', menu.hidden ? 'Open menu' : 'Close menu');
};
menu.onclick = e => { if (e.target.closest('a')) closeMenu(); };
addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

function renderBadge() {
  const badge = $('status');
  badge.dataset.s = state.status === 'live' ? 'live' : state.status === 'loading' ? 'loading' : 'offline';
  badge.textContent = { live:'Live rates', loading:'Loading…', offline:'Demo rates (offline)', error:'Unavailable' }[state.status];
}

function renderConvert() {
  const { from, to, amount, data, status } = state;
  $('fromBtn').innerHTML = `${flag(from)}${from} ▾`; $('toBtn').innerHTML = `${flag(to)}${to} ▾`;
  $('fromName').textContent = curName(from); $('toName').textContent = curName(to);
  const r = rateOf(to), n = parseFloat(amount);
  $('result').textContent = r && !isNaN(n) ? fmtAuto(n * r) : '—';
  $('rateLine').textContent = r ? `1 ${from} = ${fmtRate(r)} ${to}` : '—';
  $('rateMeta').textContent = data
    ? `Mid-market rate · Updated ${dateShort(data.updatedAt)}, ${data.updatedAt.toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit' })}`
    : '';
  $('saveBtn').disabled = isNaN(n) || n <= 0;
  const err = $('error'); err.hidden = !(status === 'error' || data?.error);
  err.textContent = status === 'error' ? `Couldn't load rates (${state.errorMsg}). Check your connection and try again.` : data?.error ? `Live rates unavailable (${data.error}). Showing demo data.` : '';
  $('popBase').textContent = `Base: ${from}`;
  $('popList').innerHTML = PANEL.filter(c => c !== from).slice(0, 5).map(c => `
    <button class="pr" data-pick="${c}">${flag(c, true)}<div><b>${c}</b><small>${esc(curName(c))}</small></div>
    <div class="v">${data?.rates?.[c] ? fmtRate(data.rates[c]) : '—'}</div></button>`).join('');
}

function renderRates() {
  const { from, data } = state, q = state.rateQuery.trim().toLowerCase();
  $('rBase').innerHTML = `${flag(from)}${from} ▾`;
  if (!data) { $('rateRows').innerHTML = '<p class="empty">Loading rates…</p>'; return; }
  const rows = codes().filter(c => c !== from && data.rates[c] && (!q || c.toLowerCase().includes(q) || curName(c).toLowerCase().includes(q)));
  $('rateRows').innerHTML = rows.map(c => `
    <div class="rrow">${flag(c, true)}<div class="grow"><b>${c}</b><small>${esc(curName(c))}</small></div>
    <div class="v">${fmtRate(data.rates[c])}<small>1 ${from}</small></div>
    <button class="go" data-pair="${c}">Convert →</button></div>`).join('') || '<p class="empty">No currencies match your search.</p>';
}

let savedSeq = 0;
async function renderSaved() {
  const seq = ++savedSeq, box = $('savedList');
  $('savedEmpty').hidden = state.saved.length > 0;
  if (!state.saved.length) { box.innerHTML = ''; return; }
  const bases = [...new Set(state.saved.map(s => s.from))];
  const got = await Promise.all(bases.map(b => RatesApi.getRates(b).catch(() => null)));
  if (seq !== savedSeq) return; // a newer render started
  const by = Object.fromEntries(bases.map((b, i) => [b, got[i]]));
  box.innerHTML = state.saved.map(s => {
    const r = by[s.from]?.rates?.[s.to], n = parseFloat(s.amount);
    return `<article class="scard" data-id="${s.id}">
      <div class="top"><h3>${esc(s.name)}</h3><div class="acts">
        <button class="ib" data-act="rename" aria-label="Rename ${esc(s.name)}">${ICON.pen}</button>
        <button class="ib" data-act="delete" aria-label="Delete ${esc(s.name)}">${ICON.trash}</button></div></div>
      <div class="pair">${flag(s.from)}<span>${s.from}</span><span aria-hidden="true">→</span>${flag(s.to)}<span>${s.to}</span></div>
      <div><small>${fmtIn(n)} ${s.from}</small><div class="big">${r ? fmtAuto(n * r) : '—'} ${s.to}</div></div>
      <small>${r ? `1 ${s.from} = ${fmtRate(r)} ${s.to} · ` : ''}Saved ${dateShort(s.savedAt)}</small>
      <button class="btn ghost" data-act="open">Open in converter →</button></article>`;
  }).join('');
}

let toastTimer;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2500);
}

/* ============ 7. ROUTING (#convert, #rates, #saved) ============ */
function route() {
  const [v, id] = location.hash.slice(1).split('/');
  state.view = VIEWS.includes(v) ? v : 'convert';
  if (state.listId !== (id || null)) state.itemCur = null;
  state.listId = state.view === 'lists' && id ? id : null;
  render(); window.scrollTo(0, 0);
}
addEventListener('hashchange', route);

/* ============ 8. EVENTS: converter ============ */
$('amount').addEventListener('input', e => {
  let v = e.target.value.replace(/[^\d.]/g, ''); const i = v.indexOf('.');
  if (i >= 0) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/\./g, '');
  e.target.value = state.amount = v; render();
});
$('swap').onclick = () => { [state.from, state.to] = [state.to, state.from]; load(); };
$('popList').onclick = e => { const b = e.target.closest('[data-pick]'); if (b) { state.to = b.dataset.pick; render(); } };

const keys = ['1','2','3','4','5','6','7','8','9','.','0','⌫'];
$('pad').innerHTML = keys.map(k => `<button data-k="${k}" aria-label="${k === '⌫' ? 'Delete' : k}">${k}</button>`).join('');
$('pad').onclick = e => {
  const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
  let v = state.amount;
  if (k === '⌫') v = v.slice(0, -1); else if (k !== '.' || !v.includes('.')) v += k;
  state.amount = $('amount').value = v; render();
};

/* ============ 9. EVENTS: currency picker ============ */
let pickCb = null, pickSel = null;
const picker = $('picker');
const pickerBack = $('.picker-back');
if (pickerBack) pickerBack.onclick = () => picker.close();
function openPicker(selected, cb) { pickCb = cb; pickSel = selected; $('q').value = ''; fillList(''); picker.showModal(); $('q').focus(); }
function fillList(q) {
  q = q.toLowerCase();
  const matches = c => c.toLowerCase().includes(q) || curName(c).toLowerCase().includes(q);
  const all = codes().filter(matches);
  const popular = POPULAR.filter(c => all.includes(c));
  const rest = all.filter(c => !popular.includes(c));
  const row = c => `<li><button data-c="${c}" aria-selected="${pickSel === c}">${flag(c, true)}<span><b>${c}</b><br><small>${esc(curName(c))}</small></span></button></li>`;
  $('list').innerHTML = [
    popular.length ? '<li class="picker-label">Popular</li>' + popular.map(row).join('') : '',
    rest.length ? '<li class="picker-label">All currencies</li>' + rest.map(row).join('') : ''
  ].join('') || '<li class="empty">No currencies found</li>';
}
function pickSide(side, c) {
  const prevFrom = state.from;
  if (c === state[side === 'from' ? 'to' : 'from']) [state.from, state.to] = [state.to, state.from]; else state[side] = c;
  if (state.from !== prevFrom) load(); else render(); // base unchanged → no refetch
}
$('fromBtn').onclick = () => openPicker(state.from, c => pickSide('from', c));
$('toBtn').onclick = () => openPicker(state.to, c => pickSide('to', c));
$('rBase').onclick = () => openPicker(state.from, c => pickSide('from', c));
$('q').oninput = e => fillList(e.target.value);
$('list').onclick = e => {
  const c = e.target.closest('[data-c]')?.dataset.c; if (!c) return;
  picker.close(); pickCb?.(c);
};

/* ============ 10. EVENTS: rates tab ============ */
$('rSearch').oninput = e => { state.rateQuery = e.target.value; renderRates(); };
$('rateRows').onclick = e => {
  const c = e.target.closest('[data-pair]')?.dataset.pair; if (!c) return;
  state.to = c; location.hash = '#convert';
};

/* ============ 11. EVENTS: saved conversions ============ */
const saveDlg = $('saveDlg');
let editId = null;
function openSave(id) {
  editId = id || null;
  const it = editId ? state.saved.find(s => s.id === editId) : null;
  const p = it || state, r = rateOf(p.to), n = parseFloat(p.amount);
  $('saveTitle').textContent = it ? 'Rename conversion' : 'Save conversion';
  $('savePreview').textContent = it ? `${fmtIn(n)} ${p.from} → ${p.to}` : `${fmtIn(n)} ${p.from} → ${r ? fmtAuto(n * r) : '—'} ${p.to}`;
  $('saveName').value = it ? it.name : `${p.from} → ${p.to}`;
  saveDlg.showModal(); $('saveName').select();
}
$('saveBtn').onclick = () => openSave();
$('saveCancel').onclick = () => saveDlg.close();
$('saveForm').onsubmit = e => {
  e.preventDefault();
  const it = editId ? state.saved.find(s => s.id === editId) : null;
  const p = it || state;
  const name = $('saveName').value.trim().slice(0, 40) || `${p.from} → ${p.to}`;
  if (it) it.name = name;
  else state.saved.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, from: state.from, to: state.to, amount: state.amount, savedAt: new Date().toISOString() });
  Store.save(state.saved); saveDlg.close();
  toast(it ? 'Name updated' : `Saved “${name}” — see the Saved tab`); render();
};
$('savedList').onclick = e => {
  const btn = e.target.closest('[data-act]'); if (!btn) return;
  const id = btn.closest('[data-id]').dataset.id, it = state.saved.find(s => s.id === id); if (!it) return;
  if (btn.dataset.act === 'rename') openSave(id);
  else if (btn.dataset.act === 'delete') {
    if (!confirm(`Delete “${it.name}”?`)) return;
    state.saved = state.saved.filter(s => s.id !== id); Store.save(state.saved); renderSaved();
  } else {
    Object.assign(state, { from: it.from, to: it.to, amount: it.amount }); $('amount').value = it.amount;
    location.hash = '#convert'; load();
  }
};

/* ============ 10b. LISTS — items priced in different currencies, one total ============ */
const listDlg = $('listDlg');
let listEditId = null;
const getList = id => state.lists.find(l => l.id === id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const touch = l => { l.updatedAt = new Date().toISOString(); Store.saveLists(state.lists); };
const parseNum = s => parseFloat(String(s).replace(',', '.'));
// rates are quoted FROM the list's target currency, so an amount in X is amount / rates[X]
const toTarget = (amount, cur, target, rates) => cur === target ? amount : rates?.[cur] ? amount / rates[cur] : null;
function listTotals(list, rates) {
  let total = 0, missing = 0;
  for (const it of list.items) { const v = toTarget(it.price * it.qty, it.currency, list.target, rates); if (v == null) missing++; else total += v; }
  return { total, missing };
}

let listSeq = 0;
async function renderLists() {
  const seq = ++listSeq, list = state.listId ? getList(state.listId) : null;
  if (state.listId && !list) { location.hash = '#lists'; return; }
  $('listOverview').hidden = !!list; $('listDetail').hidden = !list;
  if (list) return renderListDetail(list, seq);
  $('listsEmpty').hidden = state.lists.length > 0;
  const targets = [...new Set(state.lists.map(l => l.target))];
  const got = await Promise.all(targets.map(t => RatesApi.getRates(t).catch(() => null)));
  if (seq !== listSeq) return;
  const by = Object.fromEntries(targets.map((t, i) => [t, got[i]]));
  $('listCards').innerHTML = state.lists.map(l => {
    const { total, missing } = listTotals(l, by[l.target]?.rates), n = l.items.length, ok = !n || (by[l.target] && !missing);
    return `<a class="scard lcard" href="#lists/${l.id}"><div class="top"><h3>${esc(l.name)}</h3></div>
      <small>${n} ${n === 1 ? 'item' : 'items'}</small><div class="big">${ok ? '≈ ' + fmtAuto(total) : '—'} ${l.target}</div>
      <small>Updated ${dateShort(l.updatedAt)}</small></a>`;
  }).join('');
}

async function renderListDetail(list, seq) {
  $('lName').textContent = list.name;
  $('lTarget').innerHTML = `${flag(list.target)}${list.target} ▾`;
  const cur = state.itemCur || list.target;
  $('itemCur').innerHTML = `${flag(cur)}${cur} ▾`;
  let data = null; try { data = await RatesApi.getRates(list.target); } catch { /* shown as missing below */ }
  if (seq !== listSeq) return;
  const rates = data?.rates;
  $('itemsEmpty').hidden = list.items.length > 0;
  $('itemRows').innerHTML = list.items.map(it => {
    const v = toTarget(it.price * it.qty, it.currency, list.target, rates);
    return `<div class="irow" data-id="${it.id}"><div class="grow"><b>${esc(it.name)}</b>
      <small>${fmtIn(it.price)} ${it.currency}${it.qty > 1 ? ` × ${it.qty}` : ''}</small></div>
      <div class="v">${v == null ? '—' : fmtAuto(v)} ${list.target}</div>
      <button class="ib" data-del aria-label="Remove ${esc(it.name)}">${ICON.trash}</button></div>`;
  }).join('');
  const { total, missing } = listTotals(list, rates);
  $('lTotal').textContent = `${fmtAuto(total)} ${list.target}`;
  $('lCount').textContent = `${list.items.length} ${list.items.length === 1 ? 'item' : 'items'}`;
  $('lNote').textContent = !data ? 'Rates unavailable — totals could not be calculated.'
    : missing ? `${missing} item(s) not included: no rate for their currency.`
    : data.source === 'mock' ? 'Demo rates — the total is approximate.'
    : `Mid-market rates · Updated ${dateShort(data.updatedAt)}`;
}

$('newList').onclick = () => { listEditId = null; $('listTitle').textContent = 'New list'; $('listName').value = ''; listDlg.showModal(); $('listName').focus(); };
$('lRename').onclick = () => { const l = getList(state.listId); if (!l) return; listEditId = l.id; $('listTitle').textContent = 'Rename list'; $('listName').value = l.name; listDlg.showModal(); $('listName').select(); };
$('listCancel').onclick = () => listDlg.close();
$('listForm').onsubmit = e => {
  e.preventDefault();
  const name = $('listName').value.trim().slice(0, 40); if (!name) return;
  if (listEditId) { const l = getList(listEditId); l.name = name; touch(l); listDlg.close(); renderLists(); return; }
  const l = { id: uid(), name, target: 'USD', items: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  state.lists.unshift(l); Store.saveLists(state.lists); listDlg.close(); location.hash = '#lists/' + l.id;
};
$('lDelete').onclick = () => {
  const l = getList(state.listId); if (!l || !confirm(`Delete list “${l.name}” and its ${l.items.length} item(s)?`)) return;
  state.lists = state.lists.filter(x => x.id !== l.id); Store.saveLists(state.lists); location.hash = '#lists';
};
$('lTarget').onclick = () => { const l = getList(state.listId); if (l) openPicker(l.target, c => { l.target = c; touch(l); renderLists(); }); };
$('itemCur').onclick = () => { const l = getList(state.listId); if (l) openPicker(state.itemCur || l.target, c => { state.itemCur = c; renderLists(); }); };
$('itemForm').onsubmit = e => {
  e.preventDefault();
  const l = getList(state.listId); if (!l) return;
  const price = parseNum($('itemPrice').value), qty = Math.max(1, parseInt($('itemQty').value, 10) || 1);
  if (!isFinite(price) || price < 0) { toast('Enter a valid price'); $('itemPrice').focus(); return; }
  l.items.push({ id: uid(), name: $('itemName').value.trim().slice(0, 60) || 'Item', price, currency: state.itemCur || l.target, qty });
  touch(l); $('itemName').value = ''; $('itemPrice').value = ''; $('itemQty').value = '1'; $('itemName').focus(); renderLists();
};
$('itemRows').onclick = e => {
  const id = e.target.closest('[data-del]') && e.target.closest('[data-id]')?.dataset.id; if (!id) return;
  const l = getList(state.listId); l.items = l.items.filter(i => i.id !== id); touch(l); renderLists();
};

[picker, saveDlg, listDlg].forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));

/* ============ 12. START ============ */
route();
load();
setInterval(() => { if (!document.hidden) load({ quiet: true }); }, CONFIG.REFRESH_MS);
