/* Gold Making page. Reads ?page=gold from the hub's Apps Script web app (built by Gold.gs from the gold sheet).
 * View only: change recipes, crafters and settings on the gold sheet itself. */
const WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwqXMIlBNvm2qwm2Z4OZ8MWIKvVvo3W4iAeCnAdRGR8VCrZ-nQfUS1Pb1sId9cUxZYR/exec';
const REFRESH_MINUTES = 5;
const SAVED_KEY = 'wowSaved_gold';
const HOME_CITY = 'Orgrimmar';   // first waypoint stop
const MILL_TOON = 'Põts';         // mills herbs; the scribe (from the gold sheet) makes inks, glyphs and marks

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = id => document.getElementById(id) || document.createElement('div');   // sections a view doesn't have get a stand-in
let DATA = null;
let CRAFTS = null;   // other professions (?page=crafts), loaded after the gold data

/** 12.5 -> "12.50g", 1234.5 -> "1,235g". Blank for missing values. */
function g(n) {
  if (n == null || n === '') return '';
  const abs = Math.abs(n);
  return n.toLocaleString('en-US', { minimumFractionDigits: abs < 100 ? 2 : 0, maximumFractionDigits: abs < 100 ? 2 : 0 }) + 'g';
}
const pct = n => (n == null ? '' : Math.round(n * 100).toLocaleString('en-US') + '%');
const int = n => (n == null ? '' : Number(n).toLocaleString('en-US'));
const itemLink = (id, name) => id ? `<a class="item" href="https://www.wowhead.com/item=${encodeURIComponent(id)}" target="_blank" rel="noopener">${esc(name)}</a>` : esc(name);
const typeTag = t => `<span class="tag ${String(t).toLowerCase()}">${esc(t)}</span>`;
const profitCls = n => (n == null ? 'dim' : n > 0 ? 'pos' : n < 0 ? 'neg' : '');

/** Gold a day from one recipe if you take a fifth of the region's daily sales (at most 50 a day). */
const dayGold = (each, soldPerDay) => (each == null || soldPerDay == null ? null : each * Math.min(soldPerDay * 0.2, 50));
const extras = () => { if (window.goldExtras) window.goldExtras(); };   // charts, token card and highlights (gold-extras.js)
let RUN = null;   // the worked-out shopping list: null while loading, { empty: true } with nothing on the list
const runHook = () => { if (window.goldRun) window.goldRun(); };        // run panel, game pastes and checklist (gold-run.js)

function toast(msg, bad) {
  const t = $('toast');
  t.textContent = msg; t.className = bad ? 'bad' : ''; t.style.display = 'block';
  clearTimeout(toast.h); toast.h = setTimeout(() => { t.style.display = 'none'; }, 4000);
}

/* ------------------------------------------------------------------ sections */
function glance(d) {
  const known = d.recipes.filter(r => r.known && r.type !== 'Reagent');
  const makers = known.filter(r => r.profit != null && r.profit >= d.threshold);
  const best = known.filter(r => r.profit != null).sort((a, b) => b.profit - a.profit)[0];
  const learn = d.recipes.filter(r => !r.known && r.type !== 'Reagent' && r.profit != null && r.profit >= d.threshold);
  const hot = d.hot[0];
  $('glance').innerHTML = `
    <a class="stat-box gold" href="#scribe"><h3>Gold makers now</h3><p>${makers.length}</p><div class="small">known recipes at ${g(d.threshold)}+ profit</div></a>
    <div class="stat-box gold wide"><h3>Best craft right now</h3><p>${best ? itemLink(best.id, best.name) + ' · ' + g(best.profit) : 'No prices yet'}</p></div>
    <div class="stat-box"><h3>Hottest seller (24h)</h3><p>${hot ? esc(hot.name) : 'Collecting'}</p><div class="small">${hot ? int(hot.sold) + ' sold (est.)' : 'needs a day of snapshots'}</div></div>
    <a class="stat-box" href="#scribe" data-gfjump="learn"><h3>Worth learning</h3><p>${learn.length}</p><div class="small">unlearned recipes at ${g(d.threshold)}+</div></a>`;
}

function hotTable(d, bodyOnly) {
  $('hot-note').textContent = d.hotNote || '';
  if (!d.hot.length) {
    $('hot').innerHTML = '<p class="empty">No sales estimates yet. Each refresh saves a snapshot of the Auction House; sellers show up here once listings start disappearing between snapshots.</p>';
    return;
  }
  const byItem = {}; d.recipes.forEach(r => { if (r.id) byItem[r.id] = r; });
  const all = d.hot.map(h => { const r = byItem[h.id] || {};
    return { h, r, f: { soldPerDay: r.soldPerDay, saleRate: r.saleRate, profit: r.profit, margin: r.margin, price: h.avg ?? r.price } }; });
  const list = all.filter(x => passes('hot', x.f));
  const shown = list.slice(0, filterOn('hot') ? 50 : 15);
  const rows = shown.map(({ h, r }) => `<tr>
    <td>${itemLink(h.id, h.name)}</td><td>${typeTag(h.type)}</td>
    <td>${h.known ? '<span class="tag yes">Known</span>' : '<span class="tag">Not learned</span>'}</td>
    <td class="num">${int(h.sold)}</td><td class="num">${r.soldPerDay == null ? '' : num1(r.soldPerDay)}</td><td class="num">${r.saleRate == null ? '' : pct1(r.saleRate)}</td>
    <td class="num">${g(h.avg)}</td><td class="num">${g(r.cost)}</td><td class="num ${profitCls(r.profit)}">${g(r.profit)}</td>
    <td class="num ${profitCls(r.margin)}">${pct(r.margin)}</td><td class="num">${int(h.listed)}</td>${addCell(h.known && r.rid ? 'r:' + r.rid : '')}</tr>`).join('');
  const head = `<tr><th>Item</th><th>Type</th><th>Scribe</th><th class="num" title="Listings that disappeared between snapshots; includes expired and cancelled auctions">Est. sold (24h)</th>`
    + `<th class="num" title="TSM: average sold per day across the US region">TSM sold/day</th><th class="num" title="TSM: share of auctions that sell">Sale rate</th><th class="num">Avg price</th><th class="num">Cost to craft</th>`
    + `<th class="num">Profit each</th><th class="num">Margin</th><th class="num">Listed now</th><th>Add to list</th></tr>`
    + filterRow('hot', [null, null, null, null, 'soldPerDay', 'saleRate', 'price', null, 'profit', 'margin', null, null]);
  putTable('hot', head, rows || emptyRow(12), bodyOnly);
  $('hot-count').textContent = filterOn('hot') ? `${list.length} of ${all.length} match` : '';
}

/* ------------------------------------------------------------------ column filters
 * Minimum values for Hot sellers and Gold makers. Blank means no filter. Saved in this browser. */
const FILTER_KEY = 'wowGoldFilters';
const FILTER_FIELDS = [
  { k: 'soldPerDay', label: 'Sold/day at least', step: '1', unit: '' },
  { k: 'saleRate', label: 'Sale rate at least', step: '1', unit: '%', scale: 0.01 },
  { k: 'profit', label: 'Profit at least', step: '10', unit: 'g' },
  { k: 'margin', label: 'Margin at least', step: '5', unit: '%', scale: 0.01 },
  { k: 'price', label: 'AH price at least', step: '10', unit: 'g' },
  { k: 'deProfit', label: 'Disenchant profit at least', step: '10', unit: 'g' },
];
let filters = { hot: {}, makers: {}, crafts: {} };
const CRAFT_DEFAULTS = {};   // Other professions start at "any" for every filter
/* Each Other professions category keeps its own filters (and shows the ones that matter for it) */
const CRAFT_FILTERS = { money: ['soldPerDay', 'profit', 'margin', 'saleRate'], regular: ['soldPerDay', 'profit', 'margin', 'saleRate'],
  shuffle: ['deProfit', 'soldPerDay', 'price'], Mount: ['profit', 'price', 'soldPerDay'], Transmog: ['profit', 'price', 'soldPerDay', 'saleRate'],
  Pet: ['profit', 'price', 'soldPerDay'], all: ['soldPerDay', 'profit', 'margin', 'saleRate', 'price', 'deProfit'] };
let craftsBy = {};
try { const f = JSON.parse(localStorage.getItem(FILTER_KEY) || '{}'); ['hot', 'makers'].forEach(k => { if (f[k]) filters[k] = f[k]; }); craftsBy = f.craftsBy || {}; } catch (e) { craftsBy = {}; }
filters.crafts = craftsBy.money = craftsBy.money || {};
const saveFilters = () => { try { localStorage.setItem(FILTER_KEY, JSON.stringify({ hot: filters.hot, makers: filters.makers, craftsBy })); } catch (e) { /* storage blocked */ } };
/** Filter panel above a table: one "at least" box per field, saved in this browser. */
function filterBar(table, keys, defaults) {
  const box = k => { const f = FILTER_FIELDS.find(x => x.k === k);
    return `<label class="fb-f"><span>${f.label.replace(' at least', '').replace('AH price', 'Sell price').replace('Profit', 'Profit each')}</span><span class="fb-in"><em>&ge;</em><input type="number" data-ftable="${table}" data-fk="${k}" step="${f.step}" value="${filters[table][k] ?? ''}" placeholder="any">${f.unit ? `<i>${f.unit}</i>` : ''}</span></label>`; };
  return `<div class="fbar"><div class="fb-grid">${keys.map(box).join('')}</div><div class="fb-btns"><button type="button" class="copy" data-fclear="${table}">Clear filters</button><span class="fcount" id="${table}-count"></span></div></div>`;
}
const filterOn = t => FILTER_FIELDS.some(f => filters[t][f.k] != null && filters[t][f.k] !== '');
function passes(table, row) {
  return FILTER_FIELDS.every(f => {
    const v = filters[table][f.k];
    if (v == null || v === '') return true;
    return row[f.k] != null && row[f.k] >= v * (f.scale || 1) - 1e-9;
  });
}
/** A header row of "at least" boxes, one under each column it filters. cols: filter key or null per column. */
function filterRow(table, cols) {
  return '<tr class="frow">' + cols.map((k, i) => {
    const f = k && FILTER_FIELDS.find(x => x.k === k);
    if (f) return `<th class="num"><span class="fin" title="${f.label}${f.unit ? ' (' + f.unit + ')' : ''}"><span class="ge">&ge;</span><input type="number" data-ftable="${table}" data-fk="${f.k}" step="${f.step}" value="${filters[table][f.k] ?? ''}" placeholder="any" aria-label="${f.label}">${f.unit ? `<span class="u">${f.unit}</span>` : ''}</span></th>`;
    if (i === 0) return `<th class="fhead">Filter: at least <button type="button" class="copy" data-fclear="${table}">Clear</button> <span class="fcount" id="${table}-count"></span></th>`;
    return '<th></th>';
  }).join('') + '</tr>';
}
const emptyRow = n => `<tr><td colspan="${n}" class="empty">Nothing matches these filters.</td></tr>`;
/** Typing in a filter box only redraws the rows, so the box keeps focus. */
function putTable(id, head, body, bodyOnly) {
  const tb = bodyOnly && $(id).querySelector('tbody');
  if (tb) tb.innerHTML = body;
  else $(id).innerHTML = `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
}
const addCell = key => (key ? `<td class="addc"><input type="number" class="add-qty" min="1" max="10000" value="10" aria-label="How many"><button type="button" class="copy add-btn" data-add="${key}">Add</button></td>` : '<td></td>');

const SELLS_WELL = 3;   // sold per day across the region, for the "Sells well" filter
const num1 = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: n < 0.1 ? 3 : n < 10 ? 1 : 0 });
const pct1 = n => (Math.round(n * 1000) / 10).toLocaleString('en-US') + '%';

const WAY_LABEL = { 'Buy on AH': 'Buy on AH', 'Craft it': 'Craft it', 'Mill herbs': 'Mill herbs', 'Vendor': 'Vendor', 'Ink trader': 'Ink trader', 'Farm (my cost)': 'Farm (my cost)', 'No price': 'No price' };
const cheapestCls = (val, used) => (val != null && used != null && Math.abs(val - used) < 0.005 ? 'pos' : '');

function inksTable(d) {
  const list = d.materials.filter(m => m.craft != null || m.trade != null).filter(m => /Ink$/.test(m.name) || m.craft != null)
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) { $('inks').innerHTML = '<p class="empty">No ink recipes found.</p>'; return; }
  if (d.umbralCost != null) $('inks-note').textContent = `Cheapest of the Auction House, crafting from the cheapest pigment, and the ink trader (1 Umbral Ink ≈ ${g(d.umbralCost)}, 10 for rare inks). Recipe costs above use the cheapest.`;
  const rows = list.map(i => `<tr><td>${itemLink(i.id, i.name)}</td>
      <td class="num ${cheapestCls(i.ah, i.used)}">${g(i.ah)}</td><td class="num ${cheapestCls(i.craft, i.used)}">${g(i.craft)}</td>
      <td class="num ${cheapestCls(i.trade, i.used)}">${g(i.trade)}</td><td>${esc(WAY_LABEL[i.way] || i.way)}</td></tr>`).join('');
  $('inks').innerHTML = `<table><thead><tr><th>Ink</th><th class="num">AH price</th><th class="num">Craft (cheapest pigment)</th><th class="num">Ink trader</th><th>Cheapest way</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function bestMill(d, pigmentId) {
  return d.milling.filter(m => m.pigmentId === pigmentId && m.costEach != null).sort((a, b) => a.costEach - b.costEach)[0] || null;
}

function pigmentsTable(d) {
  const list = d.materials.filter(m => m.mill != null || d.milling.some(x => x.pigmentId === m.id)).sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) { $('pigments').innerHTML = '<p class="empty">No milling data yet.</p>'; return; }
  const rows = list.map(p => {
    const best = bestMill(d, p.id);
    return `<tr><td>${itemLink(p.id, p.name)}</td><td class="num ${cheapestCls(p.ah, p.used)}">${g(p.ah)}</td>
      <td class="num ${cheapestCls(p.mill, p.used)}">${g(p.mill)}</td>
      <td>${best ? `${itemLink(best.herbId, best.herb)} <span class="dim">(${g(best.herbPrice)} each, ~${best.perMill} per mill)</span>` : '<span class="dim">no priced herb</span>'}</td>
      <td>${esc(WAY_LABEL[p.way] || p.way)}</td></tr>`;
  }).join('');
  $('pigments').innerHTML = `<table><thead><tr><th>Pigment</th><th class="num">AH price</th><th class="num">Mill cost</th><th>Cheapest herb to mill</th><th>Cheapest way</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/* ------------------------------------------------------------------ shopping list calculator
 * Expands a glyph/mark (or an ink) into what to buy, mill, trade and craft, following each material's
 * cheapest way from the gold sheet. Works level by level so shared materials are added up before rounding. */
let calcIndex = null;
function buildIndex(d) {
  const mat = {}; d.materials.forEach(m => { mat[m.id] = m; });
  const reag = {}; d.reagents.forEach(([rid, id, name, q]) => { (reag[rid] = reag[rid] || []).push({ id, name, q }); });
  const craftOf = {}; d.recipes.filter(r => r.type === 'Reagent' && r.known && r.id).forEach(r => { craftOf[r.id] = r; });
  const trade = {}; d.trades.forEach(t => { trade[t.id] = t; });
  const vendor = {}; d.vendor.forEach(v => { vendor[v.id] = v; });
  const names = {}; d.materials.forEach(m => { names[m.id] = m.name; }); d.milling.forEach(m => { names[m.herbId] = m.herb; names[m.pigmentId] = m.pigment; });
  d.trades.forEach(t => { names[t.id] = t.name; });
  const umbral = d.materials.find(m => m.name === 'Umbral Ink');
  const herbPrice = {}; d.milling.forEach(m => { if (m.herbPrice != null) herbPrice[m.herbId] = m.herbPrice; });
  const pigPrice = {}; (d.depth ? Object.keys(d.depth) : []).forEach(id => { if (d.depth[id].length) pigPrice[id] = d.depth[id][0][0]; });
  // Other professions (Blacksmithing, Engineering, ...): their reagents, AH and vendor prices
  if (CRAFTS) {
    CRAFTS.reagents.forEach(([rid, id, name, q]) => { (reag[rid] = reag[rid] || []).push({ id, name, q }); });
    CRAFTS.prices.forEach(p => {
      names[p.id] = names[p.id] || p.name;
      if (!mat[p.id]) mat[p.id] = { id: p.id, name: p.name, ah: p.ah, listed: p.listed, way: 'Buy on AH' };
      if (p.vendor != null && !vendor[p.id]) vendor[p.id] = { id: p.id, name: p.name, price: p.vendor, pay: p.vendor, npc: '', zone: '' };
    });
  }
  return { mat, reag, craftOf, trade, vendor, names, herbPrice, pigPrice, umbralId: umbral ? umbral.id : null };
}

/* Crafting stats: best guesses from the gold sheet's Settings tab, only for newer expansions' recipes */
function craftFx(r) {
  const cs = DATA && DATA.craftStats;
  if (!cs || !r || !cs.exps.some(e => String(r.exp).indexOf(e) === 0)) return { yieldX: 1, reagX: 1 };
  return { yieldX: 1 + cs.mcChance * cs.mcExtra, reagX: 1 - cs.resChance * cs.resSave };
}

/** Cost of buying n from the AH, working up through the cheapest listings.
 *  {total, each (average), lowest, top (dearest price paid), short (more than the listings we know of)} */
function ahBuy(id, n) {
  const ix = calcIndex, lad = DATA.depth && DATA.depth[id];
  if (!lad || !lad.length) {
    const p = ix.mat[id] && ix.mat[id].ah != null ? ix.mat[id].ah : ix.herbPrice[id];
    return p == null ? null : { total: p * n, each: p, lowest: p, top: p, short: 0 };
  }
  let left = n, total = 0, top = lad[0][0];
  for (const [p, q] of lad) { const take = Math.min(left, q); total += take * p; left -= take; top = p; if (left <= 0) break; }
  const short = Math.max(0, left);
  total += short * top;
  return { total, each: total / n, lowest: lad[0][0], top, short };
}
const sellEach = id => { const m = calcIndex.mat[id]; const p = m && m.ah != null ? m.ah : calcIndex.pigPrice[id]; return p == null ? 0 : p * (1 - DATA.ahCut); };

/** Cheapest way to get n of an item at this quantity: buy, vendor, craft, mill or trade.
 *  Works with the real AH listings, so a big buy can tip it towards milling or crafting. */
function bestWay(id, n, depth, memo, goblin) {
  const key = id + '|' + Math.ceil(n) + '|' + depth;
  if (memo[key]) return memo[key];
  const ix = calcIndex, m = ix.mat[id], opts = [];
  n = Math.ceil(n);
  if (m && m.mine != null) { const r = { way: 'Farm (my cost)', cost: m.mine * n }; memo[key] = r; return r; }
  const ah = ahBuy(id, n); if (ah) opts.push({ way: 'Buy on AH', cost: ah.total });
  const v = ix.vendor[id]; if (v) opts.push({ way: 'Vendor', cost: vendorPrice(v, goblin) * n });
  if (depth < 5) {
    const r = ix.craftOf[id];
    if (r) {
      const fx = craftFx(r), crafts = Math.ceil(n / ((r.yield || 1) * fx.yieldX));
      let c = 0, ok = true;
      (ix.reag[r.rid] || []).forEach(x => { const b = bestWay(x.id, x.q * crafts * fx.reagX, depth + 1, memo, goblin); if (b.cost == null) ok = false; else c += b.cost; });
      if (ok) opts.push({ way: 'Craft it', cost: c });
    }
    DATA.milling.filter(x => x.pigmentId === id).forEach(x => {
      const mills = Math.ceil(n / x.perMill), herb = ahBuy(x.herbId, mills * 5);
      if (!herb) return;
      const spare = DATA.milling.filter(y => y.herbId === x.herbId && y.pigmentId !== id).reduce((s, y) => s + Math.floor(mills * y.perMill) * sellEach(y.pigmentId), 0);
      opts.push({ way: 'Mill herbs', cost: Math.max(0, herb.total - spare), mill: x });
    });
    const t = ix.trade[id];
    if (t && ix.umbralId && id !== ix.umbralId) { const b = bestWay(ix.umbralId, n * t.umbral, depth + 1, memo, goblin); if (b.cost != null) opts.push({ way: 'Ink trader', cost: b.cost }); }
  }
  opts.sort((a, b) => a.cost - b.cost);
  const r = opts[0] || { way: 'No price', cost: null };
  memo[key] = r;
  return r;
}
const vendorPrice = (v, goblin) => (goblin && v.pay != null ? v.pay : v.price);   // pay = the Goblin price

function calcPlan(d, targets, goblin) {
  const ix = calcIndex, memo = {};
  const plan = { ah: {}, vendor: {}, farm: {}, mills: {}, trades: {}, crafts: {}, unknown: {}, finals: [], boosted: false };
  let level = {};
  const addTo = (map, id, n) => { map[id] = (map[id] || 0) + n; };
  // Everything on the list goes in together, so shared inks and herbs are added up before rounding
  targets.forEach(({ target, qty }) => {
    if (target.kind === 'recipe') {
      const fx = craftFx(target.recipe);
      if (fx.reagX < 1) plan.boosted = true;
      (ix.reag[target.rid] || []).forEach(r => addTo(level, r.id, r.q * qty * fx.reagX));
      plan.finals.push({ name: target.name, qty, recipe: target.recipe });
    } else addTo(level, target.id, qty);
  });

  for (let depth = 0; depth < 8 && Object.keys(level).length; depth++) {
    const next = {};
    Object.keys(level).forEach(key => {
      const id = Number(key), need = Math.ceil(level[key] - 1e-9);
      const best = bestWay(id, need, 0, memo, goblin), way = best.way;
      if (way === 'Craft it') {
        const r = ix.craftOf[id], fx = craftFx(r), crafts = Math.ceil(need / ((r.yield || 1) * fx.yieldX));
        if (fx.reagX < 1) plan.boosted = true;
        addTo(plan.crafts, id, crafts);
        (ix.reag[r.rid] || []).forEach(x => addTo(next, x.id, x.q * crafts * fx.reagX));
      } else if (way === 'Mill herbs') {
        // One pile of herbs per herb: Umbral and Luminous from Nightshade come out of the same mills
        const x = best.mill;
        const cur = plan.mills[x.herbId] || (plan.mills[x.herbId] = { herbId: x.herbId, herb: x.herb, needs: {}, mills: 0 });
        addTo(cur.needs, id, need);
      } else if (way === 'Ink trader') {
        const t = ix.trade[id];
        addTo(plan.trades, id, need);
        addTo(next, ix.umbralId, need * t.umbral);
      } else if (way === 'Vendor') addTo(plan.vendor, id, need);
      else if (way === 'Farm (my cost)') addTo(plan.farm, id, need);
      else if (way === 'No price') addTo(plan.unknown, id, need);
      else addTo(plan.ah, id, need);
    });
    level = next;
  }
  // Mill enough for the pigment that needs the most mills; the rest of each mill covers other needs or gets sold.
  plan.spareValue = 0;
  Object.values(plan.mills).forEach(m => {
    const rows = d.milling.filter(x => x.herbId === m.herbId);
    m.mills = Math.max(0, ...Object.keys(m.needs).map(pid => { const x = rows.find(y => y.pigmentId === Number(pid)); return x ? Math.ceil(m.needs[pid] / x.perMill) : 0; }));
    addTo(plan.ah, m.herbId, m.mills * 5);
    m.out = [];
    rows.forEach(x => {
      const got = Math.floor(m.mills * x.perMill), forList = Math.min(got, m.needs[x.pigmentId] || 0);
      let left = got - forList, use = 0;
      const ahNeed = plan.ah[x.pigmentId] || 0;
      if (left && ahNeed) { use = Math.min(left, ahNeed); left -= use; plan.ah[x.pigmentId] -= use; if (plan.ah[x.pigmentId] <= 0) delete plan.ah[x.pigmentId]; }
      const value = left * sellEach(x.pigmentId);
      plan.spareValue += value;
      if (got) m.out.push({ id: x.pigmentId, name: x.pigment, got, used: forList + use, sell: left, value });
    });
  });
  // prices: AH through the real listings, vendors at the (Goblin) price
  const vendorEach = id => { const v = ix.vendor[id]; return v ? vendorPrice(v, goblin) : null; };
  plan.ahRows = Object.keys(plan.ah).map(id => { const qty = Math.ceil(plan.ah[id] - 1e-9), b = ahBuy(Number(id), qty);
    return { id: Number(id), name: ix.names[id] || ('Item ' + id), qty, each: b ? b.each : null, total: b ? b.total : null, lowest: b ? b.lowest : null, top: b ? b.top : null, short: b ? b.short : 0 }; })
    .filter(r => r.qty > 0).sort((a, b) => (b.total ?? 0) - (a.total ?? 0));
  plan.vendorRows = Object.keys(plan.vendor).map(id => ({ id: Number(id), name: ix.names[id] || ix.vendor[id].name, qty: Math.ceil(plan.vendor[id] - 1e-9), each: vendorEach(id) }));
  plan.cost = plan.ahRows.reduce((s, r) => s + (r.total || 0), 0) + plan.vendorRows.reduce((s, r) => s + (r.each || 0) * r.qty, 0)
    + Object.keys(plan.farm).reduce((s, id) => s + ((ix.mat[id] && ix.mat[id].mine) || 0) * plan.farm[id], 0);
  plan.missing = plan.ahRows.filter(r => r.each == null).length + Object.keys(plan.unknown).length;
  return plan;
}
const netCost = p => p.cost - p.spareValue;   // spare pigments get sold, so they count against the cost
/** The plan at Goblin prices: worked out afresh, so items can move from the AH to a vendor.
 *  If shared mills make that dearer than the normal plan with its vendor items discounted, the latter is used. */
function goblinPlan(d, targets, base) {
  const fresh = calcPlan(d, targets, true);
  const rows = base.vendorRows.map(r => Object.assign({}, r, { each: vendorPrice(calcIndex.vendor[r.id], true) }));
  const off = base.vendorRows.reduce((s, r, i) => s + ((r.each || 0) - (rows[i].each || 0)) * r.qty, 0);
  const same = Object.assign({}, base, { vendorRows: rows, cost: base.cost - off });
  return netCost(same) < netCost(fresh) - 1e-6 ? same : fresh;
}

function copyBtn(text, label) { return `<button type="button" class="copy" data-copy="${esc(text)}">${label || 'Copy'}</button>`; }

/* ------------------------------------------------------------------ running shopping list
 * Add from the tables or the picker; adding the same item again adds to its count. Saved in this browser. */
const CART_KEY = 'wowGoldCart', GOBLIN_KEY = 'wowGoldGoblin';
let cart = [];
try { cart = JSON.parse(localStorage.getItem(CART_KEY) || '[]').filter(c => c && c.key && c.qty > 0); } catch (e) { cart = []; }
const saveCart = () => { try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* storage blocked */ } };
const clampQty = v => Math.max(1, Math.min(10000, parseInt(v, 10) || 1));

/** What one crafted item is worth to you: selling it (after the AH cut) or disenchanting it, whichever pays more. */
function exitOf(r, cut) {
  const sell = r && r.price != null ? r.price * (1 - cut) : null, de = r && r.de != null ? r.de : null;
  if (sell == null && de == null) return null;
  return de != null && (sell == null || de > sell) ? { each: de, how: 'Disenchant' } : { each: sell, how: 'Sell' };
}
const bestProfit = r => (r.deProfit != null && (r.profit == null || r.deProfit > r.profit) ? r.deProfit : r.profit);

function cartTarget(d, key) {
  if (key.startsWith('c:')) { const r = CRAFTS && CRAFTS.crafts.find(x => String(x.rid) === key.slice(2)); return r ? { kind: 'recipe', rid: r.rid, name: r.name, recipe: r } : null; }
  if (key.startsWith('r:')) { const r = d.recipes.find(x => String(x.rid) === key.slice(2)); return r ? { kind: 'recipe', rid: r.rid, name: r.name, recipe: r } : null; }
  const id = Number(key.slice(2)); const name = calcIndex && calcIndex.names[id];
  return name ? { kind: 'item', id, name } : null;
}
function addToCart(key, qty) {
  qty = clampQty(qty);
  const c = cart.find(x => x.key === key);
  if (c) c.qty += qty; else cart.push({ key, qty });
  saveCart(); renderCalc();
  const t = DATA && cartTarget(DATA, key), total = cart.find(x => x.key === key).qty;
  toast(`Added ${qty} × ${t ? t.name : 'item'}${total > qty ? ` (${total} on the list)` : ''}`);
}

function renderCart(d, items) {
  if (!items.length) { $('cart').innerHTML = ''; return; }
  const rows = items.map(({ c, t }) => { const r = t.recipe;
    const each = r ? bestProfit(r) ?? null : null;
    return `<tr><td>${t.kind === 'recipe' ? itemLink(r.id, t.name) : itemLink(t.id, t.name)}</td>
      <td class="num"><input type="number" class="cart-qty" data-key="${esc(c.key)}" min="1" max="10000" value="${c.qty}" aria-label="How many"></td>
      <td class="num ${profitCls(each)}">${g(each)}</td><td class="num ${profitCls(each)}">${each == null ? '' : g(each * c.qty)}</td>
      <td class="num">${r && r.soldPerDay != null ? num1(r.soldPerDay) : ''}</td>
      <td class="num"><button type="button" class="copy" data-remove="${esc(c.key)}" title="Remove from the list">Remove</button></td></tr>`; }).join('');
  $('cart').innerHTML = `<div class="calc-block"><h3>On your list <button type="button" class="copy" data-cart-clear>Clear list</button></h3>
    <table><thead><tr><th>Item</th><th class="num">How many</th><th class="num">Profit each</th><th class="num">Profit total</th><th class="num" title="TSM: sold per day across the US region">Sold/day</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderCalc() {
  const d = DATA; if (!d || !calcIndex) return;
  const goblin = $('calc-goblin').checked;
  const items = cart.map(c => ({ c, t: cartTarget(d, c.key) })).filter(x => x.t);
  renderCart(d, items);
  if (!items.length) {
    $('calc-out').innerHTML = '<p class="empty">Your list is empty. Tick crafts in the plan above, use <b>Add</b> on Glyphs &amp; Marks or Other Professions, or pick something here.</p>';
    RUN = { empty: true }; runHook();
    return;
  }
  // Both plans, whichever is shown: the difference is what the Goblin Mage saves (less than a copper is rounding)
  const targets = items.map(x => ({ target: x.t, qty: x.c.qty }));
  const base = calcPlan(d, targets, false), gob = goblinPlan(d, targets, base), plan = goblin ? gob : base;
  const diff = netCost(base) - netCost(gob), saving = diff >= 0.0001 && gob.vendorRows.length ? diff : 0;
  const ix = calcIndex;

  const recipes = items.filter(x => x.t.kind === 'recipe');
  const unlisted = recipes.filter(x => !exitOf(x.t.recipe, d.ahCut)).map(x => x.t.name);
  const deCount = recipes.filter(x => { const e = exitOf(x.t.recipe, d.ahCut); return e && e.how === 'Disenchant'; }).map(x => x.t.name);
  const revenue = recipes.length ? recipes.reduce((s, x) => { const e = exitOf(x.t.recipe, d.ahCut); return s + (e ? e.each * x.c.qty : 0); }, 0) : null;
  const profit = revenue != null ? revenue - plan.cost + plan.spareValue : null;
  const crafts = recipes.reduce((s, x) => s + x.c.qty, 0);
  const sum = `<div class="calc-sum">
    <div class="mini"><div class="k">Materials cost</div><div class="v">${g(plan.cost)}</div></div>
    ${recipes.length ? `<div class="mini"><div class="k">${deCount.length ? 'Sells or disenchants for' : 'Sells for'} (after ${Math.round(d.ahCut * 100)}% cut)</div><div class="v">${g(revenue)}</div></div>
    ${plan.spareValue >= 1 ? `<div class="mini"><div class="k">Spare pigments to sell</div><div class="v">${g(plan.spareValue)}</div></div>` : ''}
    <div class="mini"><div class="k">Profit for the list${plan.spareValue >= 1 ? ' (incl. spares)' : ''}</div><div class="v ${profit >= 0 ? 'pos' : 'neg'}">${g(profit)}</div></div>
    <div class="mini"><div class="k">Crafts</div><div class="v">${int(crafts)} <span class="dim" style="font-size:12px">(${recipes.length} kind${recipes.length > 1 ? 's' : ''})</span></div></div>` : ''}
  </div>`;

  const ahTable = plan.ahRows.length ? `<div class="calc-block"><h3>Buy on the Auction House ${copyBtn(plan.ahRows.map(x => x.name).join('\n'), 'Copy all names')}</h3>
    <table><thead><tr><th>Item</th><th class="num">Quantity</th><th class="num" title="Average over the cheapest listings you'd buy">Price each (avg)</th><th class="num">Total</th></tr></thead><tbody>${plan.ahRows.map(x => `<tr data-tick="ah:${x.id}:${x.qty}">
      <td>${itemLink(x.id, x.name)}${copyBtn(x.name)}</td><td class="num">${int(x.qty)}</td><td class="num">${x.each == null ? '<span class="dim">not listed</span>' : (x.each < 0.01 ? '&lt;0.01g' : g(x.each))
        + (x.top != null && x.top > x.lowest * 1.05 ? `<div class="sub">${g(x.lowest)} up to ${g(x.top)}</div>` : '')
        + (x.short ? `<div class="sub warn">only ${int(x.qty - x.short)} listed cheaply</div>` : '')}</td>
      <td class="num">${x.total == null ? '' : g(x.total)}</td></tr>`).join('')}</tbody></table></div>` : '';

  const vendorTable = plan.vendorRows.length ? `<div class="calc-block"><h3>Buy from a vendor${goblin && saving > 0 ? ' (Goblin price)' : ''} ${copyBtn(plan.vendorRows.map(x => x.name).join('\n'), 'Copy all names')}</h3>
    <table><thead><tr><th>Item</th><th class="num">Quantity</th><th class="num">Price each</th><th class="num">Total</th></tr></thead><tbody>${plan.vendorRows.map(x => `<tr data-tick="v:${x.id}:${x.qty}">
      <td>${itemLink(x.id, x.name)}${copyBtn(x.name)}</td><td class="num">${int(x.qty)}</td><td class="num">${x.each == null ? '' : (x.each < 0.01 ? '&lt;0.01g' : g(x.each))}</td>
      <td class="num">${x.each == null ? '' : (x.each * x.qty < 0.01 ? '&lt;0.01g' : g(x.each * x.qty))}</td></tr>`).join('')}</tbody></table></div>` : '';

  // Steps grouped by the character who does them: miller first, then the scribe, then other crafters
  const scribe = d.character || 'Scribe';
  const miller = (d.crafters || []).some(c => c.name === MILL_TOON) ? MILL_TOON : scribe;
  const who = {};   // toon -> { section -> [{ key (for the tick), text (game paste), sub (run sheet), html }] }
  const shortPig = n => String(n).replace(/ Pigment$/, '');
  const line = (verb, name, qty, right) => `<span class="st-n" title="${esc(verb + ' ' + name)}"><span class="st-v">${verb}</span> ${esc(name)}</span><span class="st-q">${qty}</span><span class="st-r">${right || ''}</span>`;
  const put = (toon, sec, key, text, html, sub) => { ((who[toon] = who[toon] || {})[sec] = who[toon][sec] || []).push({ key, text, html, sub: sub || '' }); };
  Object.values(plan.mills).forEach(m => {
    const used = m.out.filter(x => x.used), sold = m.out.filter(x => x.sell);
    const pigs = (label, list, k) => (list.length ? [label + ' ' + list.map(x => `${x[k]} ${shortPig(x.name)}`).join(', ')] : []);
    const sub = [].concat(pigs('makes', m.out, 'got'), pigs('keep', used, 'used'), pigs('sell', sold, 'sell')).join('; ');
    put(miller, 'Milling', `m:${m.herbId}:${m.mills}`, `Mill ${m.herb} x${m.mills * 5}`, line('Mill', m.herb, '× ' + int(m.mills * 5), `<span class="dim">${int(m.mills)} mills</span>`)
      + `<div class="st-sub"><span>Makes</span>${m.out.map(x => `${int(x.got)} ${esc(shortPig(x.name))}`).join(' · ')}</div>`
      + (used.length ? `<div class="st-sub"><span>Keep</span>${used.map(x => `<b>${int(x.used)} ${esc(shortPig(x.name))}</b>`).join(' · ')}</div>` : '')
      + (sold.length ? `<div class="st-sub"><span>Sell</span>${sold.map(x => `${int(x.sell)} ${esc(shortPig(x.name))} <span class="pos">~${g(x.value)}</span>`).join(' · ')}</div>` : ''), sub);
  });
  if (Object.keys(plan.mills).length && miller !== scribe) put(miller, 'Milling', `send:${Object.values(plan.mills).map(m => m.mills).join('-')}`, 'Send pigments to ' + scribe, line('Send', 'pigments to ' + scribe, '', '<span class="dim">bank / mail</span>'));
  Object.keys(plan.trades).forEach(id => { const t = ix.trade[id]; put(scribe, 'Inks', `t:${id}:${plan.trades[id]}`, `Trade for ${t.name} x${plan.trades[id]}`, line('Trade for', t.name, '× ' + int(plan.trades[id]), `<span class="dim">${int(plan.trades[id] * t.umbral)} Umbral Ink</span>`)); });
  Object.keys(plan.crafts).forEach(id => { const rr = ix.craftOf[id]; const who2 = rr && rr.who ? rr.who : scribe;
    put(who2, rr && rr.prof && rr.prof !== 'Inscription' ? 'Materials' : 'Inks', `c:${id}:${plan.crafts[id]}`, `Craft ${rr ? rr.name : ix.names[id]} x${plan.crafts[id]}`, line('Craft', rr ? rr.name : ix.names[id], '× ' + int(plan.crafts[id]), rr && rr.yield > 1 ? `<span class="dim">makes ${int(plan.crafts[id] * rr.yield)}</span>` : '')); });
  plan.finals.forEach(f => { const r = f.recipe || {}, toon = r.who || scribe, prof = r.prof || 'Inscription';
    const sec = prof === 'Inscription' ? (/^Mark/i.test(f.name) ? 'Marks' : /^Glyph/i.test(f.name) ? 'Glyphs' : 'Inscription') : prof;
    put(toon, sec, `f:${f.name}:${f.qty}`, `Craft ${f.name} x${f.qty}`, line('Craft', f.name, '× ' + int(f.qty), r.price != null ? `<span class="dim">post</span> ${g(r.price)}` : '')); });
  Object.keys(plan.farm).forEach(id => put(scribe, 'From your bags', `bag:${id}:${plan.farm[id]}`, `Use ${ix.names[id]} x${plan.farm[id]}`, line('Use', ix.names[id], '× ' + int(plan.farm[id]), '<span class="dim">farmed</span>')));
  const ORDER = ['Milling', 'Materials', 'Inks', 'Glyphs', 'Marks', 'Inscription'];
  const toons = Object.keys(who).sort((x, y) => (x === miller ? -1 : y === miller ? 1 : 0) || (x === scribe ? -1 : y === scribe ? 1 : 0) || x.localeCompare(y));
  const steps = toons.map(toon => ({ toon, secs: Object.keys(who[toon]).sort((x, y) => (ORDER.indexOf(x) + 1 || 99) - (ORDER.indexOf(y) + 1 || 99)).map(sec => ({ sec, rows: who[toon][sec] })) }));
  const stepsHtml = steps.length ? `<div class="st-title">What to do, by character</div><div class="st-wrap">${steps.map((s, ti) => `<div class="calc-block st-toon">
      <h3>${ti + 1}. ${esc(s.toon)}</h3>${s.secs.map(x => `<div class="st-sec">${esc(x.sec)}</div><ol class="steps">${x.rows.map(r => `<li data-tick="${esc(r.key)}">${r.html}</li>`).join('')}</ol>`).join('')}</div>`).join('')}</div>` : '';

  // Everything gold-run.js needs for the game pastes, the run panel and the checklist
  const unknown = Object.keys(plan.unknown).map(id => ({ id: Number(id), name: ix.names[id] || ('Item ' + id), qty: Math.ceil(plan.unknown[id] - 1e-9) }));
  const sells = recipes.map(x => { const e = exitOf(x.t.recipe, d.ahCut); return { key: `s:${x.c.key}:${x.c.qty}`, name: x.t.name, qty: x.c.qty, how: e ? e.how : '', price: x.t.recipe.price }; });
  Object.values(plan.mills).forEach(m => m.out.filter(x => x.sell).forEach(x => sells.push({ key: `sp:${m.herbId}:${x.id}:${x.sell}`, name: x.name, qty: x.sell, how: 'Sell', price: x.value ? x.value / x.sell / (1 - d.ahCut) : null, spare: true })));
  const trades = Object.keys(plan.trades).map(id => ({ key: `t:${id}:${plan.trades[id]}`, name: ix.trade[id].name, qty: plan.trades[id] }));
  // With a saving, "vendor only" is the Goblin plan's vendor list; moved = what that plan buys from a vendor and the normal one doesn't
  const baseQty = {}; base.vendorRows.forEach(x => { baseQty[x.id] = x.qty; });
  const gobVendor = saving > 0 ? gob.vendorRows : null, moved = (gobVendor || []).filter(x => x.qty > (baseQty[x.id] || 0)).map(x => x.name);
  RUN = { count: items.length, cost: plan.cost, profit, goblin, saving, gobVendor, moved, ah: plan.ahRows, vendor: plan.vendorRows, trades, unknown, steps, sells };

  const notes = [];
  if (deCount.length) notes.push(`Disenchanting pays more than selling for ${esc(deCount.join(', '))}, so those are counted at their disenchant value (a best guess from the gold sheet's Disenchant tab).`);
  if (unlisted.length) notes.push(`Not on the Auction House right now, so not counted in "Sells for": ${esc(unlisted.join(', '))}.`);
  if (plan.ahRows.some(x => x.top != null && x.top > x.lowest * 1.05)) notes.push('AH prices are averaged over the cheapest listings for the amount you need, so big buys cost more than the lowest price.');
  if (plan.ahRows.some(x => x.short)) notes.push('Some items run past the cheap listings we track; the rest is priced at the last price seen.');
  if (plan.boosted) { const cs = d.craftStats; notes.push(`Newer recipes (${esc(cs.exps.join(', '))}) assume ${Math.round(cs.resChance * 100)}% resourcefulness saving ${Math.round(cs.resSave * 100)}% and ${Math.round(cs.mcChance * 100)}% multicraft; set your real numbers on the gold sheet's Settings tab.`); }
  if (Object.keys(plan.mills).length) notes.push('Milling uses average yields, so you may get a few more or less pigment than shown.');
  if (plan.missing) notes.push(`${plan.missing} item(s) have no price right now, so the cost is missing them.`);
  if (goblin && saving > 0) notes.push('Goblin prices apply at vendors with a reputation (city and profession suppliers).');
  $('calc-out').innerHTML = sum + ahTable + vendorTable + stepsHtml + (notes.length ? `<p class="calc-note">${notes.join(' ')}</p>` : '');
  tickify();
  runHook();
}

function setupCalc(d) {
  calcIndex = buildIndex(d);
  const sel = $('calc-item');
  const prev = sel.value;
  const known = d.recipes.filter(r => r.known && r.type !== 'Reagent').sort((a, b) => (b.profit ?? -1e9) - (a.profit ?? -1e9));
  const items = d.materials.filter(m => m.craft != null || m.mill != null || m.trade != null).sort((a, b) => a.name.localeCompare(b.name));
  sel.innerHTML = `<optgroup label="Glyphs and marks you know (best profit first)">${known.map(r => `<option value="r:${r.rid}">${esc(r.name)}${r.profit != null ? ' (' + g(r.profit) + ' each)' : ''}</option>`).join('')}</optgroup>
    <optgroup label="Inks and pigments">${items.map(m => `<option value="i:${m.id}">${esc(m.name)}</option>`).join('')}</optgroup>`;
  if (prev && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
  if (!setupCalc.done) {   // your last choice in this browser, or the gold sheet's setting
    let gob = null; try { gob = localStorage.getItem(GOBLIN_KEY); } catch (e) { /* storage blocked */ }
    $('calc-goblin').checked = gob == null ? !!d.goblin : gob === '1'; setupCalc.done = true;
  }
  renderCalc();
}

const shortTier = (tier, prof) => String(tier).replace(new RegExp('\\s*' + prof + '$'), '') || tier;
// Newest expansion first. Blizzard's tier IDs don't follow release order, so rank by name.
const EXP_ORDER = ['Midnight', 'Khaz Algar', 'Dragon Isles', 'Shadowlands', 'Kul Tiran', 'Zandalari', 'Legion', 'Draenor', 'Pandaria', 'Cataclysm', 'Northrend', 'Outland', 'Classic'];
const expRank = name => { const i = EXP_ORDER.findIndex(e => String(name).indexOf(e) === 0); return i < 0 ? EXP_ORDER.length : i; };

function crafterCards(d) {
  if (!d.crafters.length) { $('gcrafters').innerHTML = '<p class="empty">No crafting characters listed yet.</p>'; return; }
  $('gcrafters').innerHTML = d.crafters.map(c => {
    const profs = c.professions.length ? c.professions.map(p => {
      p.tiers.sort((a, b) => expRank(a.name) - expRank(b.name));
      const cur = p.tiers[0] || { name: '', skill: 0, max: 0, recipes: 0 };
      const w = cur.max ? Math.min(100, Math.round(cur.skill / cur.max * 100)) : 0;
      const tiers = p.tiers.map(t => `<div class="tier"><span>${esc(shortTier(t.name, p.name))}</span><span>${t.skill} / ${t.max}</span><span>${t.recipes} recipes</span></div>`).join('');
      return `<div class="prof">
        <div class="prof-head"><span><span class="pn">${esc(p.name)}</span><span class="pk">${p.kind === 'Primary' ? '' : 'Secondary'}</span></span>
          <span class="pt">${esc(shortTier(cur.name, p.name))} ${cur.skill} / ${cur.max}</span></div>
        <div class="meter"><div class="${w >= 100 ? 'full' : ''}" style="width:${w}%"></div></div>
        <div class="prof-sub"><span>${cur.recipes} recipes known</span>${p.tiers.length > 1 ? `<button type="button" class="tier-toggle">All ${p.tiers.length} expansions</button>` : '<span></span>'}</div>
        <div class="tiers">${tiers}</div></div>`;
    }).join('') : `<p class="empty">${esc(c.note || 'No professions')}</p>`;
    const best = (c.name === d.character ? d.recipes.filter(r => r.known && r.type !== 'Reagent').map(r => ({ name: r.name, id: r.id, profit: r.profit, sd: r.soldPerDay }))
      : ((CRAFTS && CRAFTS.crafts) || []).filter(x => String(x.who).split(/,\s*/).includes(c.name)).map(x => ({ name: x.name, id: x.id, profit: bestProfit(x), sd: x.soldPerDay })))
      .filter(x => x.profit != null && x.profit > 0 && (x.sd || 0) >= 1).sort((a, b) => b.profit * Math.min(b.sd, 20) - a.profit * Math.min(a.sd, 20)).slice(0, 3);
    const recipes = c.professions.reduce((n, p) => n + p.tiers.reduce((m, t) => m + (t.recipes || 0), 0), 0);
    const gather = c.professions.filter(p => /Herbalism|Mining|Skinning|Fishing/.test(p.name)).map(p => p.name);
    return `<div class="gcrafter"><div class="gc-hd"><div class="char-name">${esc(c.name)}</div><span class="hint">${int(recipes)} recipes known${gather.length ? ' &middot; gathers: ' + esc(gather.join(', ')) : ''}</span></div>${profs}
      <div class="gc-best"><div class="st-sec">Best to craft right now</div>${best.length ? best.map(x => `<div class="gc-bx">${icoFor(x.id)}<span>${esc(x.name)}</span><b class="pos">${g(x.profit)}</b><em>${num1(x.sd)}/day</em></div>`).join('') : '<p class="empty" style="margin:4px 0">Nothing profitable that sells daily.</p>'}</div></div>`;
  }).join('');
}

/* ------------------------------------------------------------------ other professions
 * Blacksmithing, Engineering, Leatherworking, Tailoring... from Crafts.gs (?page=crafts). Profit is selling on the AH;
 * "Disenchant profit" is crafting it and disenchanting it (a shuffle), using the gold sheet's Disenchant tab. */
let craftProf = 'all', craftCat = 'money', craftSearch = '';
const redrawTable = (t, bodyOnly) => (t === 'hot' ? hotTable(DATA, bodyOnly) : t === 'makers' ? scribeCards(DATA) : craftsTable(bodyOnly));
const CRAFT_SHOW = 200;
/* Click a column header to sort by it, again to flip it, a third time for the usual order (best profit that also sells) */
let craftSort = { k: '', dir: -1 };
const CRAFT_KEYS = { name: x => x.name, cost: x => x.cost, price: x => x.price, sold: x => x.soldPerDay, rate: x => x.saleRate, profit: x => x.profit,
  margin: x => x.margin, day: x => dayGold(bestProfit(x), x.soldPerDay), de: x => x.de, deProfit: x => x.deProfit };
function craftHead(k, label, tip) {
  const on = craftSort.k === k;
  return `<th${k === 'name' ? '' : ' class="num"'} aria-sort="${on ? (craftSort.dir < 0 ? 'descending' : 'ascending') : 'none'}"><button type="button" class="th-sort${on ? ' on' : ''}" data-csort="${k}"${tip ? ` title="${esc(tip)}"` : ''}>${label}<i>${on ? (craftSort.dir < 0 ? '&#9660;' : '&#9650;') : '&#8645;'}</i></button></th>`;
}

function craftsTable(bodyOnly) {
  if (!CRAFTS || !DATA) return;
  const c = CRAFTS;
  if (!bodyOnly) {
    const profs = [...new Set(c.crafts.map(x => x.prof))].sort();
    $('craft-profs').innerHTML = ['all'].concat(profs).map(p => `<button type="button" class="chip ${p === craftProf ? 'on' : ''}" data-cprof="${esc(p)}">${p === 'all' ? 'All professions' : esc(p)}</button>`).join('');
  }
  let list = c.crafts.filter(x => craftProf === 'all' || x.prof === craftProf);
  if (craftCat === 'money') list = list.filter(x => (x.profit != null && x.profit > 0) || (x.deProfit != null && x.deProfit > 0));
  else if (craftCat === 'shuffle') list = list.filter(x => x.deProfit != null && x.deProfit > 0);
  else if (craftCat === 'regular') list = list.filter(x => x.profit != null && x.profit > 0 && (x.soldPerDay || 0) >= 0.5);
  else if (craftCat !== 'all') list = list.filter(x => x.cat === craftCat);
  const before = list.length;
  list = list.filter(x => passes('crafts', x) && (!craftSearch || `${x.name} ${x.who} ${x.prof}`.toLowerCase().includes(craftSearch)));
  // Items nobody has bought lately (no TSM sales) go below ones that sell, whatever their listing price says
  const sells = x => (x.soldPerDay || 0) > 0 || (x.deProfit != null && x.deProfit > 0);
  list.sort((a, b) => (sells(b) - sells(a)) || ((bestProfit(b) ?? -1e12) - (bestProfit(a) ?? -1e12)));
  if (craftSort.k) {   // blanks always go last
    const key = CRAFT_KEYS[craftSort.k], dir = craftSort.dir;
    list.sort((a, b) => { const x = key(a), y = key(b); return (x == null) - (y == null) || (x == null ? 0 : (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir); });
  }
  const shown = list.slice(0, CRAFT_SHOW);
  const de= craftCat === 'shuffle' || craftCat === 'all';
  const rows = shown.map(x => `<tr class="${bestProfit(x) != null && bestProfit(x) >= DATA.threshold ? 'hit' : ''}">
    <td class="ci">${icoFor(x.id)}<div>${itemLink(x.id, x.name)}${x.unpriced ? `<span class="warn-ic" title="${x.unpriced} reagent(s) have no price">&#9888;</span>` : ''}
      <div class="sub">${esc(x.who)} &middot; ${esc(x.prof)} &middot; ${esc(x.cat)} &middot; ${esc(x.exp)}${x.binds === 'Soulbound' ? ' &middot; Soulbound' : ''}</div></div></td>
    <td class="num">${g(x.cost)}</td><td class="num">${x.price == null ? '<span class="dim">not listed</span>' : g(x.price)}${x.priceSrc === 'TSM avg sale' ? `<div class="sub">avg sale</div>` : ''}</td>
    <td class="num">${x.soldPerDay == null || x.soldPerDay === 0 ? '<span class="dim">none</span>' : num1(x.soldPerDay)}</td><td class="num">${x.saleRate == null ? '' : pct1(x.saleRate)}</td>
    <td class="num ${profitCls(x.profit)}"><b>${g(x.profit)}</b></td><td class="num ${profitCls(x.margin)}">${pct(x.margin)}</td>
    <td class="num ${profitCls(CRAFT_KEYS.day(x))}">${g(CRAFT_KEYS.day(x))}</td>
    ${de ? `<td class="num">${g(x.de)}</td><td class="num ${profitCls(x.deProfit)}">${g(x.deProfit)}</td>` : ''}${addCell('c:' + x.rid)}</tr>`).join('');
  const head = '<tr>' + craftHead('name', 'Item') + craftHead('cost', 'Cost') + craftHead('price', 'Sell price', "The cheapest listing, or TSM's average sale price when that is lower")
    + craftHead('sold', 'Sold/day', 'TSM: average sold per day across the US region') + craftHead('rate', 'Sale rate', 'TSM: share of auctions that sell')
    + craftHead('profit', 'Profit each') + craftHead('margin', 'Margin') + craftHead('day', 'Profit/day', "Profit if you make a fifth of the region's daily sales, at most 50 a day (disenchanting counts when it pays more)")
    + (de ? craftHead('de', 'Disenchant', 'Expected materials from disenchanting one, after the AH cut') + craftHead('deProfit', 'DE profit') : '') + '<th>Add</th></tr>';
  if (!document.querySelector('#craft-filters .fbar')) $('craft-filters').innerHTML = filterBar('crafts', CRAFT_FILTERS[craftCat] || CRAFT_FILTERS.all);
  putTable('crafts', head, rows || emptyRow(de ? 11 : 9), bodyOnly);
  $('crafts-count').textContent = filterOn('crafts') || craftSearch ? `${list.length} of ${before} match` : `${before} shown`;
  $('crafts-note').textContent = `${list.length} recipes${list.length > CRAFT_SHOW ? ` (showing the best ${CRAFT_SHOW})` : ''} · ${c.status}`;
}

async function loadCrafts() {
  try {
    const res = await fetch(WEBAPP_URL + '?page=crafts', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const c = JSON.parse(await res.text());
    if (!c.crafts) throw new Error('no data yet');
    CRAFTS = c;
    try { localStorage.setItem('wowSaved_crafts', JSON.stringify(c)); } catch (er) { /* too big or blocked */ }
  } catch (e) {
    console.warn('Crafts data failed to load:', e);
    if (!CRAFTS) { try { CRAFTS = JSON.parse(localStorage.getItem('wowSaved_crafts') || 'null'); } catch (er) { /* none */ } }
    if (!CRAFTS) { $('crafts').innerHTML = '<p class="empty">Other professions could not be loaded: ' + esc(e.message) + '</p>'; return; }
  }
  if (DATA) { calcIndex = buildIndex(DATA); craftsTable(false); renderCalc(); planCard(DATA); crafterCards(DATA); }
  if (MARKET && MARKET.seed) { priceSeed(); renderMarket(); }
  extras();
}

/* ------------------------------------------------------------------ render & load */
function render(d, live, when) {
  DATA = d;
  $('src').className = 'src ' + (live ? 'live' : 'snap');
  $('src').textContent = live ? 'Live' : 'Saved copy';
  $('when').textContent = `Prices from ${d.generated} · page loaded ${when}`;
  if (d.character) $('sub').textContent = `${d.character}'s Inscription glyphs and marks, priced from the Auction House every 2 hours`;
  glance(d); setupCalc(d); hotStrip(d); hotTable(d); scribeCards(d); planCard(d); inksTable(d); pigmentsTable(d); inkPlay(d); crafterCards(d);
  if (CRAFTS) craftsTable(false);
  if (MARKET) { if (MARKET.seed) priceSeed(); renderMarket(); }   // crafter names on shuffles and farming come from the gold data
  extras();
}

$('calc-goblin').addEventListener('input', e => {
  try { localStorage.setItem(GOBLIN_KEY, e.target.checked ? '1' : '0'); } catch (er) { /* storage blocked */ }
  renderCalc();
});
/* ------------------------------------------------------------------ export for Kona's Addon
 * One paste for the in-game craft list (/kona craft -> Import). Lines, fields split by ^ (no | : WoW reads it as a code):
 *   R^itemID^name^profit^soldPerDay^saleRate^price^prof^who^yield^kind   (kind: sell / reagent)
 *   G^itemID^reagentID^qty                                            (reagents per craft, by the crafted item)
 *   M^itemID^name^way^ahPrice                                         (cheapest way to get a material)
 *   V^itemID^name^price^npc^zone^x^y                                  (vendor spots)
 *   Q^itemID^crafts / B^itemID^qty^name                               (this page's Shopping list: queue / buy)
 * Prices in copper. */
function konaExport() {
  const d = DATA; if (!d) return '';
  const cp = v => (v == null ? '' : Math.round(v * 10000));
  const clean = v => String(v == null ? '' : v).replace(/[\^\n|]/g, ' ');
  const lines = ['KONACRAFT^1^' + clean(d.generated) + '^' + clean(d.character)];
  const out = {}, rids = {};
  const sells = x => (x.soldPerDay || 0) > 0;
  const take = (x, prof, who, kind) => {
    if (!x.id || out[x.id]) return;
    out[x.id] = true; rids[x.rid] = x.id;
    lines.push(['R', x.id, clean(x.name), cp(x.profit), x.soldPerDay == null ? '' : +(+x.soldPerDay).toFixed(2), x.saleRate == null ? '' : +(+x.saleRate).toFixed(3), cp(x.price), clean(prof), clean(who), x.yield || 1, kind].join('^'));
  };
  const best = (list) => list.filter(x => x.profit != null && x.profit > 0).sort((a, b) => (sells(b) - sells(a)) || (b.profit - a.profit));
  best(d.recipes.filter(r => r.known && r.type !== 'Reagent')).slice(0, 150).forEach(r => take(r, 'Inscription', d.character, 'sell'));
  d.recipes.filter(r => r.known && r.type === 'Reagent').forEach(r => take(r, 'Inscription', d.character, 'reagent'));
  if (CRAFTS) best(CRAFTS.crafts.filter(x => (x.soldPerDay || 0) >= 0.5)).slice(0, 150).forEach(x => take(x, x.prof, x.who, 'sell'));
  // the Shopping list on this page: crafts go to the addon's queue (Q), plain items to its buy list (B)
  const queue = [], buys = [];
  cart.forEach(c => {
    const t = cartTarget(d, c.key);
    if (!t) return;
    if (t.kind === 'recipe' && t.recipe.id) {
      const inscr = c.key.startsWith('r:');
      take(t.recipe, inscr ? 'Inscription' : t.recipe.prof, inscr ? d.character : t.recipe.who, t.recipe.type === 'Reagent' ? 'reagent' : 'sell');
      queue.push(['Q', t.recipe.id, c.qty].join('^'));
    } else if (t.kind === 'item') buys.push(['B', t.id, c.qty, clean(t.name)].join('^'));
  });
  const reag = d.reagents.concat(CRAFTS ? CRAFTS.reagents : []);
  const used = {};
  buys.forEach(b => { used[b.split('^')[1]] = true; });
  reag.forEach(([rid, id, , q]) => { if (rids[rid] && id) { lines.push(['G', rids[rid], id, q].join('^')); used[id] = true; } });
  const mats = {};
  d.materials.forEach(m => { mats[m.id] = m; });
  if (CRAFTS) CRAFTS.prices.forEach(p => { if (!mats[p.id]) mats[p.id] = { id: p.id, name: p.name, ah: p.ah, way: p.vendor != null && (p.ah == null || p.vendor < p.ah) ? 'Vendor' : 'Buy on AH' }; });
  Object.keys(used).forEach(id => { const m = mats[id]; if (m) lines.push(['M', id, clean(m.name), clean(m.way), cp(m.ah)].join('^')); });
  d.vendor.forEach(v => { if (used[v.id] && v.npc && v.x != null) lines.push(['V', v.id, clean(v.name), cp(v.price), clean(v.npc), clean(v.zone), v.x, v.y].join('^')); });
  return lines.concat(queue, buys).join('\n');
}
// Shows the export in a box, already selected, and also tries the clipboard (some browsers refuse that).
$('kona-export').addEventListener('click', () => {
  const text = konaExport();
  if (!text) { toast('Prices are still loading', true); return; }
  let box = document.getElementById('kona-box');   // not $(): that hands back a stand-in when the box isn't there yet
  if (!box) {
    box = document.createElement('div');
    box.id = 'kona-box';
    box.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:999;display:flex;align-items:center;justify-content:center';
    box.innerHTML = `<div style="background:#0e1712;border:1px solid #284634;border-radius:8px;padding:14px;width:min(640px,92vw)">
      <div style="margin-bottom:8px"><b>For Kona's Addon</b> <span class="dim" id="kona-msg"></span></div>
      <textarea id="kona-text" readonly style="width:100%;height:220px;background:#0a120d;color:#dce8df;border:1px solid #22382c;font:11px monospace"></textarea>
      <p class="calc-note">In game: <b>/kona craft</b>, then <b>Import</b>, then Ctrl+V and <b>Import</b>.</p>
      <div style="text-align:right"><button type="button" class="copy" id="kona-close">Close</button></div></div>`;
    document.body.appendChild(box);
    box.addEventListener('click', e => { if (e.target === box || e.target.id === 'kona-close') box.style.display = 'none'; });
  }
  const ta = $('kona-text');
  ta.value = text;
  box.style.display = 'flex';
  ta.focus(); ta.select();
  const msg = $('kona-msg');
  msg.textContent = 'Selected - press Ctrl+C';
  let copied = false;
  try { copied = document.execCommand('copy'); } catch (e) { /* refused */ }
  if (copied) msg.textContent = 'Copied! (or press Ctrl+C to be sure)';
  else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => { msg.textContent = 'Copied!'; }, () => {});
});
$('calc-add').addEventListener('click', () => { if ($('calc-item').value) addToCart($('calc-item').value, $('calc-qty').value); });
// Add buttons in Hottest sellers and Gold makers
document.addEventListener('click', e => {
  const b = e.target.closest('[data-add]');
  if (!b || !DATA) return;
  const q = b.parentElement.querySelector('.add-qty');
  addToCart(b.dataset.add, q ? q.value : 1);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('add-qty')) e.target.parentElement.querySelector('[data-add]').click();
});
// Filters
document.addEventListener('input', e => {
  const t = e.target.dataset && e.target.dataset.ftable;
  if (!t || !DATA) return;
  const v = e.target.value.trim();
  if (v === '' || isNaN(Number(v))) delete filters[t][e.target.dataset.fk]; else filters[t][e.target.dataset.fk] = Number(v);
  saveFilters();
  redrawTable(t, true);
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-fclear]');
  if (!b || !DATA) return;
  const t = b.dataset.fclear;
  if (t === 'crafts') { Object.keys(filters.crafts).forEach(k => delete filters.crafts[k]); } else filters[t] = {};
  document.querySelectorAll(`[data-ftable="${t}"]`).forEach(x => { x.value = ''; });
  saveFilters();
  redrawTable(t, false);
});
// Cart edits
$('calc-card').addEventListener('change', e => {
  const k = e.target.dataset && e.target.dataset.key;
  if (!k) return;
  const c = cart.find(x => x.key === k); if (c) { c.qty = clampQty(e.target.value); saveCart(); renderCalc(); }
});
$('calc-card').addEventListener('click', e => {
  const rm = e.target.closest('[data-remove]');
  if (rm) {
    cart = cart.filter(x => x.key !== rm.dataset.remove);
    if (!cart.length) { bought = {}; saveBought(); }   // an emptied list starts fresh, same as Clear list
    saveCart(); renderCalc(); return;
  }
  const clr = e.target.closest('[data-cart-clear]');
  if (clr) {   // two clicks so a stray tap doesn't wipe the list
    if (clr.dataset.armed) { cart = []; bought = {}; saveBought(); saveCart(); renderCalc(); toast('Shopping list cleared'); }
    else { clr.dataset.armed = '1'; clr.textContent = 'Click again to clear'; setTimeout(() => { if (clr.isConnected) { delete clr.dataset.armed; clr.textContent = 'Clear list'; } }, 3000); }
  }
});
// Copy buttons anywhere on the page
document.addEventListener('click', e => {
  const b = e.target.closest('[data-copy]');
  if (b) copyText(b.getAttribute('data-copy'), b);
});
/** Copy text and show "Copied" on the button (b may be null). after() runs once it worked, fail() when the browser refused. */
function copyText(text, b, after, fail) {
  const done = () => {
    if (b) {
      if (b.dataset.label == null) b.dataset.label = b.textContent;   // a second click must not save "Copied" as the label
      b.classList.add('done'); b.textContent = 'Copied'; clearTimeout(b.copyT);
      b.copyT = setTimeout(() => { b.classList.remove('done'); b.textContent = b.dataset.label; delete b.dataset.label; }, 1200);
    }
    if (after) after();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done, fail));
  else fallbackCopy(text, done, fail);
}
function fallbackCopy(text, done, fail) {
  const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
  document.body.appendChild(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { /* refused */ }
  t.remove();
  if (ok) done(); else if (fail) fail(); else toast('Copy was blocked: select the text and press Ctrl+C', true);
}
$('gcrafters').addEventListener('click', e => {
  const b = e.target.closest('.tier-toggle');
  if (b) b.closest('.prof').classList.toggle('open');
});


/* ================================================================== Midnight additions
 * Item icons (Wowhead tooltip feed, cached in this browser), Glyphs & marks cards, Hot right now strip,
 * Today's craft plan, and tick-off checkboxes on the shopping list. */
let ICONS = {}; try { ICONS = JSON.parse(localStorage.getItem('wowItemIcons') || '{}'); } catch (e) { ICONS = {}; }
const iconQ = [], iconQd = new Set(); let iconBusy = 0, iconT = 0;
function itemIcon(id) {
  if (!id) return '<span class="gi"></span>';
  const n = ICONS[id];
  if (n == null && !iconQd.has(id)) { iconQd.add(id); iconQ.push(id); iconPump(); }
  return n ? `<img class="gi" src="https://wow.zamimg.com/images/wow/icons/large/${esc(n)}.jpg" alt="" loading="lazy">` : '<span class="gi"></span>';
}
function iconPump() {
  while (iconBusy < 6 && iconQ.length) {
    const id = iconQ.shift(); iconBusy++;
    fetch('https://nether.wowhead.com/tooltip/item/' + id + '?dataEnv=1&locale=0').then(r => r.json()).then(j => { if (j.icon) ICONS[id] = j.icon; })
      .catch(() => {}).finally(() => { iconBusy--; clearTimeout(iconT);
        iconT = setTimeout(() => { try { localStorage.setItem('wowItemIcons', JSON.stringify(ICONS)); } catch (e) { /* full */ }
          paintIcons(); }, 300); iconPump(); });
  }
}
function paintIcons() {   // swap empty icon spots for loaded icons without redrawing everything
  document.querySelectorAll('span.gi[data-iid]').forEach(sp => { const n = ICONS[sp.dataset.iid];
    if (n) sp.outerHTML = `<img class="gi" src="https://wow.zamimg.com/images/wow/icons/large/${esc(n)}.jpg" alt="" loading="lazy">`; });
}
const icoFor = id => itemIcon(id).replace('<span class="gi">', `<span class="gi" data-iid="${id}">`);

/* ---------- Glyphs & marks as cards */
let gcFilter = 'profit', gcType = '', gcSort = 'profit', gcSearch = '', gcShow = 48;
/* Where each unlearned technique comes from (warcraft.wiki.gg, checked 2026-12-23). Anything missing links to Wowhead. */
const LEARN = {
  'Glyph of the Tides': 'Drops from Lady Jaina Proudmoore in Battle of Dazar\'alor (Proudmoore Strongbox). Solo the old raid.',
  "Glyph of Storm's Wake": "Comes from Storm's Wake Supplies (Battle for Azeroth reputation boxes).",
  'Glyph of the Cold Waves': 'Comes from Ankoan Supplies or Unshackled Supplies (Nazjatar reputation boxes).',
  'Glyph of the Heaved Armament': 'Sold by Scridorsa the Chiseler in Zaralek Cavern.',
  'Glyph of the Lunar Chameleon': "Sold by Mythrin'dir in the Emerald Dream.",
  'Mark of the Auric Dreamstag': 'Looted from Dreamseed Caches in the Emerald Dream.',
  "Glyph of the Shath'Yar": "In the Vault of the Black Empire in Ny'alotha, the Waking City (old raid).",
  'Glyph of the Strix': "Sold by Lyrendal in Dornogal for 150 Artisan's Acuity."
};
const learnHtml = r => `<div class="gc-learn"><b>How to get it:</b> ${esc(LEARN[r.name] || 'Not listed yet.')} <a href="https://www.wowhead.com/search?q=${encodeURIComponent('Technique: ' + r.name)}" target="_blank" rel="noopener">Wowhead &rsaquo;</a></div>`;
function scribeCards(d) {
  let list = d.recipes.filter(r => r.type !== 'Reagent');
  // Craft-only items (no item on the Auction House, no sales anywhere) can't be sold, so they don't belong here
  const sellable = r => r.id && (r.price != null || (r.soldPerDay || 0) > 0 || (r.listed || 0) > 0);
  const hidden = list.filter(r => !sellable(r)).length;
  list = list.filter(sellable);
  if (gcFilter === 'learn') list = list.filter(r => !r.known);
  else {
    list = list.filter(r => r.known);
    if (gcFilter === 'profit') list = list.filter(r => r.profit != null && r.profit > 0);
    if (gcFilter === 'sells') list = list.filter(r => r.profit != null && r.profit > 0 && (r.soldPerDay || 0) >= SELLS_WELL);
  }
  if (gcType) list = list.filter(r => r.type === gcType);
  if (gcSearch) list = list.filter(r => r.name.toLowerCase().includes(gcSearch));
  const before = list.length;
  if (!document.querySelector('#gc-fbar .fbar')) $('gc-fbar').innerHTML = filterBar('makers', ['soldPerDay', 'profit', 'margin', 'saleRate', 'price']);
  list = list.filter(r => passes('makers', r));
  $('makers-count').textContent = filterOn('makers') ? `${list.length} of ${before} match` : '';
  $('gc-fsum').textContent = filterOn('makers') ? `Filters (on: ${list.length} of ${before} match)` : 'Filters';
  const perDay = r => dayGold(r.profit, r.soldPerDay);
  const key = { profit: r => r.profit ?? -1e12, day: r => perDay(r) ?? -1e12, sold: r => r.soldPerDay ?? -1, margin: r => r.margin ?? -1e12 }[gcSort];
  list.sort(gcSort === 'name' ? (a, b) => a.name.localeCompare(b.name) : (a, b) => key(b) - key(a));
  const shown = list.slice(0, gcShow);
  // One row per recipe, same look as Today's craft plan: name on the left, numbers in fixed columns, profit stands out
  const card = r => {
    const cls = profitCls(r.profit), slow = r.known && r.profit > 0 && (r.soldPerDay || 0) < 1;
    return `<div class="gr gr-${cls || "none"}${r.known ? '' : ' unl'}">
      ${icoFor(r.id)}
      <span class="pl-n">${itemLink(r.id, r.name)}<small>${esc(r.type || '')}${r.exp ? ' · ' + esc(r.exp) : ''}${r.known ? '' : ' · not learned'}${slow ? ' · <span class="warn">sells slowly</span>' : ''}${r.unpriced ? ` · <span class="warn" title="${r.unpriced} reagent(s) have no AH price and count as free">&#9888; unpriced reagent</span>` : ''}</small></span>
      <span class="pl-s"><small>Sold/day</small>${r.soldPerDay == null ? '—' : num1(r.soldPerDay)}</span>
      <span class="pl-s"><small>Listed</small>${int(r.listed) || '0'}</span>
      <span class="pl-s" title="Profit if you make a fifth of the region's daily sales, at most 50 a day"><small>Profit/day</small>${perDay(r) == null ? '—' : g(perDay(r))}</span>
      <span class="pl-s"><small>Cost</small>${r.cost == null ? '—' : g(r.cost)}</span>
      <span class="pl-s"><small>AH price</small>${r.price == null ? '—' : g(r.price)}</span>
      <span class="pl-s gr-p"><small>Profit each${r.margin == null ? '' : ' · ' + pct(r.margin)}</small><b class="${cls}">${r.profit == null ? '—' : g(r.profit)}</b></span>
      ${r.known ? `<span class="gc-add"><input type="number" class="add-qty" min="1" max="10000" value="${planQty(r)}" aria-label="How many"><button type="button" class="copy add-btn" data-add="r:${r.rid}">Add</button></span>` : '<span></span>'}
      ${r.known ? '' : learnHtml(r)}
    </div>`; };
  if (gcFilter === 'learn') {
    const worth = list.filter(r => r.profit != null && r.profit > 0), rest = list.filter(r => !(r.profit != null && r.profit > 0));
    $('scribe').innerHTML = `<div class="gc-sec">Worth learning <span class="hint">makes gold at today's prices</span></div>${worth.length ? worth.map(card).join('') : '<p class="empty">Nothing unlearned makes gold right now.</p>'}
      <div class="gc-sec">Other unlearned <span class="hint">sells on the Auction House, but no profit right now</span></div>${rest.map(card).join('') || '<p class="empty">None.</p>'}
      ${hidden ? `<p class="hint" style="grid-column:1/-1;margin:6px 2px 0">${hidden} craft-only recipe${hidden === 1 ? '' : 's'} hidden (they can't be sold on the Auction House).</p>` : ''}`;
    $('scribe-more').innerHTML = ''; return;
  }
  $('scribe').innerHTML = shown.length ? shown.map(card).join('') : '<p class="empty">Nothing matches.</p>';
  $('scribe-more').innerHTML = list.length > gcShow ? `<button type="button" class="mc-more" data-gcmore>Show ${Math.min(48, list.length - gcShow)} more of ${list.length - gcShow}</button>` : `<p class="hint" style="margin:8px 2px 0">${list.length} recipe${list.length === 1 ? '' : 's'} &middot; profit is after the ${Math.round(d.ahCut * 100)}% AH cut &middot; sold/day and sale rate are TSM region data</p>`;
}
function hotStrip(d) {
  $('hot-note').textContent = d.hotNote || '';
  if (!d.hot.length) { $('hotstrip').innerHTML = '<p class="empty">No sales estimates yet: they show up after a day of Auction House snapshots.</p>'; return; }
  const byItem = {}; d.recipes.forEach(r => { if (r.id) byItem[r.id] = r; });
  $('hotstrip').innerHTML = d.hot.slice(0, 8).map((h, i) => { const r = byItem[h.id] || {};
    return `<div class="hs-card"><span class="hs-rank">${i + 1}</span>${icoFor(h.id)}<div class="hs-b"><div class="hs-name">${itemLink(h.id, h.name)}</div>
      <div class="hs-meta"><span><b>${int(h.sold)}</b> sold 24h</span><span>avg <b>${g(h.avg)}</b></span>${r.profit != null ? `<span class="${profitCls(r.profit)}">${g(r.profit)} each</span>` : ''}</div></div>
      ${h.known && r.rid ? `<button type="button" class="copy add-btn" data-add="r:${r.rid}" data-qty="${planQty(r)}">+${planQty(r)}</button>` : '<span class="tag">Not learned</span>'}</div>`; }).join('');
}

/* ---------- Today's craft plan: known recipes that make gold and sell, with a sensible amount of each */
const planQty = r => Math.max(1, Math.min(50, Math.ceil((r.soldPerDay || 0) * 0.2)));   // 20% of a day's sales, rounded up
const planOk = r => (r.soldPerDay || 0) * 0.2 >= 1;
let planOff = new Set();
/** Everything known that makes gold, sells at least a few a day and isn't a bait listing (also used by the charts). */
function planPool(d) {
  const ins = d.recipes.filter(r => r.known && r.type !== 'Reagent' && r.profit != null && r.profit > 0 && planOk(r) && !(r.margin > 20 && (r.saleRate || 0) < 0.3))
    .map(r => ({ key: 'r:' + r.rid, r, prof: 'Inscription', qty: planQty(r), each: r.profit }));
  // A listing at 100× the cost of a cheap consumable is a bait price, not a sale: leave those out
  const bait = x => x.margin != null && x.margin > 20 && !/Mount|Pet|Transmog/.test(x.cat || '') && (x.saleRate || 0) < 0.3;
  const oth = (CRAFTS ? CRAFTS.crafts : []).filter(x => !bait(x) && bestProfit(x) != null && bestProfit(x) > 0 && planOk(x))
    .map(x => ({ key: 'c:' + x.rid, r: x, prof: x.prof + ' · ' + x.who, qty: planQty(x), each: bestProfit(x), de: x.deProfit != null && x.deProfit === bestProfit(x) }));
  return ins.concat(oth);
}
function planList(d) {
  const score = p => p.each * p.qty * Math.min(1, (p.r.saleRate || 0.3) * 2);
  return planPool(d).sort((a, b) => score(b) - score(a)).slice(0, 12).map(p => (planNums[p.key] ? Object.assign(p, { qty: planNums[p.key] }) : p));
}
const planNums = {};   // amounts typed into the plan, kept while the page is open
function planTot(list) {
  const on = list.filter(p => !planOff.has(p.key));
  const total = on.reduce((s, p) => s + p.each * p.qty, 0), cost = on.reduce((s, p) => s + (p.r.cost || 0) * p.qty, 0);
  return `<span><small>Buy &amp; craft</small><b>${g(Math.round(cost))}</b></span><span class="op">+</span><span><small>Profit</small><b class="pos">${g(Math.round(total))}</b></span><span class="op">=</span><span><small>Sells for (after AH cut)</small><b>${g(Math.round(cost + total))}</b></span>`;
}
function planCard(d) {
  const list = planList(d);
  if (!list.length) { $('plan').innerHTML = '<p class="empty">Nothing worth crafting at today\'s prices.</p>'; runHook(); return; }
  $('plan').innerHTML = `<div class="pl-list">${list.map(p => `<label class="pl-row${planOff.has(p.key) ? ' off' : ''}">
      <input type="checkbox" data-plan="${esc(p.key)}"${planOff.has(p.key) ? '' : ' checked'}>${icoFor(p.r.id)}
      <span class="pl-n">${itemLink(p.r.id, p.r.name)}<small>${esc(p.prof)}${p.de ? ' · disenchant it' : ''}</small></span>
      <span class="pl-s"><small>Sold/day</small>${p.r.soldPerDay == null ? '—' : num1(p.r.soldPerDay)}</span>
      <span class="pl-s"><small>Each</small><b class="pos">${g(p.each)}</b></span>
      <span class="pl-q">× <input type="number" class="pl-qty" data-planqty="${esc(p.key)}" min="1" max="200" value="${p.qty}"></span>
      <span class="pl-s pl-t"><small>If all sell</small><b class="pos">${g(p.each * p.qty)}</b></span>
      <button type="button" class="copy pl-go" data-startrun="${esc(p.key)}" title="Put just this craft on the shopping list and go to the run panel">Start a run</button></label>`).join('')}</div>
    <div class="pl-foot"><div class="pl-tot">${planTot(list)}</div>
      <button type="button" class="copy" data-planadd>Add ticked to shopping list</button><button type="button" class="copy" data-planreplace>Replace shopping list with this plan</button></div>`;
  runHook();
}
document.addEventListener('input', e => {   // a new amount updates the totals in place, so the box keeps focus
  const k = e.target.dataset && e.target.dataset.planqty; if (!k || !DATA) return;
  if (parseInt(e.target.value, 10) > 0) planNums[k] = clampQty(e.target.value); else delete planNums[k];
  const list = planList(DATA), p = list.find(x => x.key === k), tot = document.querySelector('#plan .pl-tot'), cell = e.target.closest('.pl-row').querySelector('.pl-t b');
  if (p && cell) cell.textContent = g(p.each * p.qty);
  if (tot) tot.innerHTML = planTot(list);
  runHook();
});
function planPicked() {
  return [...document.querySelectorAll('[data-plan]')].filter(x => x.checked).map(x => ({ key: x.dataset.plan, qty: clampQty((document.querySelector(`[data-planqty="${CSS.escape(x.dataset.plan)}"]`) || {}).value) }));
}
document.addEventListener('change', e => {
  if (e.target.dataset && e.target.dataset.plan) { e.target.checked ? planOff.delete(e.target.dataset.plan) : planOff.add(e.target.dataset.plan); if (DATA) planCard(DATA); }
});
document.addEventListener('click', e => {
  if (!DATA) return;
  if (e.target.closest('[data-planadd]') || e.target.closest('[data-planreplace]')) {
    const picks = planPicked(); if (!picks.length) { toast('Tick something first', true); return; }
    if (e.target.closest('[data-planreplace]')) { cart = []; bought = {}; saveBought(); }
    picks.forEach(p => { const c = cart.find(x => x.key === p.key); if (c) c.qty += p.qty; else cart.push({ key: p.key, qty: p.qty }); });
    saveCart(); renderCalc(); toast(`${picks.length} item${picks.length === 1 ? '' : 's'} on the shopping list`);
    document.getElementById('calc-card').scrollIntoView({ behavior: 'smooth' });
  }
  const gf = e.target.closest('[data-gf]'), gt = e.target.closest('[data-gt]');
  if (gf) { gcFilter = gf.dataset.gf; gcShow = 48; document.querySelectorAll('[data-gf]').forEach(x => x.classList.toggle('on', x === gf)); scribeCards(DATA); }
  if (gt) { gcType = gt.dataset.gt; gcShow = 48; document.querySelectorAll('[data-gt]').forEach(x => x.classList.toggle('on', x === gt)); scribeCards(DATA); }
  if (e.target.closest('[data-gcmore]')) { gcShow += 48; scribeCards(DATA); }
  const gj = e.target.closest('[data-gfjump]');
  if (gj) { gcFilter = gj.dataset.gfjump; document.querySelectorAll('[data-gf]').forEach(x => x.classList.toggle('on', x.dataset.gf === gcFilter)); scribeCards(DATA); }
  const hb = e.target.closest('.hs-card [data-add]');
  if (hb && hb.dataset.qty) { e.stopImmediatePropagation(); addToCart(hb.dataset.add, hb.dataset.qty); }
}, true);
document.addEventListener('input', e => {
  if (e.target.id === 'gc-search') { gcSearch = e.target.value.trim().toLowerCase(); gcShow = 48; if (DATA) scribeCards(DATA); }
});
document.addEventListener('change', e => { if (e.target.id === 'gc-sort') { gcSort = e.target.value; if (DATA) scribeCards(DATA); } });

/* ---------- tick-off checkboxes on the shopping list (saved in this browser; reset when the list is cleared or replaced) */
let bought = {}; try { bought = JSON.parse(localStorage.getItem('wowGoldBought') || '{}'); } catch (e) { bought = {}; }
const saveBought = () => { try { localStorage.setItem('wowGoldBought', JSON.stringify(bought)); } catch (e) { /* blocked */ } };
function tickify() {
  const out = document.getElementById('calc-out'); if (!out) return;
  out.querySelectorAll('.calc-block').forEach(block => {
    const rows = [...block.querySelectorAll('tbody tr, ol.steps li')];
    if (!rows.length || block.querySelector('pre')) return;
    const h = block.querySelector('h3'), title = h ? h.firstChild.textContent.trim() : '';
    let done = 0;
    rows.forEach(row => {
      // Ticks go by item and amount (data-tick), so a price change doesn't lose them; older ticks used the row's text
      const old = title + '|' + row.textContent.replace(/Copy|\s+/g, ' ').trim().slice(0, 80), k = row.dataset.tick || old;
      if (k !== old && bought[old]) { bought[k] = 1; delete bought[old]; saveBought(); }
      const on = !!bought[k]; if (on) done++;
      row.classList.toggle('got', on);
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.className = 'got-cb'; cb.checked = on; cb.dataset.got = k;
      const cell = row.tagName === 'LI' ? row : row.cells[0];
      cell.insertBefore(cb, cell.firstChild);
    });
    if (h) { const c = document.createElement('span'); c.className = 'got-count'; c.textContent = `${done} of ${rows.length} done`; h.insertBefore(c, h.children[0] || null); }
  });
}
document.addEventListener('change', e => {
  const k = e.target.dataset && e.target.dataset.got; if (!k) return;
  if (e.target.checked) bought[k] = 1; else delete bought[k];
  saveBought(); renderCalc();
});

/* ================================================================== Shuffles & farming (?page=market, Market section of Gold.gs) */
let MARKET = null; try { MARKET = (JSON.parse(localStorage.getItem('wowSaved_market') || 'null') || {}).d || null; } catch (e) { MARKET = null; }
let shufGroup = 'all', shufAll = new Set();
/* Crafts per hour: starting guesses (cast + loot time); change them on the page, saved in this browser */
const CPH_DEFAULT = { Prospecting: 400, Crushing: 600, Prisms: 150, Transmutations: 150, 'Recycling (Engineering)': 400, 'Shatter (Enchanting)': 600 };
let CPH = {}; try { CPH = JSON.parse(localStorage.getItem('wowShufCph') || '{}'); } catch (e) { CPH = {}; }
const cph = grp => CPH[grp] != null ? CPH[grp] : (CPH_DEFAULT[grp] || 300);
/* Midnight transmutes (Bouquet of Herbs, Box of Rocks, School of Gems, motes) share one 18-hour cooldown with 2 charges:
 * about 1.33 crafts a day across ALL of them per alchemist, so they're counted per day, not per hour. */
const COOLDOWN = { Transmutations: 24 / 18 };
const perRun = grp => COOLDOWN[grp] || cph(grp);   // crafts you can actually do in one sitting
const mPrice = m => (m ? (m.p != null ? m.p : m.mv) : null);
function shuffleCalc(s, cut) {
  let cost = 0, value = 0, missIn = [], missOut = [];
  s.ins.forEach(i => { const p = mPrice(i.m); if (p == null) missIn.push(i.n); else cost += p * i.q; });
  s.outs.forEach(o => { const p = mPrice(o.m); if (p == null) missOut.push(o.n); else value += p * o.q * (1 - cut); });
  const profit = value - cost;
  const verdict = missOut.length === s.outs.length ? 'none' : !cost ? 'none' : profit > cost * 0.03 ? 'go' : profit > -cost * 0.03 ? 'even' : 'skip';
  // Sold/day is for the output that brings in the most gold
  const main = s.outs.filter(o => mPrice(o.m) != null).sort((a, b) => mPrice(b.m) * b.q - mPrice(a.m) * a.q)[0];
  return { cost, value, profit, verdict, missIn, missOut, margin: cost ? profit / cost : null, sd: main && main.m.sd != null ? main.m.sd : null, sdName: main ? main.n : '' };
}
let shufSearch = '', shufSort = 'hour';
const SHUF_KEYS = { hour: x => x.profit * perRun(x.s.group), profit: x => x.profit, margin: x => x.margin, sold: x => x.sd };
const rk = r => (r ? `<span class="rk rk${r}">R${r}</span>` : '');
function renderShuffles() {
  const M = MARKET; if (!M) return;
  const cut = M.ahCut || 0.05, groups = [...new Set(M.shuffles.map(s => s.group))];
  $('shuf-groups').innerHTML = ['all'].concat(groups).map(gp => `<button type="button" class="chip${gp === shufGroup ? ' on' : ''}" data-sgroup="${esc(gp)}">${gp === 'all' ? 'Summary' : esc(gp)}</button>`).join('');
  $('shuf-note').innerHTML = `${M.seed ? 'Built-in recipe list (the market feed is unavailable), priced from the gold data where it can be' : 'Prices ' + esc(M.generated || '')} &middot; outputs sold after the ${Math.round(cut * 100)}% AH cut &middot; average yields from the Gold Goblin Club sheet (edit them on the gold sheet's Shuffles tab)`;
  const all = M.shuffles.map(s => Object.assign({ s }, shuffleCalc(s, cut)))
    .filter(x => !shufSearch || [x.s.name, x.s.group].concat(x.s.ins.map(i => i.n), x.s.outs.map(o => o.n)).join(' ').toLowerCase().includes(shufSearch));
  const VERD = { go: ['Worth it', 'go'], even: ['Break even', 'even'], skip: ['Skip', 'skip'], none: ['Needs prices', 'none'] };
  const row = x => { const s = x.s, v = VERD[x.verdict];
    return `<div class="sf ${v[1]}"><div class="sf-h"><b>${esc(s.name)}</b><span class="sf-v ${v[1]}">${v[0]}</span></div>
      <div class="sf-io"><div><small>Buy</small>${s.ins.map(i => `<span class="sf-it">${icoFor(i.id)}<span>${num1(i.q)} × ${esc(i.n)} ${rk(i.rank)}</span><em>${mPrice(i.m) == null ? 'no price' : g(mPrice(i.m))}</em></span>`).join('')}</div>
        <div class="sf-arrow">&rarr;</div>
        <div><small>Get (average)</small>${s.outs.map(o => `<span class="sf-it">${icoFor(o.id)}<span>${num1(o.q)} × ${esc(o.n)} ${rk(o.rank)}</span><em>${mPrice(o.m) == null ? 'no price' : g(mPrice(o.m))}</em></span>`).join('')}</div></div>
      <div class="sf-sum"><span>Cost <b>${g(x.cost)}</b></span><span>Sells for <b>${g(x.value)}</b></span><span>Profit per craft <b class="${profitCls(x.profit)}">${g(x.profit)}</b></span><span>Margin <b class="${profitCls(x.margin)}">${x.margin == null ? '—' : pct(x.margin)}</b></span><span title="${esc(x.sdName ? x.sdName + ': sold per day across the region (TSM)' : '')}">Sold/day <b>${x.sd == null ? '—' : num1(x.sd)}</b></span>${COOLDOWN[s.group] ? `<span title="Shared 18-hour cooldown, 2 charges: one transmute of any kind about every 18 hours">Per day <small>(cooldown)</small><b class="${profitCls(x.profit)}">${g(Math.round(x.profit * COOLDOWN[s.group]))}</b></span>`
        : `<span>Per hour <small>(${int(cph(s.group))} crafts)</small><b class="${profitCls(x.profit)}">${g(Math.round(x.profit * cph(s.group)))}</b></span>`}</div>
      ${x.missIn.length ? `<div class="sf-note">No AH price for ${esc(x.missIn.join(', '))}, counted as free.</div>` : ''}${s.note ? `<div class="sf-note">${esc(s.note)}</div>` : ''}</div>`; };
  const sk = SHUF_KEYS[shufSort], ord = (a, b) => (b.verdict !== 'none') - (a.verdict !== 'none') || (sk(b) ?? -1e12) - (sk(a) ?? -1e12);
  if (shufGroup === 'all') {   // Summary: only what makes gold, by profession and who can do it
    const PROF = { Prospecting: 'Jewelcrafting', Crushing: 'Jewelcrafting', Prisms: 'Jewelcrafting', Transmutations: 'Alchemy', 'Recycling (Engineering)': 'Engineering', 'Shatter (Enchanting)': 'Enchanting' };
    const toonsWith = p => ((DATA && DATA.crafters) || []).filter(c => c.professions.some(x => x.name === p)).map(c => c.name);
    const go = all.filter(x => x.verdict === 'go' || shufSearch).sort(ord);   // a search shows every match, worth it or not
    const profs = [...new Set(go.map(x => PROF[x.s.group] || x.s.group))];
    $('shuffles').innerHTML = profs.length ? profs.map(p => `<div class="sf-group"><div class="sf-gh"><h3>${esc(p)}</h3><span class="hint">${toonsWith(p).length ? esc(toonsWith(p).join(', ')) : 'no crafter listed'}</span></div>
      <div class="sf-grid">${go.filter(x => (PROF[x.s.group] || x.s.group) === p).map(row).join('')}</div></div>`).join('')
      : `<p class="empty">${shufSearch ? 'No shuffle matches that search.' : all.every(x => x.verdict === 'none') ? 'No prices for these yet. Pick a group above to see the recipes.' : 'Nothing makes gold right now. Check again after the next price update.'}</p>`;
    return;
  }
  let html = '';
  (shufGroup === 'all' ? groups : [shufGroup]).forEach(gp => {
    const list = all.filter(x => x.s.group === gp).sort(ord);
    const shown = shufGroup === 'all' && !shufAll.has(gp) ? list.slice(0, 2) : list;
    const best = list[0];
    html += `<div class="sf-group"><div class="sf-gh"><h3>${esc(gp)}</h3><span class="hint">${list.filter(x => x.verdict === 'go').length} of ${list.length} worth it right now${best && best.verdict !== 'none' ? ` &middot; best: ${esc(best.s.name)} <b class="${profitCls(best.profit)}">${g(best.profit)}</b> per craft` : ''}</span>
      ${COOLDOWN[gp] ? '<span class="cph">Shared 18-hour cooldown (2 charges): pick the best one each day</span>' : `<label class="cph">Crafts per hour <input type="number" min="1" max="5000" data-cph="${esc(gp)}" value="${cph(gp)}"></label>`}
      ${shufGroup === 'all' && list.length > 2 ? `<button type="button" class="copy" data-sall="${esc(gp)}">${shufAll.has(gp) ? 'Show top 2' : 'Show all ' + list.length}</button>` : ''}</div>
      <div class="sf-grid">${shown.map(row).join('')}</div></div>`;
  });
  $('shuffles').innerHTML = html;
}
let farmSearch = '', farmSort = 'gph';
const FARM_KEYS = { gph: r => r.gph, price: r => r.price, trend: r => r.trend, sold: r => r.sd };
/** Every farmed item with today's price, gold per hour after the cut and its trend (also used by the charts). */
function farmRows() {
  const cut = MARKET.ahCut || 0.05;
  return MARKET.farming.map(f => { const p = mPrice(f.m), trend = f.m && f.m.mv && f.m.h ? f.m.mv / f.m.h - 1 : null;
    return Object.assign({}, f, { price: p, gph: p == null ? null : p * f.perHour * (1 - cut), trend, sd: f.m ? f.m.sd : null }); });
}
function renderFarming() {
  const M = MARKET; if (!M) return;
  const rows = farmRows(), hit = r => !farmSearch || (r.n + ' ' + r.cat).toLowerCase().includes(farmSearch);
  const cats = [...new Set(rows.filter(hit).map(f => f.cat))];
  if (!cats.length) { $('farming').innerHTML = '<p class="empty">Nothing matches that search.</p>'; return; }
  const fk = FARM_KEYS[farmSort], spark = r => (window.goldSpark ? window.goldSpark(r.id) : '');
  const tot = c => rows.filter(r => r.cat === c).reduce((s, r) => s + (r.gph || 0), 0);
  const FPROF = { Herbalism: 'Herbalism', Mining: 'Mining', Skinning: 'Skinning', Fishing: 'Fishing' };
  const toonsWith = p => ((DATA && DATA.crafters) || []).filter(x => x.professions.some(y => y.name === p)).map(x => x.name);
  $('farming').innerHTML = cats.sort((a, b) => tot(b) - tot(a)).map((c, i) => {
    const tw = FPROF[c] ? toonsWith(FPROF[c]) : [];
    const list = rows.filter(r => r.cat === c && hit(r)).sort((a, b) => (fk(b) ?? -1e12) - (fk(a) ?? -1e12));
    return `<div class="fm${i === 0 ? ' top' : ''}"><div class="fm-h"><div><h3>${esc(c)}</h3><div class="fm-toons">${FPROF[c] ? (tw.length ? tw.map(n => `<span>${esc(n)}</span>`).join('') : '<em>No character with ' + esc(FPROF[c]) + ' yet</em>') : '<em>Any character</em>'}</div></div><div class="fm-gph"><small>about</small><b>${g(Math.round(tot(c)))}</b><small>per hour</small></div></div>
      <div class="fm-rows"><div class="fm-r fm-head"><span>Item</span><span>Price</span><span title="TSM market value vs its 30-day average">Trend</span><span title="Sold per day across the region (TSM)">Sold/day</span><span title="Your estimate: edit on the gold sheet's Farming tab">Per hour</span><span>Gold/hr</span></div>
      ${list.map(r => `<div class="fm-r"><span class="fm-n">${icoFor(r.id)}${esc(r.n)}</span><span>${r.price == null ? '—' : g(r.price)}</span>
        <span class="tr ${r.trend == null ? '' : r.trend > 0.03 ? 'up' : r.trend < -0.03 ? 'down' : 'flat'}">${r.trend == null ? '—' : (r.trend > 0.03 ? '&#9650; ' : r.trend < -0.03 ? '&#9660; ' : '&#9654; ') + Math.abs(Math.round(r.trend * 100)) + '%'}${spark(r)}</span>
        <span>${r.sd == null ? '—' : int(Math.round(r.sd))}</span><span>${int(r.perHour)}</span><span><b>${r.gph == null ? '—' : g(Math.round(r.gph))}</b></span></div>`).join('')}</div></div>`;
  }).join('');
}
async function loadMarket() {
  try {
    const res = await fetch(WEBAPP_URL + '?page=market', { cache: 'no-store' });
    const d = JSON.parse(await res.text());
    if (!d.shuffles) throw new Error('no market data yet');
    MARKET = d; try { localStorage.setItem('wowSaved_market', JSON.stringify({ d })); } catch (e) { /* full */ }
  } catch (e) {
    console.warn('Market data failed to load:', e);
    // Nothing saved from an earlier visit either: use the recipe list that ships with the page
    if (!MARKET) { try { MARKET = marketFromSeed(await fetch('market-seed.json').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })); priceSeed(); } catch (er) { console.warn('Market seed failed to load:', er); } }
    if (!MARKET) { $('shuffles').innerHTML = $('farming').innerHTML = $('boe').innerHTML = $('goldfarms').innerHTML = '<p class="empty">The market data could not be loaded: ' + esc(e.message) + '</p>'; extras(); return; }
  }
  renderMarket(); extras();
}
function renderMarket() { renderShuffles(); renderFarming(); renderBoe(); renderGoldFarms(); }
/** market-seed.json has the same rows as the gold sheet's tabs; turn them into what ?page=market returns (without prices). */
function marketFromSeed(seed) {
  const out = { seed: true, generated: '', ahCut: 0.05, shuffles: [], farming: [], goldfarms: [], boe: [] }, by = {};
  (seed.shuffles || []).slice(1).forEach(([group, name, dir, n, rank, id, q, note]) => {
    if (!name || !n) return;
    const s = by[name] || (by[name] = { group, name, note: '', ins: [], outs: [] });
    if (!out.shuffles.includes(s)) out.shuffles.push(s);
    if (note) s.note += (s.note ? ' ' : '') + note;
    (String(dir).toLowerCase() === 'out' ? s.outs : s.ins).push({ n, rank: Number(rank) || 0, id: Number(id) || null, q: Number(q) || 0, m: null });
  });
  out.farming = (seed.farming || []).slice(1).filter(r => r[1]).map(([cat, n, rank, id, perHour, note]) => ({ cat, n, rank: Number(rank) || 0, id: Number(id) || null, perHour: Number(perHour) || 0, note: note || '', m: null }));
  out.goldfarms = (seed.goldfarms || []).slice(1).filter(r => r[0]).map(([place, type, gold, vendor, minutes, note]) => ({ place, type, gold: Number(gold) || 0, vendor: Number(vendor) || 0, minutes: Number(minutes) || 0, note: note || '' }));
  return out;
}
/** Fill the built-in list with any Auction House prices the gold and crafts feeds happen to have. */
function priceSeed() {
  const ah = {};
  ((CRAFTS && CRAFTS.prices) || []).concat((DATA && DATA.materials) || []).forEach(p => { if (p.ah != null) ah[p.id] = p.ah; });
  const fill = it => { it.m = ah[it.id] == null ? null : { p: ah[it.id], mv: null, h: null, sd: null }; };
  MARKET.shuffles.forEach(s => { s.ins.forEach(fill); s.outs.forEach(fill); });
  MARKET.farming.forEach(fill);
}
document.addEventListener('click', e => {
  const sg = e.target.closest('[data-sgroup]'), sa = e.target.closest('[data-sall]');
  if (sg) { shufGroup = sg.dataset.sgroup; renderShuffles(); }
  if (sa) { const k = sa.dataset.sall; shufAll.has(k) ? shufAll.delete(k) : shufAll.add(k); renderShuffles(); }
});
if (MARKET) setTimeout(renderMarket, 0);
loadMarket();
document.addEventListener('input', e => {
  const v = String(e.target.value || '').trim().toLowerCase();
  if (e.target.id === 'shuf-search') { shufSearch = v; renderShuffles(); }
  if (e.target.id === 'farm-search') { farmSearch = v; renderFarming(); }
  if (e.target.id === 'craft-search') { craftSearch = v; if (DATA) craftsTable(true); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'shuf-sort') { shufSort = e.target.value; renderShuffles(); }
  if (e.target.id === 'farm-sort') { farmSort = e.target.value; renderFarming(); }
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-csort]'); if (!b || !DATA) return;
  const k = b.dataset.csort, first = k === 'name' || k === 'cost' ? 1 : -1;
  craftSort = craftSort.k !== k ? { k, dir: first } : craftSort.dir === first ? { k, dir: -first } : { k: '', dir: -1 };
  craftsTable(false);
  const again = document.querySelector(`[data-csort="${k}"]`); if (again) again.focus();
});

document.addEventListener('click', e => {
  const r = e.target.closest('[data-freset]'); if (!r || !DATA) return;
  const t = r.dataset.freset; filters[t] = Object.assign({}, CRAFT_DEFAULTS); saveFilters();
  document.querySelectorAll(`[data-ftable="${t}"]`).forEach(x => { x.value = filters[t][x.dataset.fk] ?? ''; });
  redrawTable(t, false);
});
/* ---------- Inks worth making: mill herbs (or buy pigment), craft the ink, sell it */
function inkPlay(d) {
  const ix = calcIndex || buildIndex(d);
  const list = d.recipes.filter(r => r.type === 'Reagent' && r.known && /Ink$/.test(r.name) && r.profit != null && r.profit > 0 && (r.soldPerDay || 0) > 0)
    .sort((a, b) => b.profit * Math.min(b.soldPerDay, 50) - a.profit * Math.min(a.soldPerDay, 50)).slice(0, 5);
  if (!list.length) { $('inkplay').innerHTML = '<p class="empty">No ink sells for more than it costs to make right now.</p>'; return; }
  $('inkplay').innerHTML = `<div class="ink-grid">${list.map((r, i) => {
    const pig = (ix.reag[r.rid] || []).map(x => ({ x, m: bestMill(d, x.id) }));
    const path = pig.map(({ x, m }) => m ? `Mill <b>${esc(m.herb)}</b> for ${int(x.q)} ${esc(x.name)}` : `${int(x.q)} ${esc(x.name)}`).join(' + ');
    return `<div class="ink"><div class="ink-h"><span class="hs-rank">${i + 1}</span>${icoFor(r.id)}<div><b>${itemLink(r.id, r.name)}</b><div class="dim" style="font-size:12px">${path}${r.yield > 1 ? ` &middot; makes ${int(r.yield)}` : ''}</div></div></div>
      <div class="sf-sum"><span>Cost<b>${g(r.cost)}</b></span><span>Sells for<b>${g(r.price)}</b></span><span>Profit each<b class="pos">${g(r.profit)}</b></span><span>Sold/day<b>${num1(r.soldPerDay)}</b></span></div>
      <div class="gc-add"><input type="number" class="add-qty" min="1" max="10000" value="${planQty(r)}" aria-label="How many"><button type="button" class="copy add-btn" data-add="r:${r.rid}">Add to list</button></div></div>`; }).join('')}</div>`;
}

document.addEventListener('change', e => {
  const k = e.target.dataset && e.target.dataset.cph; if (!k) return;
  CPH[k] = Math.max(1, Number(e.target.value) || 1); try { localStorage.setItem('wowShufCph', JSON.stringify(CPH)); } catch (er) { /* blocked */ }
  renderShuffles();
});

/* ================================================================== BOE farming: legacy dungeons & raids ranked by gold per hour */
let boeKind = 'all', boeExp = '', boeShow = 24, boeOpen = new Set();
let BOE_MIN = {}; try { BOE_MIN = JSON.parse(localStorage.getItem('wowBoeMins') || '{}'); } catch (e) { BOE_MIN = {}; }
const boeMin = (place, type) => BOE_MIN[place] != null ? BOE_MIN[place] : ((MARKET && (MARKET.goldfarms || []).find(f => f.place === place) || {}).minutes || (type === 'Raid' ? 20 : 8));
function boePlaces() {
  const M = MARKET, cut = (M && M.ahCut) || 0.05, by = {};
  ((M && M.boe) || []).forEach(([place, type, exp, boss, id, name, kind, chance, avg, sd, sr, ah]) => {
    if (!(sd >= 0.02)) return;   // fewer than one sale in 50 days across the region: too slow to count on
    const p = by[place] || (by[place] = { place, type, exp, items: [], ev: 0 });
    p.items.push({ boss, id, name, kind, chance, avg, sd, sr, ah });
  });
  return Object.values(by).map(p => {
    const items = p.items.filter(i => boeKind === 'all' || i.kind === boeKind);
    // Expected sale value per clear; a slow seller counts for less (scaled by sale rate, at least 10%)
    const ev = items.reduce((s, i) => s + i.chance * i.avg * (1 - cut) * Math.max(0.1, Math.min(1, (i.sr || 0) * 3)), 0);
    const f = ((M && M.goldfarms) || []).find(x => x.place === p.place);
    const raw = f ? f.gold + f.vendor : 0, min = boeMin(p.place, p.type);
    return Object.assign(p, { shown: items, ev, raw, min, gph: (ev + raw) * 60 / min });
  }).filter(p => p.shown.length && (!boeExp || p.exp === boeExp)).sort((a, b) => b.gph - a.gph);
}
function renderBoe() {
  const M = MARKET; if (!M) return;
  if (!(M.boe || []).length) { $('boe').innerHTML = '<p class="empty">No dungeon loot scanned yet. The script\'s boeScan reads the Adventure Guide once (it takes a few runs), then the next price update fills this in.</p>'; return; }
  const exps = [...new Set(M.boe.map(r => r[2]))];
  if (!$('boe-exp').options.length) $('boe-exp').innerHTML = '<option value="">Every expansion</option>' + exps.map(x => `<option>${esc(x)}</option>`).join('');
  const list = boePlaces(), shown = list.slice(0, boeShow);
  $('boe').innerHTML = shown.map((p, n) => {
    const top = p.shown.slice().sort((a, b) => b.chance * b.avg - a.chance * a.avg), open = boeOpen.has(p.place);
    return `<div class="bf${n < 3 ? ' top' : ''}"><div class="bf-h"><span class="hs-rank">${n + 1}</span><div><h3>${esc(p.place)}</h3><div class="dim" style="font-size:12px">${esc(p.type)} &middot; ${esc(p.exp)} &middot; ${p.shown.length} sellable drop${p.shown.length === 1 ? '' : 's'}</div></div>
        <div class="bf-g"><small>about</small><b>${g(Math.round(p.gph))}</b><small>per hour</small></div></div>
      <div class="bf-sum"><span>Expected loot / clear<b>${g(Math.round(p.ev))}</b></span><span>Raw gold + vendor<b>${p.raw ? g(p.raw) : '<span class="dim">not set</span>'}</b></span>
        <span>Minutes / clear<input type="number" min="1" max="240" data-boemin="${esc(p.place)}" value="${p.min}"></span></div>
      <div class="bf-items">${top.slice(0, open ? 40 : 5).map(i => `<div class="bf-i">${icoFor(i.id)}<span class="n"><a href="https://www.wowhead.com/item=${i.id}" target="_blank" rel="noopener">${esc(i.name)}</a><small>${esc(i.kind)} &middot; ${esc(i.boss)}</small></span>
        <span title="Estimated chance per kill">${(i.chance * 100).toFixed(i.chance < 0.1 ? 1 : 0)}%</span><span title="Average sale price (TSM, region)"><b>${g(Math.round(i.avg))}</b></span><span class="dim" title="Sold per day, whole region">${num1(i.sd)}/day</span></div>`).join('')}</div>
      ${top.length > 5 ? `<button type="button" class="mc-more" data-boeopen="${esc(p.place)}">${open ? 'Show top 5' : 'All ' + top.length + ' drops'}</button>` : ''}</div>`; }).join('')
    + (list.length > boeShow ? `<button type="button" class="mc-more" data-boemore style="grid-column:1/-1">Show more places (${list.length - boeShow} left)</button>` : '');
}
function goldFarmRows() {
  const boe = {}; boePlacesAll().forEach(p => { boe[p.place] = p.ev; });
  return (MARKET.goldfarms || []).map(f => { const min = BOE_MIN[f.place] != null ? BOE_MIN[f.place] : f.minutes || 10, ev = boe[f.place] || 0;
    return Object.assign({}, f, { min, ev, gph: (f.gold + f.vendor + ev) * 60 / min }); }).sort((a, b) => b.gph - a.gph);
}
function renderGoldFarms() {
  const M = MARKET; if (!M) return;
  const rows = goldFarmRows();
  $('goldfarms').innerHTML = rows.length ? `<div class="gfr gfr-h"><span>Place</span><span>Raw gold</span><span>Vendor items</span><span title="Expected BoE / pet / mount sales per clear, from BOE Farming">Sellable loot</span><span>Minutes</span><span>Gold / hour</span></div>` + rows.map(r => `<div class="gfr">
      <span><b>${esc(r.place)}</b><small>${esc(r.type)}${r.note ? ' &middot; ' + esc(r.note) : ''}</small></span><span>${g(r.gold)}</span><span>${g(r.vendor)}</span><span>${r.ev ? g(Math.round(r.ev)) : '<span class="dim">—</span>'}</span>
      <span><input type="number" min="1" max="240" data-boemin="${esc(r.place)}" value="${r.min}"></span><span><b class="gold">${g(Math.round(r.gph))}</b></span></div>`).join('')
    : '<p class="empty">No gold farms on the gold sheet yet.</p>';
}
function boePlacesAll() { const k = boeKind, x = boeExp; boeKind = 'all'; boeExp = ''; const l = boePlaces(); boeKind = k; boeExp = x; return l; }
document.addEventListener('click', e => {
  const k = e.target.closest('[data-boekind]'), o = e.target.closest('[data-boeopen]');
  if (k) { boeKind = k.dataset.boekind; boeShow = 24; document.querySelectorAll('[data-boekind]').forEach(x => x.classList.toggle('on', x === k)); renderBoe(); }
  if (o) { const p = o.dataset.boeopen; boeOpen.has(p) ? boeOpen.delete(p) : boeOpen.add(p); renderBoe(); }
  if (e.target.closest('[data-boemore]')) { boeShow += 24; renderBoe(); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'boe-exp') { boeExp = e.target.value; renderBoe(); }
  const m = e.target.dataset && e.target.dataset.boemin; if (!m) return;
  BOE_MIN[m] = Math.max(1, Number(e.target.value) || 1); try { localStorage.setItem('wowBoeMins', JSON.stringify(BOE_MIN)); } catch (er) { /* blocked */ }
  renderBoe(); renderGoldFarms();
});

/* ================================================================== Weekly lockouts matrix (?page=farmlock)
 * Rows: level 90s. Columns: Firelands (gold) + old raids with a mount drop the account hasn't learned.
 * mode: regex the kill's difficulty name must match (Blizzard names like "25 Player (Heroic)", "Mythic"); blank = any. */
const RAID_MOUNTS = [
  { raid: 'Onyxia\'s Lair', exp: 'Wrath', boss: 'Onyxia', mount: 'Onyxian Drake' },
  { raid: 'Karazhan', exp: 'Burning Crusade', boss: 'Attumen the Huntsman', mount: 'Fiery Warhorse' },
  { raid: 'Tempest Keep', exp: 'Burning Crusade', boss: 'Kael\'thas Sunstrider', mount: 'Ashes of Al\'ar' },
  { raid: 'The Eye of Eternity', exp: 'Wrath', boss: 'Malygos', mount: 'Azure Drake' },
  { raid: 'The Eye of Eternity', exp: 'Wrath', boss: 'Malygos', mount: 'Blue Drake' },
  { raid: 'The Obsidian Sanctum', exp: 'Wrath', boss: 'Sartharion', mount: 'Black Drake', mode: '10', note: '10-player, leave all 3 drakes up' },
  { raid: 'The Obsidian Sanctum', exp: 'Wrath', boss: 'Sartharion', mount: 'Twilight Drake', mode: '25', note: '25-player, leave all 3 drakes up' },
  { raid: 'Ulduar', exp: 'Wrath', boss: 'Yogg-Saron', mount: 'Mimiron\'s Head', mode: '25', note: '25-player, no Keepers helping' },
  { raid: 'Icecrown Citadel', exp: 'Wrath', boss: 'The Lich King', mount: 'Invincible', mode: '25.*Heroic', note: '25-player Heroic only' },
  { raid: 'Throne of the Four Winds', exp: 'Cataclysm', boss: 'Al\'Akir', mount: 'Drake of the South Wind' },
  { raid: 'Firelands', exp: 'Cataclysm', boss: 'Alysrazor', mount: 'Flametalon of Alysrazor' },
  { raid: 'Firelands', exp: 'Cataclysm', boss: 'Ragnaros', mount: 'Pureblood Fire Hawk' },
  { raid: 'Dragon Soul', exp: 'Cataclysm', boss: 'Ultraxion', mount: 'Experiment 12-B' },
  { raid: 'Dragon Soul', exp: 'Cataclysm', boss: 'Madness of Deathwing', mount: 'Blazing Drake' },
  { raid: 'Dragon Soul', exp: 'Cataclysm', boss: 'Madness of Deathwing', mount: 'Life-Binder\'s Handmaiden', mode: 'Heroic', note: 'Heroic only' },
  { raid: 'Mogu\'shan Vaults', exp: 'Mists', boss: 'Elegon', mount: 'Astral Cloud Serpent' },
  { raid: 'Throne of Thunder', exp: 'Mists', boss: 'Horridon', mount: 'Spawn of Horridon' },
  { raid: 'Throne of Thunder', exp: 'Mists', boss: 'Ji-Kun', mount: 'Clutch of Ji-Kun' },
  { raid: 'Siege of Orgrimmar', exp: 'Mists', boss: 'Garrosh Hellscream', mount: 'Kor\'kron Juggernaut', mode: 'Mythic', note: 'Mythic only' },
  { raid: 'Blackrock Foundry', exp: 'Warlords', boss: 'Blackhand', mount: 'Ironhoof Destroyer', mode: 'Mythic', note: 'Mythic only' },
  { raid: 'Hellfire Citadel', exp: 'Warlords', boss: 'Archimonde', mount: 'Felsteel Annihilator', mode: 'Mythic', note: 'Mythic only' },
  { raid: 'The Nighthold', exp: 'Legion', boss: 'Gul\'dan', mount: 'Hellfire Infernal', mode: 'Mythic', note: 'Mythic only' },
  { raid: 'Tomb of Sargeras', exp: 'Legion', boss: 'Mistress Sassz\'ine', mount: 'Abyss Worm' },
  { raid: 'Antorus, the Burning Throne', exp: 'Legion', boss: 'Argus the Unmaker', mount: 'Shackled Ur\'zul', mode: 'Mythic', note: 'Mythic only' },
  { raid: 'Battle of Dazar\'alor', exp: 'BfA', boss: 'Lady Jaina Proudmoore', mount: 'Glacial Tidestorm', mode: 'Mythic', note: 'Mythic only' },
  { raid: 'Battle of Dazar\'alor', exp: 'BfA', boss: 'High Tinker Mekkatorque', mount: 'G.M.O.D.', note: 'check Wowhead for difficulty' },
  { raid: 'Ny\'alotha, the Waking City', exp: 'BfA', boss: 'N\'Zoth the Corruptor', mount: 'Ny\'alotha Allseer', mode: 'Mythic', note: 'Mythic only' },
  { raid: 'Castle Nathria', exp: 'Shadowlands', boss: 'Sire Denathrius', mount: 'Sanctum Gloomcharger', mode: 'Mythic', note: 'Mythic only' },
  { raid: 'Sanctum of Domination', exp: 'Shadowlands', boss: 'Sylvanas Windrunner', mount: 'Vengeance', mode: 'Mythic', note: 'Mythic only' },
  { raid: 'Sepulcher of the First Ones', exp: 'Shadowlands', boss: 'The Jailer', mount: 'Zereth Overseer', mode: 'Mythic', note: 'Mythic only' }
];
const GOLD_RAIDS = ['Firelands'];
const LK_EXP_ORDER = ['Burning Crusade', 'Wrath', 'Cataclysm', 'Mists', 'Warlords', 'Legion', 'BfA', 'Shadowlands'];
const EXP_NAME = { 'Burning Crusade': 'The Burning Crusade', Wrath: 'Wrath of the Lich King', Cataclysm: 'Cataclysm', Mists: 'Mists of Pandaria', Warlords: 'Warlords of Draenor', Legion: 'Legion', BfA: 'Battle for Azeroth', Shadowlands: 'Shadowlands' };
const expIdx = e => { const i = LK_EXP_ORDER.indexOf(e); return i < 0 ? 99 : i; };   // always shown: full clears for gold
let FARMLOCK = null, lockShowAll = false;
function weekResetMs() {
  const d = new Date(), r = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 15));
  while (r.getUTCDay() !== 2 || r > d) r.setUTCDate(r.getUTCDate() - 1);
  return r.getTime();
}
function farmTicks() {
  let t = null; try { t = JSON.parse(localStorage.getItem('wowFarmTicks') || 'null'); } catch (e) { t = null; }
  if (!t || t.week !== weekResetMs()) t = { week: weekResetMs(), ticks: {} };   // new week: everything unticked
  return t;
}
const normM = s => String(s || '').toLowerCase().replace(/^(reins of the|reins of|the)\s+/, '').replace(/[^a-z0-9]/g, '');
const killedIn = (locks, boss, mode) => (locks || []).some(l => (!mode || new RegExp(mode, 'i').test(l.mode)) && l.killed.some(k => normM(k) === normM(boss)));
function lockColumns() {
  const learned = new Set((FARMLOCK.mounts || []).map(normM)), all = new Set((FARMLOCK.allMounts || []).map(normM));
  const cols = {};
  RAID_MOUNTS.forEach(m => {
    const have = learned.has(normM(m.mount));
    const c = cols[m.raid] || (cols[m.raid] = { raid: m.raid, exp: m.exp, mounts: [], gold: GOLD_RAIDS.includes(m.raid) });
    c.mounts.push(Object.assign({ have, unknown: all.size > 0 && !all.has(normM(m.mount)) }, m));
  });
  GOLD_RAIDS.forEach(r => { cols[r] = cols[r] || { raid: r, exp: '', mounts: [], gold: true }; });
  return Object.values(cols).filter(c => lockShowAll || c.gold || c.mounts.some(m => !m.have)).sort((a, b) => expIdx(a.exp) - expIdx(b.exp));
}
function renderFarmLock() {
  const el = $('farmlock'); if (!el || el.id !== 'farmlock') return;
  if (!FARMLOCK) { el.innerHTML = '<p class="empty">Loading your level 90s…</p>'; return; }
  const T = farmTicks(), toons = FARMLOCK.toons.slice().sort((a, b) => a.name.localeCompare(b.name)), cols = lockColumns();
  const missing = RAID_MOUNTS.filter(m => !new Set((FARMLOCK.mounts || []).map(normM)).has(normM(m.mount))).length;
  // Raids down the side, characters across the top (12 narrow columns fit without sideways scrolling)
  const done = toons.map(() => 0);
  let lastExp = null;
  const body = cols.map(c => {
    const sec = c.exp !== lastExp ? `<tr class="lk-exp"><th colspan="${toons.length + 1}">${esc(EXP_NAME[c.exp] || c.exp || 'Other')}</th></tr>` : '';
    lastExp = c.exp;
    const want = c.mounts.filter(m => lockShowAll || !m.have), need = c.mounts.filter(m => !m.have);
    const targets = need.length ? need : [{ boss: c.raid === 'Firelands' ? 'Ragnaros' : '', mode: '' }];
    let n = 0;
    const cells = toons.map((t, ti) => {
      const locks = t.locks[c.raid];
      // Done = every missing mount's boss killed on the right difficulty; with no mounts missing (gold runs) = last boss down
      const got = targets.filter(m => m.boss ? killedIn(locks, m.boss, m.mode) : (locks || []).some(l => l.total && l.killed.length >= l.total)).length;
      const key = c.raid + '|' + t.name, auto = got === targets.length, on = auto || !!T.ticks[key];
      const kills = locks ? locks.reduce((s, l) => Math.max(s, l.killed.length), 0) : 0;
      if (on) { n++; done[ti]++; }
      const tip = t.name + ': ' + (auto ? 'done (' + (locks || []).map(l => l.mode).join(', ') + ')' : kills ? kills + ' boss' + (kills === 1 ? '' : 'es') + ' killed, ' + got + '/' + targets.length + ' needed' : on ? 'ticked by hand' : 'not run');
      return `<td><label class="lk-c${on ? ' on' : ''}${!on && kills ? ' part' : ''}" title="${esc(tip)}"><input type="checkbox" data-farmtick="${esc(key)}"${on ? ' checked' : ''}${auto ? ' disabled' : ''}>${!on && kills ? `<small>${got}/${targets.length}</small>` : ''}</label></td>`;
    }).join('');
    return sec + `<tr><th class="lk-row"><div class="lk-raid">${esc(c.raid)} ${c.gold ? '<span class="lk-tag">gold</span>' : ''}<span class="lk-n">${n}/${toons.length}</span></div>
      <div class="lk-sub">${want.map(m => `<span class="lk-m${m.have ? ' have' : ''}" title="${esc(m.boss + (m.note ? ' · ' + m.note : '') + (m.have ? ' · already learned' : '') + (m.unknown ? ' · name not found in Blizzard\'s mount list' : ''))}">${esc(m.mount)} <small>${esc(m.boss)}${m.note ? ' · ' + esc(m.note) : ''}</small>${m.faction ? ` <i class="fac ${m.faction === 'Horde' ? 'h' : 'a'}">${esc(m.faction)} only</i>` : ''}${m.unknown ? ' ?' : ''}</span>`).join('')}</div></th>${cells}</tr>`;
  }).join('');
  el.innerHTML = `<div class="fl-head"><span class="fl-count"><b>${missing}</b> raid mount${missing === 1 ? '' : 's'} still to learn</span>
      <label class="lk-all"><input type="checkbox" id="lock-all"${lockShowAll ? ' checked' : ''}> Show raids for mounts I already have</label>
      <span class="hint">None of these raid mounts is locked to one faction, so any toon can farm them (a faction tag shows on a mount if one ever is; toons show A or H). Ticks itself once Blizzard shows the kill on the right difficulty (after you log out); tick by hand if it hasn't caught up. Everything unticks at the Tuesday reset. Hover a mount for its boss.</span></div>
    <div class="lk-wrap"><table class="lk"><thead><tr><th class="lk-row">Raid &amp; missing mounts</th>${toons.map(t => `<th class="lk-t" title="${esc(t.cls + (t.faction ? ' · ' + (t.faction === 'HORDE' ? 'Horde' : 'Alliance') : ''))}"><span>${esc(t.name)}</span>${t.faction ? `<i class="fac ${t.faction === 'HORDE' ? 'h' : 'a'}">${t.faction === 'HORDE' ? 'H' : 'A'}</i>` : ''}</th>`).join('')}</tr></thead><tbody>${body}</tbody>
      <tfoot><tr><th class="lk-row">Raids done</th>${done.map(d => `<td>${d}</td>`).join('')}</tr></tfoot></table></div>
    <p class="hint" style="margin-top:8px">Updated ${esc(FARMLOCK.generated)}. Level ${90}+ characters from the hub and the gold sheet's crafter list.</p>`;
}
async function loadFarmLock() {
  try {
    const d = await fetch(WEBAPP_URL + '?page=farmlock', { cache: 'no-store' }).then(r => r.json());
    if (!d.toons) throw new Error(d.error || 'no data');
    FARMLOCK = d;
  } catch (e) { const el = $('farmlock'); if (el && el.id === 'farmlock') el.innerHTML = '<p class="empty">Couldn\'t load lockouts: ' + esc(e.message) + '</p>'; return; }
  renderFarmLock();
}
document.addEventListener('change', e => {
  if (e.target.id === 'lock-all') { lockShowAll = e.target.checked; renderFarmLock(); }
  const k = e.target.dataset && e.target.dataset.farmtick; if (!k) return;
  const T = farmTicks(); if (e.target.checked) T.ticks[k] = true; else delete T.ticks[k];
  try { localStorage.setItem('wowFarmTicks', JSON.stringify(T)); } catch (er) { /* blocked */ }
  renderFarmLock();
});
loadFarmLock();

function showSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_KEY) || 'null');
    if (saved && saved.state) render(saved.state, false, saved.when + ' (updating…)');
  } catch (e) { /* storage blocked */ }
}

async function load() {
  try {
    const res = await fetch(WEBAPP_URL + '?page=gold', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = JSON.parse(await res.text());
    if (!d.recipes) throw new Error('the web app has no gold data yet');
    const when = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    render(d, true, when);
    try { localStorage.setItem(SAVED_KEY, JSON.stringify({ when, state: d })); } catch (er) { /* storage full or blocked */ }
  } catch (e) {
    console.warn('Gold data failed to load:', e);
    if (!DATA) { $('src').textContent = 'Not loaded'; $('when').textContent = 'Live data could not be loaded: ' + e.message; }
    else toast('Live update failed; showing the saved copy', true);
  }
}

try { CRAFTS = JSON.parse(localStorage.getItem('wowSaved_crafts') || 'null'); } catch (e) { CRAFTS = null; }
showSaved();
load().then(loadCrafts);
setInterval(() => load().then(loadCrafts), REFRESH_MINUTES * 60 * 1000);
document.addEventListener('click', e => {
  const p = e.target.closest('[data-cprof]'), k = e.target.closest('[data-ccat]');
  if (p) { craftProf = p.dataset.cprof; craftsTable(false); }
  if (k) { craftCat = k.dataset.ccat; filters.crafts = craftsBy[craftCat] = craftsBy[craftCat] || {}; $('craft-filters').innerHTML = '';
    document.querySelectorAll('#craft-cats .chip').forEach(x => x.classList.toggle('on', x === k)); craftsTable(false); }
});
