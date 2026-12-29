"use strict";
/* Crypto Dashboard PWA — vanilla JS, no build step.
   Holdings live ONLY in localStorage on this device. Nothing is hardcoded. */

const API = "https://api.coingecko.com/api/v3";
const LS_HOLDINGS = "crypto_holdings_v1";
const LS_CACHE_HOLDINGS = "crypto_cache_holdings_v1";
const LS_CACHE_MOONSHOT = "crypto_cache_moonshot_v1";

/* Symbol -> CoinGecko ID for common coins, so Import/Add resolve instantly.
   Anything not listed falls back to CoinGecko search. */
const KNOWN_IDS = {
  BTC:"bitcoin", ETH:"ethereum", SOL:"solana", LINK:"chainlink", ZEC:"zcash",
  PEPE:"pepe", PUMP:"pump-fun", SPX:"spx6900", TAO:"bittensor", RNDR:"render-token",
  INJ:"injective-protocol", ONDO:"ondo-finance", WIF:"dogwifcoin", KAS:"kaspa",
  USELESS:"useless-3", NEAR:"near", ANYONE:"airtor-protocol", FET:"fetch-ai",
  APU:"apu-apustaja", NPC:"non-playable-coin", MOG:"mog-coin",
  XRP:"ripple", ADA:"cardano", DOGE:"dogecoin", AVAX:"avalanche-2", DOT:"polkadot",
  MATIC:"matic-network", LTC:"litecoin", UNI:"uniswap", ATOM:"cosmos", XLM:"stellar",
  ARB:"arbitrum", OP:"optimism", SUI:"sui", APT:"aptos", HBAR:"hedera-hashgraph",
  SHIB:"shiba-inu", TRX:"tron", TON:"the-open-network", BNB:"binancecoin"
};

const STABLE_SYMBOLS = new Set(["USDT","USDC","DAI","USDE","USDS","FDUSD","TUSD","PYUSD","USDD","USD1","RLUSD","BUSD","FRAX","LUSD","GUSD","EURC","USDP"]);
function isStableOrWrapped(c){
  const sym = (c.symbol||"").toUpperCase(), name = (c.name||"").toLowerCase();
  return STABLE_SYMBOLS.has(sym) || /wrapped|staked|bridged|pegged/.test(name) ||
    ["WBTC","WETH","STETH","WSTETH","CBETH","RETH","WEETH","EZETH","WBETH"].includes(sym);
}

/* ---------- state ---------- */
let holdings = loadJSON(LS_HOLDINGS, []);        // [{id,symbol,name,amount,athHidden}]
let market = {};                                 // id -> market row (holdings)
let moonshot = [];                               // top-125 rows
let activeTab = "coins";
let expandedId = null;
let lastRefreshed = null;
let rateLimitedUntil = 0; // epoch ms; auto-refresh pauses until then after a 429
const moonFilters = { sort:"xath", dir:"desc", hideOwned:false, hideStables:true, minMcap:0, query:"" };

function loadJSON(key, fallback){
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
  catch(e){ return fallback; }
}
function saveHoldings(){ localStorage.setItem(LS_HOLDINGS, JSON.stringify(holdings)); }

/* ---------- formatting ---------- */
const fmtUSD = n => n == null || !isFinite(n) ? "—" :
  n.toLocaleString("en-US",{style:"currency",currency:"USD",
    minimumFractionDigits: Math.abs(n) >= 100 ? 0 : 2, maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 2});
function fmtPrice(n){
  if (n == null || !isFinite(n)) return "—";
  if (n >= 1000) return "$" + n.toLocaleString("en-US",{maximumFractionDigits:0});
  if (n >= 1) return "$" + n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
  if (n >= 0.01) return "$" + n.toFixed(4);
  return "$" + n.toPrecision(3);
}
const fmtPct = n => n == null || !isFinite(n) ? "—" : (n >= 0 ? "+" : "") + n.toFixed(1) + "%";
const fmtAmt = n => Number(n).toLocaleString("en-US",{maximumFractionDigits:8});
const pctClass = n => n == null ? "" : (n >= 0 ? "pos" : "neg");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/* ---------- data fetching ---------- */
async function fetchJSON(url){
  const res = await fetch(url, { headers:{ "accept":"application/json" } });
  if (res.status === 429) throw new Error("rate-limited");
  if (!res.ok) throw new Error("http " + res.status);
  return res.json();
}

async function refreshHoldings(){
  if (!holdings.length){ market = {}; render(); return; }
  const ids = holdings.map(h => h.id).join(",");
  try {
    const rows = await fetchJSON(`${API}/coins/markets?vs_currency=usd&ids=${encodeURIComponent(ids)}&price_change_percentage=24h,7d,30d&sparkline=true`);
    market = Object.fromEntries(rows.map(r => [r.id, r]));
    syncNames(rows);
    lastRefreshed = Date.now();
    localStorage.setItem(LS_CACHE_HOLDINGS, JSON.stringify({ ts:lastRefreshed, rows }));
  } catch(e){
    if (e.message === "rate-limited") rateLimitedUntil = Date.now() + 60000;
    const cache = loadJSON(LS_CACHE_HOLDINGS, null);
    if (cache && cache.rows){ market = Object.fromEntries(cache.rows.map(r => [r.id, r])); syncNames(cache.rows); }
    if (cache && cache.ts) lastRefreshed = cache.ts;
  }
  render();
}

async function refreshMoonshot(){
  try {
    moonshot = await fetchJSON(`${API}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=125&page=1&price_change_percentage=24h,7d,30d`);
    localStorage.setItem(LS_CACHE_MOONSHOT, JSON.stringify({ ts:Date.now(), rows:moonshot }));
  } catch(e){
    if (e.message === "rate-limited") rateLimitedUntil = Date.now() + 60000;
    const cache = loadJSON(LS_CACHE_MOONSHOT, null);
    if (cache && cache.rows) moonshot = cache.rows;
  }
  render();
}

function loadFromCache(){
  const h = loadJSON(LS_CACHE_HOLDINGS, null);
  if (h && h.rows){ market = Object.fromEntries(h.rows.map(r => [r.id, r])); syncNames(h.rows); }
  if (h && h.ts) lastRefreshed = h.ts;
  const m = loadJSON(LS_CACHE_MOONSHOT, null);
  if (m && m.rows) moonshot = m.rows;
}

/* ---------- derived totals ---------- */
function totals(){
  let value = 0, prevValue = 0, athValue = 0;
  for (const h of holdings){
    const m = market[h.id]; if (!m) continue;
    value += h.amount * m.current_price;
    const chg = m.price_change_percentage_24h;
    if (chg != null && chg > -100) prevValue += (h.amount * m.current_price) / (1 + chg/100);
    else prevValue += h.amount * m.current_price;
    if (!h.athHidden && m.ath) athValue += h.amount * m.ath;
  }
  return { value, dayChange: value - prevValue,
           dayPct: prevValue ? ((value - prevValue) / prevValue) * 100 : 0, athValue };
}

/* ---------- rendering ---------- */
const $ = id => document.getElementById(id);

/* Full coin name for the grey text beside the bold ticker. Prefer the
   CoinGecko market row's name (always the real name, e.g. "Bitcoin");
   older stored holdings may have name === symbol, which would duplicate
   the ticker, so fall back to the symbol only internally and render
   nothing grey rather than repeating the ticker. */
function coinName(h, m){
  const name = (m && m.name) || h.name || h.symbol;
  /* Suppress only an exact duplicate of the ticker (stored name === symbol).
     Title-case names like "Pepe"/"Ondo" differ from PEPE/ONDO and should show. */
  return name && name !== h.symbol ? name : "";
}
function nameHTML(h, m){
  const name = coinName(h, m);
  return name ? `<span class="muted coin-full-name">${esc(name)}</span>` : "";
}
/* Persist real names from market rows so stored holdings stop carrying
   name === symbol (from known-symbol import/add). */
function syncNames(rows){
  let changed = false;
  for (const r of rows){
    const h = holdings.find(x => x.id === r.id);
    if (h && r.name && h.name !== r.name){ h.name = r.name; changed = true; }
  }
  if (changed) saveHoldings();
}

function logoHTML(row, symbol){
  if (row && row.image) return `<img class="logo" src="${esc(row.image)}" alt="" loading="lazy" onerror="this.outerHTML='<div class=&quot;logo-fallback&quot;>${esc(symbol.slice(0,3))}</div>'">`;
  return `<div class="logo-fallback">${esc(symbol.slice(0,3))}</div>`;
}

function sparkline(row){
  const pts = row && row.sparkline_in_7d && row.sparkline_in_7d.price;
  if (!pts || pts.length < 2) return `<svg class="spark" width="54" height="15" aria-hidden="true"></svg>`;
  const step = Math.max(1, Math.floor(pts.length / 32));
  const sample = pts.filter((_, i) => i % step === 0);
  const min = Math.min(...sample), max = Math.max(...sample), range = (max - min) || 1;
  const coords = sample.map((p, i) =>
    `${(i/(sample.length-1))*64},${18 - ((p-min)/range)*16}`).join(" ");
  const up = sample[sample.length-1] >= sample[0];
  return `<svg class="spark" width="54" height="15" viewBox="0 0 64 20" preserveAspectRatio="none"><polyline fill="none" stroke="${up ? "#2ee66b" : "#ff5c5c"}" stroke-width="1.6" points="${coords}"/></svg>`;
}

function renderHero(){
  const t = totals();
  const heroValue = $("hero-value"), heroSub = $("hero-sub"), banner = $("ath-banner");
  const refreshedEl = $("last-refreshed");
  /* Allocation hero matches the other tabs: muted label + big value,
     but no logo, ATH banner, day change, or last-refreshed line. */
  $("hero").hidden = false;
  $("hero-logo").hidden = activeTab !== "coins";
  if (activeTab === "coins" && lastRefreshed){
    refreshedEl.hidden = false;
    refreshedEl.textContent = "Last refreshed " + new Date(lastRefreshed).toLocaleString("en-US",
      { month:"short", day:"numeric", hour:"numeric", minute:"2-digit" });
  } else refreshedEl.hidden = true;
  if (activeTab === "ath"){
    $("hero-label").textContent = "Portfolio at all-time highs";
    heroValue.textContent = holdings.length ? fmtUSD(t.athValue) : "—";
    heroValue.classList.add("ath-mode");
    heroSub.textContent = t.value && t.athValue ? `${(t.athValue/t.value).toFixed(1)}× from here` : "";
    banner.hidden = true;
  } else if (activeTab === "moonshot"){
    $("hero-label").textContent = "Moonshot Radar";
    heroValue.textContent = "Top 125";
    heroValue.classList.remove("ath-mode");
    heroSub.textContent = "";
    banner.hidden = true;
  } else if (activeTab === "allocation"){
    $("hero-label").textContent = "Allocation";
    heroValue.textContent = holdings.length ? fmtUSD(t.value) : "—";
    heroValue.classList.remove("ath-mode");
    heroSub.textContent = "";
    banner.hidden = true;
  } else {
    $("hero-label").textContent = "Portfolio";
    heroValue.textContent = holdings.length ? fmtUSD(t.value) : "—";
    heroValue.classList.remove("ath-mode");
    heroSub.innerHTML = holdings.length
      ? `<span class="${pctClass(t.dayChange)}">${t.dayChange >= 0 ? "▲" : "▼"} ${fmtUSD(Math.abs(t.dayChange))} (${fmtPct(t.dayPct)}) today</span>` : "";
    if (holdings.length && t.athValue > 0){
      banner.hidden = false;
      banner.textContent = `At ATH: ${fmtUSD(t.athValue)}${t.value ? ` · ${(t.athValue/t.value).toFixed(1)}× from here` : ""}`;
    } else banner.hidden = true;
  }
}

function renderCoins(){
  $("coins-count").textContent = holdings.length ? `${holdings.length} coins` : "";
  const list = $("coin-list");
  if (!holdings.length){
    list.innerHTML = `<div class="empty">No holdings yet.<br>Tap <strong>+ Add coin</strong> to add one by symbol,<br>or <strong>Import holdings</strong> below to paste your list.</div>`;
    return;
  }
  const sorted = [...holdings].sort((a,b) =>
    (b.amount * (market[b.id]?.current_price || 0)) - (a.amount * (market[a.id]?.current_price || 0)));
  list.innerHTML = sorted.map(h => {
    const m = market[h.id];
    const value = m ? h.amount * m.current_price : null;
    const expanded = expandedId === h.id;
    return `<div class="row" data-id="${esc(h.id)}">
      <div class="row-main" data-expand="${esc(h.id)}">
        ${logoHTML(m, h.symbol)}
        <div class="row-mid">
          <div class="row-name">${esc(h.symbol)}${nameHTML(h, m)}</div>
          <div class="row-sub mono">${fmtAmt(h.amount)} ${esc(h.symbol)}</div>
          <div class="row-changes mono"><span class="${pctClass(m?.price_change_percentage_24h)}">${fmtPct(m?.price_change_percentage_24h)} 24h</span> · <span class="${pctClass(m?.price_change_percentage_7d_in_currency)}">${fmtPct(m?.price_change_percentage_7d_in_currency)} 7d</span> · <span class="${pctClass(m?.price_change_percentage_30d_in_currency)}">${fmtPct(m?.price_change_percentage_30d_in_currency)} 30d</span></div>
        </div>
        <div class="row-right">
          <div class="row-value mono">${fmtUSD(value)}</div>
          <div class="row-price mono">${fmtPrice(m?.current_price)}</div>
          ${sparkline(m)}
        </div>
      </div>
      ${expanded ? editorHTML(h, m) : ""}
    </div>`;
  }).join("");
  list.querySelectorAll("[data-expand]").forEach(el =>
    el.addEventListener("click", () => { expandedId = expandedId === el.dataset.expand ? null : el.dataset.expand; render(); }));
  wireEditors();
}

function editorHTML(h, m){
  return `<div class="editor">
    <label>Add to your position</label>
    <div class="field-row">
      <input type="number" inputmode="decimal" step="any" min="0" placeholder="Amount to add" data-add-input="${esc(h.id)}">
      <button class="pill-btn" data-add-btn="${esc(h.id)}">+ Add</button>
    </div>
    <div class="add-preview mono" data-add-preview="${esc(h.id)}"></div>
    <label>Total amount you own</label>
    <div class="field-row">
      <input type="number" inputmode="decimal" step="any" min="0" value="${h.amount}" data-total-input="${esc(h.id)}">
      <button class="pill-btn ghost" data-total-btn="${esc(h.id)}">Save</button>
    </div>
    <button class="remove-btn" data-remove="${esc(h.id)}">Remove coin</button>
  </div>`;
}

function wireEditors(){
  document.querySelectorAll("[data-add-input]").forEach(input => {
    const id = input.dataset.addInput;
    const h = holdings.find(x => x.id === id); if (!h) return;
    const preview = document.querySelector(`[data-add-preview="${CSS.escape(id)}"]`);
    input.addEventListener("input", () => {
      const add = parseFloat(input.value);
      if (!preview) return;
      if (!(add > 0)){ preview.textContent = ""; return; }
      const total = h.amount + add, m = market[id];
      preview.textContent = `${fmtAmt(h.amount)} + ${fmtAmt(add)} = ${fmtAmt(total)} ${h.symbol}` +
        (m ? ` · worth ${fmtUSD(total * m.current_price)}` : "");
    });
  });
  document.querySelectorAll("[data-add-btn]").forEach(btn =>
    btn.addEventListener("click", () => {
      const id = btn.dataset.addBtn;
      const input = document.querySelector(`[data-add-input="${CSS.escape(id)}"]`);
      const add = parseFloat(input.value);
      const h = holdings.find(x => x.id === id);
      if (h && add > 0){ h.amount += add; saveHoldings(); render(); }
    }));
  document.querySelectorAll("[data-total-btn]").forEach(btn =>
    btn.addEventListener("click", () => {
      const id = btn.dataset.totalBtn;
      const input = document.querySelector(`[data-total-input="${CSS.escape(id)}"]`);
      const val = parseFloat(input.value);
      const h = holdings.find(x => x.id === id);
      if (h && val >= 0){ h.amount = val; saveHoldings(); render(); }
    }));
  document.querySelectorAll("[data-remove]").forEach(btn =>
    btn.addEventListener("click", () => {
      holdings = holdings.filter(x => x.id !== btn.dataset.remove);
      expandedId = null; saveHoldings(); refreshHoldings();
    }));
}

function renderATH(){
  const list = $("ath-list");
  if (!holdings.length){
    $("ath-summary").textContent = "";
    list.innerHTML = `<div class="empty">Add coins on the Holdings tab to see your portfolio at all-time highs.</div>`;
    return;
  }
  const rows = holdings.map(h => ({ h, m: market[h.id],
    athVal: market[h.id]?.ath ? h.amount * market[h.id].ath : 0 }))
    .sort((a,b) => b.athVal - a.athVal);
  const hiddenVal = rows.filter(r => r.h.athHidden).reduce((s,r) => s + r.athVal, 0);
  $("ath-summary").innerHTML = hiddenVal > 0
    ? `${fmtUSD(hiddenVal)} of ATH value hidden · <a href="#" id="show-all" style="color:var(--green)">Show all</a>` : "";
  const showAll = $("show-all");
  if (showAll) showAll.addEventListener("click", e => {
    e.preventDefault(); holdings.forEach(h => h.athHidden = false); saveHoldings(); render();
  });
  list.innerHTML = rows.map(({h, m, athVal}) => `<div class="row ${h.athHidden ? "hidden-coin" : ""}">
    <div class="row-main" style="cursor:default">
      ${logoHTML(m, h.symbol)}
      <div class="row-mid">
        <div class="row-name">${esc(h.symbol)}${nameHTML(h, m)}${h.athHidden ? '<span class="badge hidden-badge">HIDDEN</span>' : ""}</div>
        <div class="row-sub mono">ATH ${fmtPrice(m?.ath)} · now ${fmtPrice(m?.current_price)}</div>
      </div>
      <div class="row-right">
        <div class="row-value mono" style="color:var(--amber)">${fmtUSD(athVal)}</div>
        <button class="pill-btn ghost" style="padding:5px 12px;font-size:12px;margin-top:4px"
          data-toggle-hide="${esc(h.id)}">${h.athHidden ? "Show" : "Hide"}</button>
      </div>
    </div></div>`).join("");
  list.querySelectorAll("[data-toggle-hide]").forEach(btn =>
    btn.addEventListener("click", () => {
      const h = holdings.find(x => x.id === btn.dataset.toggleHide);
      if (h){ h.athHidden = !h.athHidden; saveHoldings(); render(); }
    }));
}

const SORTS = [
  ["xath","X to ATH"], ["volume","Most traded"], ["24h","24h"], ["7d","7d"],
  ["30d","30d"], ["belowath","% below ATH"]
];
function moonSortValue(c, key){
  switch(key){
    case "xath": return c.ath && c.current_price ? c.ath / c.current_price : 0;
    case "volume": return c.total_volume || 0;
    case "24h": return c.price_change_percentage_24h ?? -Infinity;
    case "7d": return c.price_change_percentage_7d_in_currency ?? -Infinity;
    case "30d": return c.price_change_percentage_30d_in_currency ?? -Infinity;
    case "belowath": return c.ath_change_percentage != null ? -c.ath_change_percentage : 0;
    default: return 0;
  }
}
function renderMoonshot(){
  const ownedIds = new Set(holdings.map(h => h.id));
  let rows = moonshot.filter(c =>
    (!moonFilters.hideStables || !isStableOrWrapped(c)) &&
    (!moonFilters.hideOwned || !ownedIds.has(c.id)) &&
    (c.market_cap || 0) >= moonFilters.minMcap &&
    (!moonFilters.query ||
      c.symbol.toLowerCase().includes(moonFilters.query) ||
      c.name.toLowerCase().includes(moonFilters.query)));
  rows.sort((a,b) => (moonSortValue(a, moonFilters.sort) - moonSortValue(b, moonFilters.sort)) *
    (moonFilters.dir === "desc" ? -1 : 1));

  $("moon-count").textContent = moonshot.length ? `${rows.length} of ${moonshot.length}` : "";
  $("moon-sort-label").textContent = SORTS.find(s => s[0] === moonFilters.sort)?.[1] || "";
  const activeFilters = (moonFilters.sort !== "xath") + (moonFilters.dir !== "desc") +
    moonFilters.hideOwned + (!moonFilters.hideStables) + (moonFilters.minMcap > 0);
  const badge = $("filter-badge");
  badge.hidden = !activeFilters; badge.textContent = activeFilters || "";
  $("btn-moon-filter").classList.toggle("has-filters", !!activeFilters);

  $("moon-list").innerHTML = rows.length ? rows.map(c => {
    const x = c.ath && c.current_price ? c.ath / c.current_price : null;
    return `<div class="row"><div class="row-main" style="cursor:default">
      <div class="rank mono">${c.market_cap_rank ?? "—"}</div>
      ${logoHTML(c, c.symbol.toUpperCase())}
      <div class="row-mid">
        <div class="row-name">${esc(c.symbol.toUpperCase())}${ownedIds.has(c.id) ? '<span class="badge">OWNED</span>' : ""}</div>
        <div class="row-sub"><span class="moon-price mono">${fmtPrice(c.current_price)}</span><span class="moon-ath mono">ATH ${fmtPrice(c.ath)}</span></div>
        <div class="row-sub mono">${c.ath_change_percentage != null ? Math.abs(c.ath_change_percentage).toFixed(1) + "% below ATH" : ""} ·
          <span class="${pctClass(c.price_change_percentage_24h)}">${fmtPct(c.price_change_percentage_24h)} 24h</span></div>
      </div>
      <div class="row-right"><div class="moon-x mono">${x ? (x >= 100 ? Math.round(x).toLocaleString() : x.toFixed(2)) + "×" : "—"}</div>
      <div class="row-sub">to ATH</div></div>
    </div></div>`;
  }).join("") : `<div class="empty">${moonshot.length ? "No coins match these filters." : "Loading top 125…"}</div>`;
}

/* ---------- allocation ---------- */
/* Block colors match each coin's logo brand color where possible.
   When two top-10 brand colors would look similar (e.g. several blues
   or greens), the later coin's shade is shifted in hue/lightness until
   it is clearly distinct, staying in the same color family.
   Everything past the top 10 is grey, matching "Other". */
const ALLOC_BRAND_COLORS = {
  BTC:"#f7931a", ETH:"#7c8db5", SOL:"#9945ff", LINK:"#2a5ada",
  ZEC:"#f4b728", PEPE:"#3d8130", PUMP:"#2dd4bf", SPX:"#d4af37",
  TAO:"#5b2ee5", KAS:"#49c1b6", RNDR:"#e42535", RENDER:"#e42535",
  INJ:"#0082fa", ONDO:"#1f7a72", WIF:"#e8a2bf", NEAR:"#00c853",
  FET:"#1d4ed8", ANYONE:"#8b5cf6", USELESS:"#a3e635", APU:"#ec4899",
  NPC:"#f59e0b", MOG:"#3b82f6",
  XRP:"#25a4e9", ADA:"#0033ad", DOGE:"#c2a633", BNB:"#f0b90b",
  USDT:"#26a17b", USDC:"#2775ca", AVAX:"#e84142", DOT:"#e6007a",
  POL:"#8247e5", MATIC:"#8247e5", LTC:"#345d9d", UNI:"#ff007a",
  ATOM:"#4b4f6e", XLM:"#14b6e7", TRX:"#e60012", SHIB:"#ffa409",
  TON:"#0098ea", SUI:"#4da2ff", APT:"#5b6472", ARB:"#28a0f0",
  OP:"#ff0420", FIL:"#0090ff", HBAR:"#8a8d8f", ICP:"#f15a24",
  ETC:"#328332", BCH:"#8dc351", AAVE:"#b6509e", MKR:"#1aab9b",
  GRT:"#6747ed", SAND:"#04adef", MANA:"#ff2d55", AXS:"#0055d5",
  THETA:"#2ab8e6", ALGO:"#6b7280", VET:"#15bdff", XTZ:"#2c7df7",
  FLOW:"#00c853", CHZ:"#cd0124", CRV:"#d9a400", SNX:"#00a8cc",
  COMP:"#00b386", ENJ:"#624dbf", BAT:"#ff5000", ZIL:"#2aa198",
  DYDX:"#6966ff", ENS:"#5298ff", LDO:"#00a3ff", IMX:"#17b5cb",
  APE:"#0054f9", GALA:"#8b5cf6", JUP:"#c7f284", PYTH:"#e6daaa",
  SEI:"#9e1b32", TIA:"#7b2ff7", STX:"#5546ff",
  WLD:"#4b5563", AR:"#6b7280", RUNE:"#33ff99",
  KAVA:"#ff564f", ROSE:"#0092f6", CELO:"#35d07f", ONE:"#00aee9"
};
const ALLOC_FALLBACK_COLORS = ["#f7931a","#3b82f6","#22c55e","#ef4444","#ec4899",
  "#a855f7","#eab308","#06b6d4","#b45309","#84cc16"];
const ALLOC_OTHER_COLOR = "#6b7a70";

function hexToRgb(hex){
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r,g,b]){
  return "#" + [r,g,b].map(v =>
    Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}
function rgbToHsl([r,g,b]){
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r,g,b), min = Math.min(r,g,b), d = max - min;
  let h = 0;
  if (d){
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  const l = (max + min) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  return [h, s, l];
}
function hslToRgb([h,s,l]){
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const seg = [[c,x,0],[x,c,0],[0,c,x],[0,x,c],[x,0,c],[c,0,x]][Math.floor(h / 60) % 6];
  return seg.map(v => (v + m) * 255);
}
function colorDistance(a, b){
  const [r1,g1,b1] = hexToRgb(a), [r2,g2,b2] = hexToRgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}
/* Brand color, shade-shifted only as much as needed to stay clearly
   distinct (RGB distance >= 70) from colors already taken. */
function distinctShade(brand, taken){
  if (!taken.length) return brand;
  const [h,s,l] = rgbToHsl(hexToRgb(brand));
  const shifts = [[0,0],[0,.16],[0,-.16],[0,.30],[0,-.28],[24,.10],[-24,-.10],
    [24,-.14],[-24,.14],[48,0],[-48,0],[48,.16],[-48,-.16],[80,0],[-80,0],
    [120,0],[-120,0],[180,0]];
  const candidates = shifts.map(([dh, dl]) => rgbToHex(hslToRgb([
    (h + dh + 360) % 360,
    s < 0.25 ? s : Math.max(s, 0.45), /* keep saturated brand colors vivid */
    Math.max(0.20, Math.min(0.74, l + dl))
  ])));
  const minDist = c => Math.min(...taken.map(t => colorDistance(c, t)));
  return candidates.find(c => minDist(c) >= 70) ||
    candidates.reduce((best,c) => minDist(c) > minDist(best) ? c : best);
}
function assignAllocColors(rows){
  const top = rows.filter(r => r.value > 0).slice(0, 10);
  const taken = [];
  top.forEach((r, i) => {
    const brand = ALLOC_BRAND_COLORS[r.h.symbol.toUpperCase()] ||
      ALLOC_FALLBACK_COLORS[i % ALLOC_FALLBACK_COLORS.length];
    r.color = distinctShade(brand, taken);
    taken.push(r.color);
  });
  rows.forEach(r => { if (!r.color) r.color = ALLOC_OTHER_COLOR; });
}
function fmtAllocPct(p){
  if (!isFinite(p) || p <= 0) return "0%";
  if (p < 0.01) return "<0.01%";
  return (p >= 10 ? p.toFixed(1) : p.toFixed(2)) + "%";
}

/* Squarified treemap layout (Bruls et al.): recursively packs rows along
   the shorter side of the remaining rectangle, keeping block aspect
   ratios as close to square as possible. Input items carry `value`;
   returns the same items with x/y/w/h in pixels. Areas are exactly
   proportional to value and together fill the width x height box. */
function treemapWorst(areas, side){
  const sum = areas.reduce((s,a) => s + a, 0);
  return Math.max((side * side * Math.max(...areas)) / (sum * sum),
                  (sum * sum) / (side * side * Math.min(...areas)));
}
function layoutTreemap(items, width, height){
  const total = items.reduce((s,r) => s + r.value, 0);
  const scale = (width * height) / total;
  const queue = items.map(r => ({ ...r, area: r.value * scale }));
  const placed = [];
  let x = 0, y = 0, w = width, h = height;
  while (queue.length){
    const side = Math.min(w, h);
    const row = [queue.shift()];
    while (queue.length &&
           treemapWorst(row.map(r => r.area), side) >=
           treemapWorst([...row, queue[0]].map(r => r.area), side)){
      row.push(queue.shift());
    }
    const rowArea = row.reduce((s,r) => s + r.area, 0);
    if (w >= h){
      /* Vertical strip on the left, blocks stacked top to bottom. */
      const stripW = rowArea / h;
      let cy = y;
      row.forEach(r => {
        const bh = r.area / stripW;
        placed.push({ ...r, x, y: cy, w: stripW, h: bh });
        cy += bh;
      });
      x += stripW; w -= stripW;
    } else {
      /* Horizontal strip on top, blocks left to right. */
      const stripH = rowArea / w;
      let cx = x;
      row.forEach(r => {
        const bw = r.area / stripH;
        placed.push({ ...r, x: cx, y, w: bw, h: stripH });
        cx += bw;
      });
      y += stripH; h -= stripH;
    }
  }
  return placed;
}
function allocTextColor(hex){
  const n = parseInt(hex.slice(1), 16);
  const [r,g,b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.32 ? "#10150f" : "#ffffff";
}

function renderAllocation(){
  const chart = $("alloc-chart"), list = $("alloc-list"), count = $("alloc-count");
  if (!holdings.length){
    chart.innerHTML = "";
    count.hidden = true;
    list.innerHTML = `<div class="empty">No holdings yet.<br>Add coins on the Holdings tab to see your allocation.</div>`;
    return;
  }
  const rows = holdings.map(h => ({ h, m: market[h.id],
      value: market[h.id] ? h.amount * market[h.id].current_price : 0 }))
    .sort((a,b) => b.value - a.value);
  const total = rows.reduce((s,r) => s + r.value, 0);
  if (!total){
    chart.innerHTML = "";
    count.hidden = true;
    list.innerHTML = `<div class="empty">Waiting for prices…</div>`;
    return;
  }
  count.hidden = false;
  count.textContent = `${holdings.length} coins`;
  rows.forEach(r => { r.pct = (r.value / total) * 100; });
  assignAllocColors(rows);

  /* Treemap: top 10 coins, with the rest combined as grey "Other".
     Names and percents sit inside the blocks, so no legend is needed. */
  const positiveRows = rows.filter(r => r.value > 0);
  const chartRows = positiveRows.slice(0, 10)
    .map(r => ({ label: r.h.symbol, pct: r.pct, color: r.color, value: r.value }));
  const otherRows = positiveRows.slice(10);
  if (otherRows.length){
    const otherValue = otherRows.reduce((s,r) => s + r.value, 0);
    chartRows.push({ label: "Other", pct: (otherValue / total) * 100,
      color: ALLOC_OTHER_COLOR, value: otherValue });
  }
  const chartW = Math.max(260, Math.min(612, window.innerWidth - 28));
  const chartH = 260;
  const blocks = layoutTreemap(chartRows, chartW, chartH).map(r => {
    const gap = 1.5; /* inset each block for a 3px gutter between blocks */
    const bw = Math.max(0, r.w - gap * 2), bh = Math.max(0, r.h - gap * 2);
    /* Always show symbol + percent, sized as large as the block
       allows: floors of 10px/9px, aggressive area scaling, and
       stacked vs same-line layout chosen per block, whichever
       fits the bigger text. Hard width/height caps keep labels
       inside the block (CSS ellipsis is the last resort). Only a
       block under 24px wide is too narrow for any label. */
    const pctText = fmtAllocPct(r.pct);
    const showLabel = bw >= 24;
    const areaCap = Math.sqrt(bw * bh) / 4.2;
    const stackedCap = Math.min(20, areaCap,
      (bw - 4) / Math.max(1, r.label.length * 0.60), (bh - 3) / 1.9);
    const inlineCap = Math.min(20, areaCap * 1.15,
      (bw - 6) / ((r.label.length + pctText.length + 1) * 0.60), bh - 3);
    const inline = inlineCap > stackedCap + 0.5;
    const hardCap = inline
      ? Math.min((bw - 4) / ((r.label.length + pctText.length + 1) * 0.60), bh - 2)
      : Math.min((bw - 4) / Math.max(1, r.label.length * 0.60), (bh - 2) / 1.9);
    const symSize = Math.min(Math.max(10, inline ? inlineCap : stackedCap),
      Math.max(hardCap, 7));
    const pctWidthCap = (bw - 4) / Math.max(1, pctText.length * 0.60);
    const pctSize = Math.min(Math.max(9, Math.min(14, symSize * (inline ? 0.9 : 0.85))),
      Math.max(pctWidthCap, 7));
    return `<div class="alloc-block" title="${esc(r.label)} ${pctText}"
      style="left:${(r.x + gap).toFixed(1)}px;top:${(r.y + gap).toFixed(1)}px;
             width:${bw.toFixed(1)}px;height:${bh.toFixed(1)}px;
             background:${r.color};color:${allocTextColor(r.color)};
             ${inline ? "flex-direction:row;gap:4px;" : ""}
             border-radius:${Math.min(8, bw / 3, bh / 3).toFixed(1)}px">
      ${showLabel ? `<span class="alloc-block-sym" style="font-size:${symSize.toFixed(1)}px">${esc(r.label)}</span>
      <span class="alloc-block-pct mono" style="font-size:${pctSize.toFixed(1)}px">${pctText}</span>` : ""}
    </div>`;
  }).join("");
  chart.innerHTML = `<div class="alloc-treemap" role="img"
    aria-label="Portfolio allocation treemap, top 10 coins plus other"
    style="height:${chartH}px">${blocks}</div>`;

  list.innerHTML = rows.map(({h, m, value, pct, color}) => `<div class="row">
    <div class="row-main" style="cursor:default">
      ${logoHTML(m, h.symbol)}
      <div class="row-mid">
        <div class="row-name"><span class="alloc-dot" style="background:${color}"></span>${esc(h.symbol)}${nameHTML(h, m)}</div>
        <div class="row-sub mono">${fmtAmt(h.amount)} ${esc(h.symbol)}</div>
      </div>
      <div class="row-right">
        <div class="row-value mono">${fmtUSD(value)}</div>
        <div class="alloc-pct mono">${fmtAllocPct(pct)}</div>
      </div>
    </div>
    <div class="alloc-bar"><div class="alloc-bar-fill" style="width:${Math.max(pct, 0.5).toFixed(2)}%;background:${color}"></div></div>
  </div>`).join("");
}

function render(){ renderHero(); renderCoins(); renderATH(); renderMoonshot(); renderAllocation(); }

let allocResizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(allocResizeTimer);
  allocResizeTimer = setTimeout(() => { if (activeTab === "allocation") renderAllocation(); }, 150);
});

/* ---------- tabs ---------- */
document.querySelectorAll(".tab").forEach(tab =>
  tab.addEventListener("click", () => {
    activeTab = tab.dataset.tab;
    document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t === tab));
    document.querySelectorAll(".panel").forEach(p =>
      p.classList.toggle("active", p.id === "panel-" + activeTab));
    renderHero();
    window.scrollTo(0, 0);
  }));

/* ---------- add coin ---------- */
$("btn-add-coin").addEventListener("click", () => {
  const box = $("add-coin-box");
  box.hidden = !box.hidden;
  if (!box.hidden) $("add-symbol").focus();
});
$("add-coin-box").addEventListener("submit", async e => {
  e.preventDefault();
  const symbol = $("add-symbol").value.trim();
  const status = $("add-status");
  if (!symbol) return;
  status.textContent = "Adding…";
  try {
    const resolved = await resolveSymbol(symbol);
    addCoin(resolved.id, resolved.symbol, resolved.name);
  } catch(err){
    status.textContent = "Could not find that symbol. Check it and try again.";
  }
});

function addCoin(id, symbol, name){
  if (holdings.some(h => h.id === id)){ expandedId = id; }
  else { holdings.push({ id, symbol, name, amount: 0, athHidden: false }); expandedId = id; }
  saveHoldings();
  $("add-coin-box").hidden = true; $("add-symbol").value = ""; $("add-status").textContent = "";
  refreshHoldings();
}

/* ---------- import / export ---------- */
$("btn-import").addEventListener("click", () => { $("import-box").hidden = !$("import-box").hidden; });
$("import-cancel").addEventListener("click", () => { $("import-box").hidden = true; });

async function resolveSymbol(symbol){
  const sym = symbol.toUpperCase();
  if (KNOWN_IDS[sym]) return { id: KNOWN_IDS[sym], symbol: sym, name: sym };
  const data = await fetchJSON(`${API}/search?query=${encodeURIComponent(sym)}`);
  const match = (data.coins || []).find(c => c.symbol.toUpperCase() === sym) || (data.coins || [])[0];
  if (!match) throw new Error("unknown symbol " + sym);
  return { id: match.id, symbol: match.symbol.toUpperCase(), name: match.name };
}

$("import-confirm").addEventListener("click", async () => {
  const status = $("import-status");
  let parsed;
  try { parsed = JSON.parse($("import-text").value); }
  catch(e){ status.textContent = "That is not valid JSON. Expected a list like [{\"symbol\":\"BTC\",\"amount\":1}]."; return; }
  if (!Array.isArray(parsed)){ status.textContent = "Expected a JSON list of {symbol, amount} objects."; return; }
  status.textContent = "Importing…";
  const imported = [], failed = [];
  for (const item of parsed){
    const symbol = item.symbol || item.ticker;
    const amount = Number(item.amount ?? item.quantity ?? item.qty);
    if (!symbol || !isFinite(amount)){ failed.push(JSON.stringify(item)); continue; }
    try {
      const resolved = item.id
        ? { id: item.id, symbol: String(symbol).toUpperCase(), name: item.name || String(symbol).toUpperCase() }
        : await resolveSymbol(String(symbol));
      imported.push({ ...resolved, amount, athHidden: !!item.athHidden });
    } catch(e){ failed.push(symbol); }
  }
  if (imported.length){
    holdings = imported;               // import replaces current holdings
    saveHoldings(); expandedId = null;
    status.textContent = `Imported ${imported.length} coin(s). Saved on this device only.` +
      (failed.length ? ` Could not resolve: ${failed.join(", ")}.` : "");
    refreshHoldings();
  } else {
    status.textContent = "Nothing imported." + (failed.length ? ` Failed: ${failed.join(", ")}.` : "");
  }
});

$("btn-export").addEventListener("click", async () => {
  const json = JSON.stringify(holdings.map(h => ({ symbol: h.symbol, amount: h.amount })), null, 2);
  try {
    await navigator.clipboard.writeText(json);
    $("btn-export").textContent = "Copied ✓";
  } catch(e){
    $("import-box").hidden = false;
    $("import-text").value = json;
    $("import-status").textContent = "Clipboard unavailable — copy the JSON above manually.";
  }
  setTimeout(() => { $("btn-export").textContent = "Export holdings"; }, 2000);
});

/* ---------- moonshot controls ---------- */
$("btn-moon-search").addEventListener("click", () => {
  const box = $("moon-search-box");
  box.hidden = !box.hidden;
  if (!box.hidden) $("moon-search").focus();
});
$("moon-search-close").addEventListener("click", () => {
  $("moon-search-box").hidden = true; $("moon-search").value = "";
  moonFilters.query = ""; renderMoonshot();
});
$("moon-search").addEventListener("input", e => {
  moonFilters.query = e.target.value.trim().toLowerCase(); renderMoonshot();
});

function buildFilterSheet(){
  $("sort-options").innerHTML = SORTS.map(([key,label]) =>
    `<button class="chip ${moonFilters.sort === key ? "active" : ""}" data-sort="${key}">${label}</button>`).join("");
  $("dir-options").innerHTML = [["desc","High → low"],["asc","Low → high"]].map(([key,label]) =>
    `<button class="chip ${moonFilters.dir === key ? "active" : ""}" data-dir="${key}">${label}</button>`).join("");
  $("mcap-options").innerHTML = [[0,"Any size"],[5e8,"$500M+"],[1e9,"$1B+"],[1e10,"$10B+"]].map(([val,label]) =>
    `<button class="chip ${moonFilters.minMcap === val ? "active" : ""}" data-mcap="${val}">${label}</button>`).join("");
  $("f-hide-owned").checked = moonFilters.hideOwned;
  $("f-hide-stables").checked = moonFilters.hideStables;
  document.querySelectorAll("[data-sort]").forEach(b => b.addEventListener("click", () => {
    moonFilters.sort = b.dataset.sort; buildFilterSheet(); renderMoonshot(); }));
  document.querySelectorAll("[data-dir]").forEach(b => b.addEventListener("click", () => {
    moonFilters.dir = b.dataset.dir; buildFilterSheet(); renderMoonshot(); }));
  document.querySelectorAll("[data-mcap]").forEach(b => b.addEventListener("click", () => {
    moonFilters.minMcap = Number(b.dataset.mcap); buildFilterSheet(); renderMoonshot(); }));
}
$("f-hide-owned").addEventListener("change", e => { moonFilters.hideOwned = e.target.checked; renderMoonshot(); });
$("f-hide-stables").addEventListener("change", e => { moonFilters.hideStables = e.target.checked; renderMoonshot(); });
$("btn-moon-filter").addEventListener("click", () => { buildFilterSheet(); $("filter-sheet-backdrop").hidden = false; });
const closeSheet = () => { $("filter-sheet-backdrop").hidden = true; };
$("filter-close").addEventListener("click", closeSheet);
$("filter-done").addEventListener("click", closeSheet);
$("filter-sheet-backdrop").addEventListener("click", e => { if (e.target === e.currentTarget) closeSheet(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });
$("filter-reset").addEventListener("click", () => {
  Object.assign(moonFilters, { sort:"xath", dir:"desc", hideOwned:false, hideStables:true, minMcap:0 });
  buildFilterSheet(); renderMoonshot();
});

/* ---------- refresh wiring ---------- */
/* Auto-refresh every 15s while visible: one API call per cycle (active tab
   only) = 4/min, under CoinGecko keyless ~5/min. Pauses 60s after a 429. */
setInterval(() => {
  if (document.hidden || Date.now() < rateLimitedUntil) return;
  refreshActiveTab();
}, 15000);

async function refreshActiveTab(){
  if (activeTab === "moonshot") await refreshMoonshot();
  else await refreshHoldings();
}

/* ---------- pull to refresh ---------- */
(function setupPullToRefresh(){
  const ptr = $("ptr"), icon = $("ptr-icon"), text = $("ptr-text");
  const THRESHOLD = 64, MAX_PULL = 96;
  let startX = null, startY = null, pull = 0, engaged = false, refreshing = false;
  let suppressClickUntil = 0;

  function setIndicator(distance, state){
    ptr.style.setProperty("--ptr-y", `${distance}px`);
    ptr.style.opacity = distance > 0 ? Math.min(1, distance / 28) : 0;
    ptr.setAttribute("aria-hidden", distance > 0 ? "false" : "true");
    if (state === "refreshing"){
      icon.textContent = "⟳";
      icon.style.transform = "";
      text.textContent = "Refreshing…";
    } else if (distance >= THRESHOLD){
      icon.textContent = "↓";
      icon.style.transform = "rotate(180deg)";
      text.textContent = "Release to refresh";
    } else {
      icon.textContent = "↓";
      icon.style.transform = `rotate(${Math.min(180, (distance / THRESHOLD) * 180)}deg)`;
      text.textContent = "Pull to refresh";
    }
  }
  function reset(){
    startX = startY = null; pull = 0; engaged = false;
    ptr.classList.remove("dragging", "refreshing");
    setIndicator(0);
  }
  async function triggerRefresh(){
    refreshing = true;
    ptr.classList.remove("dragging");
    ptr.classList.add("refreshing");
    setIndicator(56, "refreshing");
    try { await refreshActiveTab(); }
    finally {
      refreshing = false;
      reset();
    }
  }

  document.addEventListener("touchstart", e => {
    if (refreshing || e.touches.length !== 1 || window.scrollY > 0) return;
    if (!$("filter-sheet-backdrop").hidden) return;
    if (e.target.closest("input, textarea, select, [contenteditable], #filter-sheet-backdrop")) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    pull = 0; engaged = false;
  }, { passive:true });

  document.addEventListener("touchmove", e => {
    if (startY === null || refreshing || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    if (!engaged){
      if (dy <= 0) return;                    // upward scroll: leave it alone
      if (Math.abs(dx) > dy){ startX = startY = null; return; } // horizontal gesture
      if (dy < 10 || window.scrollY > 0) return;
      engaged = true;
      ptr.classList.add("dragging");
    }
    if (dy <= 0){ pull = 0; setIndicator(0); return; }
    e.preventDefault();                       // stop iOS rubber-banding while pulling
    pull = Math.min(MAX_PULL, dy * 0.55);    // resistance, like native PTR
    setIndicator(pull);
  }, { passive:false });

  function endTouch(){
    if (startY === null) return;
    const shouldRefresh = engaged && pull >= THRESHOLD;
    if (engaged) suppressClickUntil = Date.now() + 400; // don't expand a row / tap a button on release
    startX = startY = null;
    if (shouldRefresh) triggerRefresh();
    else reset();
  }
  document.addEventListener("touchend", endTouch, { passive:true });
  document.addEventListener("touchcancel", () => { if (!refreshing) reset(); }, { passive:true });
  document.addEventListener("click", e => {
    if (Date.now() < suppressClickUntil){ e.preventDefault(); e.stopPropagation(); }
  }, true);
})();

/* ---------- boot ---------- */
loadFromCache();
render();               // instant paint from cache / empty state
refreshHoldings();
refreshMoonshot();

if ("serviceWorker" in navigator){
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
