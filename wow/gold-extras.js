/* Gold page overview: WoW Token card, charts, "best right now" and the short guide on every section.
   Loaded after gold.js and uses its data (DATA, CRAFTS, MARKET) and helpers. gold.js calls goldExtras() after each load.
   Everything is drawn with inline SVG; no libraries. */
(function () {
  const DAY = 864e5, HOUR = 36e5;
  const readLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch (e) { return d; } };
  const saveLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full or blocked */ } };
  const ago = ms => { if (ms < HOUR) return Math.max(1, Math.round(ms / 6e4)) + ' min'; const h = Math.round(ms / HOUR); return h < 48 ? h + ' hour' + (h === 1 ? '' : 's') : Math.round(h / 24) + ' days'; };
  const when = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const whole = n => g(Math.round(n));

  /* ---------- hover text: anything with data-tip */
  const tip = document.getElementById('tip');
  const showTip = (html, x, y) => { tip.innerHTML = html; tip.style.display = 'block';
    tip.style.left = Math.max(8, Math.min(x + 14, window.innerWidth - tip.offsetWidth - 8)) + 'px'; tip.style.top = Math.min(y + 14, window.innerHeight - tip.offsetHeight - 8) + 'px'; };
  document.addEventListener('mousemove', e => {
    const line = e.target.closest('svg[data-line]'), t = e.target.closest('[data-tip]');
    if (line) return hoverLine(line, e);
    document.querySelectorAll('.cross.on').forEach(c => c.classList.remove('on'));
    if (t) showTip(t.dataset.tip, e.clientX, e.clientY); else tip.style.display = 'none';
  });

  /* ---------- charts */
  /** Horizontal bars, one colour, value at the end. rows: { label, sub, value, tip } */
  function bars(el, rows, title) {
    const max = Math.max(...rows.map(r => r.value));
    el.innerHTML = `<ol class="bars" aria-label="${esc(title)}">${rows.map(r => { const w = Math.max(1, r.value / max * 100);
      return `<li data-tip="${esc(r.tip)}"><span class="b-l">${esc(r.label)}<small>${esc(r.sub)}</small></span>
        <svg class="b-s" height="14" aria-hidden="true"><rect class="b-t" width="100%" height="14" rx="4"/><rect class="b-v" width="${w.toFixed(1)}%" height="14" rx="4"/><rect class="b-v" width="${Math.min(w, 2).toFixed(1)}%" height="14"/></svg>
        <b>${whole(r.value)}</b></li>`; }).join('')}</ol>`;
  }
  /** x/y positions for a list of values, evenly spaced unless times are given */
  function scale(vals, w, h, pad, times) {
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1, t0 = times ? times[0] : 0, tw = times ? times[times.length - 1] - t0 || 1 : vals.length - 1 || 1;
    return vals.map((v, i) => [pad + (times ? times[i] - t0 : i) / tw * (w - 2 * pad), hi === lo ? h / 2 : pad + (hi - v) / span * (h - 2 * pad)].map(n => Math.round(n * 10) / 10));
  }
  const path = pts => 'M' + pts.map(p => p.join(' ')).join('L');
  const spark = vals => { const p = scale(vals, 64, 18, 3), e = p[p.length - 1];
    return `<svg class="spark" width="64" height="18" viewBox="0 0 64 18" aria-hidden="true"><path d="${path(p)}"/><circle cx="${e[0]}" cy="${e[1]}" r="2.5"/></svg>`; };
  let linePts = [];
  function lineChart(points) {
    const W = 560, H = 130, p = scale(points.map(x => x[1]), W, H, 8, points.map(x => x[0])), e = p[p.length - 1];
    linePts = points.map((x, i) => ({ t: x[0], v: x[1], x: p[i][0], y: p[i][1] }));
    return `<svg class="line" data-line viewBox="0 0 ${W} ${H}" role="img" aria-label="WoW Token price from ${esc(when(points[0][0]))} to ${esc(when(points[points.length - 1][0]))}">
      <path class="l-a" d="${path(p)}L${e[0]} ${H}L${p[0][0]} ${H}Z"/><path class="l-p" d="${path(p)}"/>
      <g class="cross"><line y1="0" y2="${H}"/><circle r="4"/></g><circle class="l-e" cx="${e[0]}" cy="${e[1]}" r="4"/></svg>`;
  }
  function hoverLine(svg, e) {
    const box = svg.getBoundingClientRect(), x = (e.clientX - box.left) / box.width * 560;
    const n = linePts.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a)), c = svg.querySelector('.cross');
    c.classList.add('on');
    c.querySelector('line').setAttribute('x1', n.x); c.querySelector('line').setAttribute('x2', n.x);
    c.querySelector('circle').setAttribute('cx', n.x); c.querySelector('circle').setAttribute('cy', n.y);
    showTip(`<b>${whole(n.v)}</b><br>${esc(when(n.t))}`, e.clientX, e.clientY);
  }

  /* ---------- WoW Token (US)
   * The market feed's own readings (market.gs.txt) come first, when that script is deployed. wowtoken.app's public file
   * adds the current price only: { us: [ISO time, gold] }. Its history files can't be read from a browser (no CORS header),
   * so every reading is kept in this browser, and the change and price line build up from those. */
  const TOKEN_KEY = 'wowTokenHist';
  const TOKEN_URL = 'https://data.wowtoken.app/v2/current/retail.json';
  let token = { points: [], src: '' }, tokenTried = 0, tokenDone = false;
  /** Accepts [time, price] pairs or { time, value } objects; time in ms, seconds or ISO text; price in gold or copper. */
  function tokenPoints(raw) {
    const one = r => {
      if (!r || typeof r !== 'object') return null;
      const a = Array.isArray(r) ? r : [r.time ?? r.t ?? r.last_updated_timestamp, r.value ?? r.price];
      let t = typeof a[0] === 'number' ? a[0] : Date.parse(a[0]), v = Number(a[1]);
      if (t < 1e11) t *= 1000;
      if (v > 1e7) v /= 10000;
      return t > 1.4e12 && t < Date.now() + DAY && v > 1000 ? [t, Math.round(v)] : null;
    };
    if (raw && !Array.isArray(raw)) raw = (raw.price_data && raw.price_data.us) || raw.us || raw.data || raw;
    const list = Array.isArray(raw) && raw[0] && typeof raw[0] === 'object' ? raw : [raw];
    return list.map(one).filter(Boolean);
  }
  function addToken(points, src) {
    if (!points.length) return;
    const by = {};
    token.points.concat(points).forEach(p => { by[Math.round(p[0] / (10 * 6e4))] = p; });   // one reading per 10 minutes
    const all = Object.values(by).sort((a, b) => a[0] - b[0]), last = all[all.length - 1];
    // The source shown on the card is wherever the newest reading came from
    token = { points: all.filter(p => p[0] > last[0] - 30 * DAY).slice(-800), src: points.includes(last) ? src : token.src };
    saveLS(TOKEN_KEY, token);
  }
  async function loadToken() {
    const mine = tokenPoints((MARKET && MARKET.token && MARKET.token.points) || []);
    if (mine.length) { addToken(mine, 'Blizzard, through the gold sheet'); drawToken(); }
    if (Date.now() - tokenTried < 10 * 6e4) return;
    tokenTried = Date.now();
    try {
      const r = await fetch(TOKEN_URL);
      if (r.ok) addToken(tokenPoints(await r.json()), 'wowtoken.app');
    } catch (e) { /* unreachable: the readings already on hand stay on the card */ }
    tokenDone = true;
    drawToken();
  }
  window.goldShared = { tip: showTip, token: () => token.points[token.points.length - 1] || null };   // for gold-forecast.js
  function drawToken() {
    if (window.goldForecast) window.goldForecast();   // the forecast card starts from the same price
    const el = $('token'), pts = token.points;
    if (!pts.length) {
      el.innerHTML = `<p class="empty">${tokenDone ? 'No token price could be loaded: wowtoken.app did not answer. The page tries again every few minutes.' : 'Loading the token price…'}</p>`;
      return;
    }
    const now = pts[pts.length - 1], prev = pts.slice(0, -1), hourOld = prev.filter(p => p[0] <= now[0] - HOUR);
    const old = hourOld.length ? hourOld : prev;   // compare under an hour apart only when nothing older is saved
    const base = old.length ? old.reduce((a, b) => (Math.abs(b[0] - (now[0] - DAY)) < Math.abs(a[0] - (now[0] - DAY)) ? b : a)) : null;
    const diff = base ? now[1] - base[1] : 0, dir = !base ? '' : diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
    const badge = !base ? '<span class="tk-b flat">First reading</span>' : `<span class="tk-b ${dir}">${dir === 'up' ? '&#9650; UP' : dir === 'down' ? '&#9660; DOWN' : '&#9654; NO CHANGE'}</span>`;
    const sign = diff > 0 ? '+' : diff < 0 ? '−' : '', stale = Date.now() - now[0] > 12 * HOUR;
    // The line covers the same stretch as the badge: the last day, or every reading there is when a day has too few
    const day = pts.filter(p => p[0] >= now[0] - 1.02 * DAY), line = day.length >= 3 ? day : pts, vals = line.map(p => p[1]);
    el.innerHTML = `<div class="tk-n"><div class="tk-p">${whole(now[1])} ${badge}</div>
        <div class="tk-d">${base ? `<b class="${dir}">${sign}${whole(Math.abs(diff))} (${sign}${Math.abs(diff / base[1] * 100).toFixed(1)}%)</b> compared with ${ago(now[0] - base[0])} earlier` : 'The change shows once there is an earlier price to compare with.'}</div>
        <div class="hint${stale ? ' warn' : ''}">${stale ? 'Old reading: ' : 'Updated '}${esc(when(now[0]))} &middot; ${esc(token.src)}</div></div>
      <div class="tk-c">${line.length >= 3 ? lineChart(line) +`<div class="tk-r"><span>Low <b>${whole(Math.min(...vals))}</b></span><span>High <b>${whole(Math.max(...vals))}</b></span><span>Last ${ago(now[0] - line[0][0])}</span></div>` : '<p class="empty">The price line appears after three readings.</p>'}</div>`;
  }

  /* ---------- market price history, one reading per market update, kept in this browser */
  const HIST_KEY = 'wowMarketHist';
  let hist = readLS(HIST_KEY, { last: '', items: {} });
  /** Every distinct farmed or shuffled item that has a price */
  function marketItems() {
    const by = {};
    MARKET.farming.concat(...MARKET.shuffles.map(s => s.ins.concat(s.outs))).forEach(i => { if (i.id && i.m && mPrice(i.m) != null) by[i.id] = i; });
    return Object.values(by);
  }
  function recordMarket() {
    if (MARKET.seed || !MARKET.generated || MARKET.generated === hist.last) return false;
    marketItems().forEach(i => { hist.items[i.id] = (hist.items[i.id] || []).concat(Math.round(mPrice(i.m) * 100) / 100).slice(-60); });
    hist.last = MARKET.generated; saveLS(HIST_KEY, hist);
    return true;
  }
  window.goldSpark = id => { const h = hist.items[id]; return h && h.length >= 3 ? spark(h) : ''; };

  function movers() {
    const list = marketItems().filter(i => i.m.mv && i.m.h && (i.m.sd || 0) >= 1).map(i => ({ i, ch: i.m.mv / i.m.h - 1 })).sort((a, b) => Math.abs(b.ch) - Math.abs(a.ch)).slice(0, 8);
    $('movers').innerHTML = list.length ? `<table><thead><tr><th>Item</th><th class="num">Price</th><th class="num">30-day average</th><th class="num">Change</th><th>Recent prices</th></tr></thead><tbody>${list.map(({ i, ch }) =>
      `<tr><td>${itemLink(i.id, i.n)} ${rk(i.rank)}</td><td class="num">${g(mPrice(i.m))}</td><td class="num">${g(i.m.h)}</td>
        <td class="num"><span class="tr ${ch > 0.03 ? 'up' : ch < -0.03 ? 'down' : 'flat'}">${ch > 0.03 ? '&#9650;' : ch < -0.03 ? '&#9660;' : '&#9654;'} ${Math.abs(Math.round(ch * 100))}%</span></td>
        <td>${window.goldSpark(i.id) || '<span class="dim">builds up as you visit</span>'}</td></tr>`).join('')}</tbody></table>`
      : '<p class="empty">Trends need the live market feed.</p>';
  }

  /* ---------- best right now */
  const crafts = () => (DATA ? planPool(DATA).map(p => ({ p, day: dayGold(p.each, p.r.soldPerDay) })).sort((a, b) => b.day - a.day) : []);
  function farms() {
    if (!MARKET) return [];
    const cat = {}; farmRows().forEach(r => { cat[r.cat] = (cat[r.cat] || 0) + (r.gph || 0); });
    return Object.entries(cat).map(([label, value]) => ({ label, sub: 'Gathering', value, view: 'farming' }))
      .concat(goldFarmRows().map(f => ({ label: f.place, sub: f.type || 'Gold farm', value: f.gph, view: 'goldfarms' }))).filter(f => f.value > 0).sort((a, b) => b.value - a.value);
  }
  const shuffles = () => (MARKET ? MARKET.shuffles.map(s => Object.assign({ s }, shuffleCalc(s, MARKET.ahCut || 0.05))).filter(x => x.verdict === 'go' && !x.missIn.length).sort((a, b) => b.profit * perRun(b.s.group) - a.profit * perRun(a.s.group)) : []);
  let best = {};   // view -> html, shown in that view's guide
  function pickBest() {
    const c = crafts(), f = farms(), s = shuffles()[0], one = (html, v) => ({ html, v });
    const craft = x => x && one(`<b>${esc(x.p.r.name)}</b> <span class="pos">${g(x.p.each)}</span> each${x.p.de ? ' disenchanted' : ''}, about ${whole(x.day)} a day`);
    const farm = x => x && one(`<b>${esc(x.label)}</b> about <span class="pos">${whole(x.value)}</span> an hour`);
    const ins = c.find(x => x.p.key.startsWith('r:')), oth = c.find(x => x.p.key.startsWith('c:'));
    const boe = MARKET ? boePlacesAll()[0] : null;
    const shuf = s && one(`<b>${esc(s.s.name)}</b> <span class="pos">${g(s.profit)}</span> a craft (${pct(s.margin)} margin)`);
    best = { plan: craft(c[0]), scribe: craft(ins), crafts: craft(oth), shuffles: shuf, farming: farm(f.find(x => x.view === 'farming')), goldfarms: farm(f.find(x => x.view === 'goldfarms')),
      boe: boe && one(`<b>${esc(boe.place)}</b> about <span class="pos">${whole(boe.gph)}</span> an hour`) };
    const tiles = [['plan', 'Craft'], ['shuffles', 'Shuffle'], ['farming', 'Gather'], ['goldfarms', 'Gold run'], ['boe', 'BOE run']].filter(([v]) => best[v]);
    $('bestnow').innerHTML = tiles.length ? tiles.map(([v, l]) => `<div class="best-w"><a class="best" href="#${v}"><span>${l}</span><p>${best[v].html}</p></a>${v === 'plan'
      ? `<button type="button" class="copy go" data-startrun="${esc(c[0].p.key)}" data-qty="${c[0].p.qty}" title="Puts ${c[0].p.qty} on the shopping list and opens the run panel">Start a run: make ${c[0].p.qty}</button>` : ''}</div>`).join('') : '<p class="empty">Waiting for prices.</p>';
    document.querySelectorAll('[data-best]').forEach(el => { const b = best[el.dataset.best]; el.hidden = !b; if (b) el.innerHTML = '<span>Best right now</span><p>' + b.html + '</p>'; });

    const top = c.slice(0, 10).map(x => ({ label: x.p.r.name, sub: x.p.prof, value: x.day, tip: `<b>${esc(x.p.r.name)}</b><br>${g(x.p.each)} profit each<br>${num1(x.p.r.soldPerDay)} sold a day in the region` }));
    if (top.length) bars($('ch-crafts'), top, 'Profit per day by craft'); else $('ch-crafts').innerHTML = `<p class="empty">${DATA ? 'No craft makes gold and sells daily right now.' : 'Waiting for prices.'}</p>`;
    const fr = f.slice(0, 10).map(x => Object.assign({ tip: `<b>${esc(x.label)}</b><br>${esc(x.sub)}<br>${whole(x.value)} an hour` }, x));
    if (fr.length) bars($('ch-farms'), fr, 'Gold per hour by farm'); else $('ch-farms').innerHTML = `<p class="empty">${MARKET ? 'Farming needs the market feed.' : 'Waiting for prices.'}</p>`;
  }

  /* ---------- the guide at the top of each section */
  const CUT = 'The Auction House keeps 5% of every sale. ';
  const GUIDES = {
    overview: ['The best ways to make gold today, gathered from every tab.', 'Prices move daily, so the best craft or farm last week may not be the best one now.', CUT + 'Every profit on this page already has it taken off.'],
    plan: ["A short list of crafts worth making today, and a shopping list that works out what to buy, mill and craft.", 'It only picks recipes that make a profit and sell often enough to move.', 'Make a little of many things. Amounts are about a fifth of what the region sells in a day.'],
    scribe: ['Every glyph and mark, known and unlearned, with cost, price and profit.', 'Glyphs are cheap to make and many scribes skip the slow ones, so margins can be high.', 'Check Sold/day before you craft. A big profit on something that never sells is no profit.'],
    mats: ['The cheapest way to get each ink and pigment, and which inks sell for more than they cost.', 'Milling herbs often gives pigments for less than their own price.', CUT + 'Spare pigments are counted at their price after the cut.'],
    crafts: ['Recipes from your other professions, with a filter for each kind of item.', 'Crafting adds value when buyers pay more for the finished item than for its materials.', 'Click a column to sort. Profit/day balances a good margin against how fast it sells.'],
    shuffles: ['Buy one material, convert it, and sell what comes out.', 'It pays when the results are worth more than the input, which happens when one market moves before the other.', CUT + 'Yields are averages, so try a small batch before buying a lot.'],
    farming: ['What an hour of gathering is worth at current prices.', 'It costs only time, so everything you sell is profit after the cut.', 'The per-hour amounts are estimates. Time one run and put your own numbers on the gold sheet.'],
    boe: ['Old dungeons and raids ranked by the tradable items they can drop.', 'Collectors pay well for rare transmog, mounts and pets that few people farm.', 'Expect long dry spells. These are averages over many runs, and rare items can take weeks to sell.'],
    goldfarms: ['Old content that pays in raw gold and vendor items.', 'Raw gold and vendor sales skip the Auction House, so there is no cut and no wait.', 'Put your real minutes per clear in the table. It changes the ranking a lot.'],
    lockouts: ['Which characters have cleared each old raid this week.', 'Each character gets its own lockout, so every one is another chance at gold and mounts.', 'Finish the raids you want before the weekly reset. The countdown is at the top of the page.'],
    crafters: ['Your crafters, their skill levels and the best thing each can make now.', 'Spreading professions across characters lets you follow whichever market is paying.', 'If a crafter has nothing profitable, look at Shuffles for that profession.']
  };
  const closed = new Set(readLS('wowGoldGuidesClosed', []));
  document.querySelectorAll('section[data-view]').forEach(sec => {
    const v = sec.dataset.view, t = GUIDES[v]; if (!t) return;
    const d = document.createElement('details');
    d.className = 'guide'; d.open = !closed.has(v);
    d.innerHTML = `<summary>How this works</summary><div class="gd-g"><div><span>What this is</span><p>${esc(t[0])}</p></div><div><span>Why it makes gold</span><p>${esc(t[1])}</p></div><div><span>Quick tip</span><p>${esc(t[2])}</p></div><div class="gd-best" data-best="${v}" hidden></div></div>`;
    d.addEventListener('toggle', () => { d.open ? closed.delete(v) : closed.add(v); saveLS('wowGoldGuidesClosed', [...closed]); });
    const top = sec.querySelector('.run-top');   // the run panel stays first
    if (top) top.after(d); else sec.prepend(d);
  });

  const savedToken = readLS(TOKEN_KEY, token);
  if (Array.isArray(savedToken.points)) token = { points: tokenPoints(savedToken.points), src: savedToken.src || '' };
  window.goldExtras = () => {
    if (MARKET) { if (recordMarket()) renderFarming(); movers(); }
    pickBest(); drawToken(); loadToken();
  };
  window.goldExtras();
})();
