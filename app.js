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
  FALLBACK_TO_MOCK: true        // show demo rates when the API is unreachable
};

/* ============ 2. STATIC DATA ============ */
const CURRENCIES = {
  USD:['US Dollar','#3B5BDB'], EUR:['Euro','#1C7ED6'], GBP:['British Pound','#C2255C'], JPY:['Japanese Yen','#E03131'],
  CHF:['Swiss Franc','#D9480F'], CAD:['Canadian Dollar','#E8590C'], AUD:['Australian Dollar','#0CA678'], CNY:['Chinese Yuan','#F08C00']
};
const MOCK_USD = {USD:1,EUR:.9214,GBP:.7852,JPY:151.32,CHF:.8821,CAD:1.3675,AUD:1.52,CNY:7.24};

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
    const k = MOCK_USD[base];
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

/* ============ 4. STATE + LOGIC ============ */
const $ = id => document.getElementById(id);
const state = { from:'USD', to:'EUR', amount:'1000', data:null, status:'loading' };
const fmt = (n, d = 2) => new Intl.NumberFormat('en-US', { minimumFractionDigits:d, maximumFractionDigits:d }).format(n);
const rateOf = (to) => state.data?.rates?.[to];

let loadSeq = 0;
async function load({ quiet = false } = {}) {
  const seq = ++loadSeq;
  if (!quiet) {
    if (state.data && state.data.base !== state.from) state.data = null;
    state.status = 'loading'; render();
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

/* ============ 5. RENDER ============ */
const flag = (c, lg) => `<span class="flag${lg ? ' lg' : ''}" style="background:${CURRENCIES[c][1]}">${c.slice(0, 2)}</span>`;
function render() {
  const { from, to, amount, data, status } = state;
  $('fromBtn').innerHTML = `${flag(from)}${from} ▾`; $('toBtn').innerHTML = `${flag(to)}${to} ▾`;
  $('fromName').textContent = CURRENCIES[from][0]; $('toName').textContent = CURRENCIES[to][0];
  const badge = $('status');
  badge.dataset.s = status === 'live' ? 'live' : status === 'loading' ? 'loading' : 'offline';
  badge.textContent = { live:'Live rates', loading:'Loading…', offline:'Demo rates (offline)', error:'Unavailable' }[status];
  const r = rateOf(to), n = parseFloat(amount);
  $('result').textContent = r && !isNaN(n) ? fmt(n * r) : '—';
  $('rateLine').textContent = r ? `1 ${from} = ${fmt(r, 4)} ${to}` : '—';
  $('rateMeta').textContent = data
    ? `Mid-market rate · Updated ${data.updatedAt.toLocaleDateString('en-US', { month:'short', day:'numeric' })}, ${data.updatedAt.toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit' })}`
    : '';
  const err = $('error'); err.hidden = !(status === 'error' || data?.error);
  err.textContent = status === 'error' ? `Couldn't load rates (${state.errorMsg}). Check your connection and try again.` : data?.error ? `Live rates unavailable (${data.error}). Showing demo data.` : '';
  $('popBase').textContent = `Base: ${from}`;
  $('popList').innerHTML = Object.keys(CURRENCIES).filter(c => c !== from).slice(0, 5).map(c => `
    <button class="pr" data-pick="${c}">${flag(c, true)}<div><b>${c}</b><small>${CURRENCIES[c][0]}</small></div>
    <div class="v">${data ? fmt(data.rates[c], data.rates[c] > 20 ? 2 : 4) : '—'}</div></button>`).join('');
}

/* ============ 6. EVENTS ============ */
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

let side = 'from';
const picker = $('picker');
function openPicker(s) { side = s; $('q').value = ''; fillList(''); picker.showModal(); $('q').focus(); }
function fillList(q) {
  q = q.toLowerCase();
  $('list').innerHTML = Object.entries(CURRENCIES).filter(([c, [n]]) => c.toLowerCase().includes(q) || n.toLowerCase().includes(q))
    .map(([c, [n]]) => `<li><button data-c="${c}" aria-selected="${state[side] === c}">${flag(c, true)}<span><b>${c}</b><br><small>${n}</small></span></button></li>`).join('');
}
$('fromBtn').onclick = () => openPicker('from'); $('toBtn').onclick = () => openPicker('to');
$('q').oninput = e => fillList(e.target.value);
$('list').onclick = e => {
  const c = e.target.closest('[data-c]')?.dataset.c; if (!c) return;
  const prevFrom = state.from;
  if (c === state[side === 'from' ? 'to' : 'from']) [state.from, state.to] = [state.to, state.from]; else state[side] = c;
  picker.close();
  if (state.from !== prevFrom) load(); else render(); // base unchanged → no refetch
};
picker.addEventListener('click', e => { if (e.target === picker) picker.close(); });

/* ============ 7. START ============ */
load();
setInterval(() => { if (!document.hidden) load({ quiet: true }); }, CONFIG.REFRESH_MS);
