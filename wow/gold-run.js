/* Today's gold run: the run panel, the "Copy for game" pastes, the bottom bar and the in-game checklist.
 * Loaded after gold.js, which works out the shopping list (RUN) and calls goldRun() whenever it changes.
 *
 * Both pastes are one block for Kona_Waypoints' paste window (/ttpaste or /kway paste, then Ctrl+Enter):
 *   /way reset all                                clears old waypoints
 *   /run ZGV.Pointer:ClearWaypoints("manual")     clears Zygor's
 *   /way <zone> <x> <y> <npc>: <items>            one per vendor stop
 *   -- AH buy: ...                                shown as a checklist item you can tick
 * The "-- " lines are only for that window: in chat or a macro they would be said out loud, so the
 * line-by-line stepper, the macro and the TomTom block use the slash commands alone.
 * Buttons in the page are fixed HTML and only their text changes here: redrawing one between press and release loses the click. */
(function () {
  const UI_KEY = 'wowGoldRunUI';
  const MAX_LINE = 200, MAX_MACRO = 255;   // bytes: WoW counts an accented letter as two
  let UI = {};
  try { UI = JSON.parse(localStorage.getItem(UI_KEY) || '{}') || {}; } catch (e) { UI = {}; }
  if (!UI.open || typeof UI.open !== 'object') UI.open = {};   // which boxes are open; also show, check (checklist on) and copied
  const saveUI = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(UI)); } catch (e) { /* storage blocked */ } };
  const enc = new TextEncoder(), size = s => enc.encode(s).length;
  const gs = n => (n == null ? '—' : n > 0 && n < 0.01 ? '<0.01g' : g(n));
  const plural = (n, w) => `${int(n)} ${w}${n === 1 ? '' : 's'}`;
  const setText = (id, t) => { const el = $(id); if (el.textContent !== t) el.textContent = t; };

  /* ------------------------------------------------------------------ game paste lines */
  const tidy = s => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f|]/g, ' ').replace(/\s+/g, ' ').trim();   // no tabs, line breaks or | (a colour code in WoW)
  const title = s => tidy(tidy(s).replace(/:/g, ' '));        // the one colon sits between the NPC and the items
  const HEAD = ['/way reset all', '/run ZGV.Pointer:ClearWaypoints("manual")'];
  const isCmd = l => l[0] === '/';
  function clip(s, max) {
    if (size(s) <= max) return s;
    const a = [...s]; while (a.length && size(a.join('')) > max - 3) a.pop();
    return a.join('').trim() + '...';
  }
  function coord(v) {
    const t = String(v == null ? '' : v).trim().replace(',', '.'), n = Number(t);
    return t && isFinite(n) && n > 0 && n <= 100 ? Math.round(n * 10) / 10 : null;
  }
  function wayLine(st, items) {
    const head = `/way ${tidy(st.zone)} ${st.x} ${st.y} ${title(st.npc)}`, list = items.map(title);
    const all = head + ': ' + list.join(', ');
    if (size(all) <= MAX_LINE) return all;
    for (let n = list.length - 1; n > 0; n--) {
      const s = `${head}: ${list.slice(0, n).join(', ')} +${list.length - n} more`;
      if (size(s) <= MAX_LINE) return s;
    }
    return clip(all, MAX_LINE);
  }
  /** One or more "-- " lines; each starts with its heading, so it makes sense on its own. */
  function noteLines(heading, items) {
    const out = [];
    let cur = '';
    items.map(tidy).filter(Boolean).forEach(x => {
      if (cur && size(cur + ', ' + x) > MAX_LINE) { out.push(cur); cur = ''; }
      cur = cur ? cur + ', ' + x : clip(`-- ${title(heading)}${out.length ? ' (more)' : ''}: ${x}`, MAX_LINE);
    });
    if (cur) out.push(cur);
    return out;
  }
  const amount = x => `${x.qty}x ${x.name}`;

  /** Groups vendor items and ink trades into stops, home city first. */
  function stopsFor(vendor, trades) {
    const by = {}, noStop = [];
    const addStop = (st, item) => {
      if (!st || !st.npc || !st.zone) return false;
      const x = coord(st.x), y = coord(st.y);
      if (x == null || y == null) return false;
      const k = st.npc + '|' + st.zone;
      (by[k] = by[k] || { npc: st.npc, zone: st.zone, x, y, items: [], trades: [] })[item.trade ? 'trades' : 'items'].push(item);
      return true;
    };
    vendor.forEach(x => { if (!addStop(calcIndex.vendor[x.id], x)) noStop.push(x); });
    const tradeStop = trades.map(t => addStop(DATA.inkStop, Object.assign({ trade: true }, t)));
    const stops = Object.values(by).sort((a, b) => (b.zone === HOME_CITY) - (a.zone === HOME_CITY) || String(a.zone).localeCompare(String(b.zone)));
    stops.forEach(s => { s.way = wayLine(s, s.items.map(amount).concat(s.trades.map(t => 'trade for ' + amount(t)))); });
    return { stops, noStop, tradesLost: trades.length > 0 && !tradeStop[0] };
  }
  const lostNames = s => s.noStop.map(amount).concat(s.tradesLost ? ['the ink trader'] : []);

  /** Turns the worked-out list into stops, pastes, the run sheet and the keys used for ticking. */
  function build(r) {
    const S = stopsFor(r.vendor, r.trades), { stops, noStop, tradesLost } = S;
    // Vendor only leaves out ink trades (those need the scribe's own ink). When the Goblin Mage saves gold it is the Goblin plan.
    const vList = r.gobVendor || r.vendor, V = stopsFor(vList, []);
    const vendorNotes = (list, s) => noteLines('Vendors', list.map(amount)).concat(noteLines('No saved location', lostNames(s)));
    const craft = [].concat(...r.steps.map(s => noteLines(`Craft (${s.toon})`, [].concat(...s.secs.map(x => x.rows.map(y => y.text))))));
    const total = noteLines('Total', [`cost ${gs(r.cost)}`].concat(r.profit == null ? [] : [`expected profit ${gs(r.profit)}`]));
    const noGob = ['-- Goblin Mage: saves nothing on this list, no need to switch'];
    const gobAll = !r.saving ? noGob : [`-- Goblin Mage: saves ${gs(r.saving)}. Use "Copy vendor only" on the page for the mage's list`]
      .concat(r.goblin ? [] : ['-- These lists use normal prices. Using the mage? Tick "Goblin prices" on the page and copy again before you buy'], noteLines('Cheaper from a vendor as a Goblin', r.goblin ? [] : r.moved));
    const gobVen = !r.saving ? noGob : [`-- Goblin Mage: saves ${gs(r.saving)}. This list is for the mage, at Goblin prices`];
    const all = HEAD.concat(stops.map(s => s.way), noteLines('AH buy', r.ah.map(amount)), vendorNotes(r.vendor, S), noteLines('No price, find these yourself', r.unknown.map(amount)), craft, total, gobAll);
    const vendor = vList.length ? HEAD.concat(V.stops.map(s => s.way), vendorNotes(vList, V), gobVen) : [];
    const keys = [].concat(r.ah.map(x => `ah:${x.id}:${x.qty}`), r.vendor.map(x => `v:${x.id}:${x.qty}`), ...r.steps.map(s => [].concat(...s.secs.map(x => x.rows.map(y => y.key)))), r.sells.map(x => x.key));
    const b = { stops, noStop, tradesLost, all, vendor, lost: { all: lostNames(S), vendor: lostNames(V) }, keys: [...new Set(keys)] };
    b.sheet = sheet(r, b);
    return b;
  }
  const sellText = s => (s.how === 'Disenchant' ? 'disenchant' : s.price == null ? 'not listed right now' : 'post at about ' + gs(s.price) + ' each');
  function sheet(r, b) {
    const out = ['GOLD RUN SHEET (for reading, do not paste into chat)', `Prices from ${DATA.generated || 'the last update'}`, `Cost ${gs(r.cost)}${r.profit == null ? '' : ', expected profit ' + gs(r.profit)}`];
    const sec = (t, rows) => { if (rows.length) out.push('', t.toUpperCase(), ...rows); };
    const box = (t, extra) => `[ ] ${t}${extra ? '  (' + extra + ')' : ''}`;
    sec('Buy on the Auction House', r.ah.map(x => box(amount(x), x.total == null ? 'not listed' : 'about ' + gs(x.total))));
    const v = [];
    b.stops.forEach((s, i) => { v.push(`${i + 1}. ${s.npc}, ${s.zone} ${s.x}, ${s.y}`); s.items.forEach(x => v.push('   ' + box(amount(x)))); s.trades.forEach(t => v.push('   ' + box('Trade for ' + amount(t)))); });
    if (b.noStop.length) { v.push('No saved location'); b.noStop.forEach(x => v.push('   ' + box(amount(x)))); }
    sec('Vendors', v);
    sec('Goblin Mage', [r.saving > 0 ? `Saves ${gs(r.saving)} on this list${r.goblin ? ' (counted in the prices here)' : ' (not counted here: these are normal prices)'}` : 'Saves nothing on this list, no need to switch']);
    sec('No price right now, find these yourself', r.unknown.map(x => box(amount(x))));
    const c = [];
    r.steps.forEach(s => { c.push(s.toon); s.secs.forEach(x => x.rows.forEach(y => c.push('   ' + box(y.text, y.sub)))); });
    sec('Craft, by character', c);
    sec('Sell', r.sells.map(x => box(amount(x), (x.spare ? 'spare, ' : '') + sellText(x))));
    return out.join('\n');
  }

  /* ------------------------------------------------------------------ drawing */
  let B = null, next = 0, macro = '';   // next counts the slash commands only
  const cmds = () => B[shown()].filter(isCmd);
  const ready = () => !!(RUN && !RUN.empty);
  const shown = () => (UI.show === 'vendor' && B.vendor.length ? 'vendor' : 'all');
  const cartSig = () => JSON.stringify(cart);
  const ticked = () => B.keys.filter(k => bought[k]).length;
  const checking = () => /^#checklist(\/|$)/.test(location.hash);

  function draw() {
    B = ready() ? build(RUN) : null;
    panel(); game(); bar();
    if (checking()) checklist();
  }

  function panel() {
    const picks = DATA ? planList(DATA).filter(p => !planOff.has(p.key)) : [], done = B ? ticked() : 0;
    const money = B ? `cost ${gs(RUN.cost)}${RUN.profit == null ? '' : ', expected profit ' + gs(RUN.profit)}` : '';
    setText('rs-1t', !DATA ? 'Waiting for prices.' : picks.length ? `${plural(picks.length, 'craft')} ticked in today's plan, about ${gs(Math.round(picks.reduce((s, p) => s + p.each * p.qty, 0)))} profit if all sell.` : 'Nothing is ticked in the plan.');
    setText('rs-2t', B ? `${plural(RUN.count, 'item')}, ${money}.` : 'Nothing on it yet.');
    const copied = B && UI.copied === cartSig();
    setText('rs-3t', !B ? 'Needs a shopping list first.' : copied ? 'Copied. Copy again if prices or amounts changed.' : `${int(RUN.ah.length)} to buy on the AH, ${plural(B.stops.length, 'vendor stop')}, crafting steps.`);
    setText('rs-4t', B && B.keys.length ? `${done} of ${B.keys.length} done.` : 'Tick things off as you play.');
    $('rs-use').hidden = !!B || !picks.length;
    const now = !B ? 1 : !copied && !done ? 3 : 4, state = [!!B, !!B, !!copied, !!(B && B.keys.length && done === B.keys.length)];
    state.forEach((ok, i) => { const li = $('rs-' + (i + 1)); li.classList.toggle('ok', ok); li.classList.toggle('now', i + 1 === now && !ok); });
    setText('rm-text', !RUN ? 'Waiting for prices.' : B ? `Your list has ${plural(RUN.count, 'item')}: ${money}. ${done ? `${done} of ${B.keys.length} steps done.` : ''}` : 'Your shopping list is empty. Start a run from the best craft below, or open the run to use today\'s plan.');
  }

  function bar() {
    const on = !!B && !checking();
    $('runbar').hidden = !on;
    document.body.classList.toggle('has-run', on);
    if (!B) return;
    setText('rb-n', plural(RUN.count, 'item')); setText('rb-c', gs(RUN.cost)); setText('rb-p', gs(RUN.profit));
    $('rb-p').className = profitCls(RUN.profit);
  }

  function game() {
    $('gm-body').hidden = !B; $('gm-empty').hidden = !!B;
    if (!B) { setText('gm-empty', RUN ? 'Put something on the shopping list and the game paste appears here.' : 'Waiting for prices.'); setText('gm-count', ''); return; }
    const show = shown(), lines = B[show], text = lines.join('\n'), cmd = cmds(), nStops = cmd.length - HEAD.length;
    document.querySelectorAll('[data-gmshow]').forEach(b => { b.classList.toggle('on', b.dataset.gmshow === show); b.setAttribute('aria-pressed', b.dataset.gmshow === show); });
    ['gm-vendor', 'gm-showv', 'ck-vendor'].forEach(id => { $(id).disabled = !B.vendor.length; });
    setText('gm-count', `${plural(lines.length, 'line')}, ${plural(nStops, 'vendor stop')}`);

    // A macro holds 255 characters: the slash commands, without Zygor's line if that makes them fit
    macro = nStops ? [cmd, cmd.filter(l => l !== HEAD[1])].map(a => a.join('\n')).find(t => size(t) <= MAX_MACRO) || '' : '';
    $('gm-macro').hidden = !macro;
    const lost = B.lost[show];
    $('gm-how').innerHTML = '<b>In game:</b> type <b>/ttpaste</b> and press Enter, paste with Ctrl+V, then press <b>Ctrl+Enter</b>. Kona_Waypoints sets the waypoints and turns every "--" line into a checklist item you can tick. (<b>/kway paste</b> opens the same window.) <b>/way next</b> skips to the next stop.'
      + (lost.length ? ` <span class="warn">No saved location for: ${esc(lost.join(', '))} (add one on the gold sheet's Vendor tab).</span>` : '');
    $('gm-line-how').innerHTML = 'Click <b>Copy line</b>, paste it into chat and press Enter, then repeat. This steps through the slash commands only. Do not paste "--" lines into chat: other players would see them.'
      + (macro ? ' Or use <b>Copy as macro</b>: type <b>/macro</b>, click New, pick any icon, paste, then click the macro once. It holds the stops, not the lists.' : nStops ? ' These stops are too long for a macro (255 characters).' : '');

    const gob = $('gm-goblin'), save = RUN.saving > 0;
    gob.classList.toggle('save', save);
    gob.innerHTML = save ? `<b>Goblin Mage saves ${esc(gs(RUN.saving))}</b> on this list. Switch to the mage and use <b>Copy vendor only</b>: it holds the Goblin plan, with the vendor items and stops as they are at Goblin prices.`
      + (RUN.moved.length ? ` Bought from a vendor because of the discount: ${esc(RUN.moved.join(', '))}.` : '')
      + (RUN.goblin ? ' Everything else on this page uses Goblin prices too.' : ' The tables and <b>Copy for game</b> still use normal prices. Tick "Goblin prices" on the shopping list before you copy or buy, so the lists match.')
      : 'Switching to the Goblin Mage is not necessary: the Goblin discount saves nothing on this list.';

    const ta = $('gm-text');
    if (ta.value !== text || !$('gm-lines').children.length) {
      ta.value = text; next = 0;
      let n = 0;
      $('gm-lines').innerHTML = lines.map(l => `<li${isCmd(l) ? ` data-line="${n++}"` : ' class="note" title="For the /ttpaste window, not for chat"'}><code>${esc(l)}</code>${copyBtn(l)}</li>`).join('');
    }
    markNext();
    if ($('gm-sheet').value !== B.sheet) $('gm-sheet').value = B.sheet;
    $('gm-old').innerHTML = nStops ? `<p>${copyBtn(cmd.join('\n'), 'Copy stops only')}</p><pre class="way">${esc(cmd.join('\n'))}</pre>
      <p class="calc-note">For a character with TomTom but not Kona_Waypoints: the same stops without the "--" lists. Paste them into TomTom's own <b>/ttpaste</b> window.</p>`
      : '<p class="empty">No vendor stops on this list.</p>';
  }
  function markNext() {
    const n = cmds().length;
    setText('gm-next', next >= n ? 'All copied. Start again' : `Copy line ${next + 1} of ${n}`);
    document.querySelectorAll('#gm-lines [data-line]').forEach((li, i) => { li.classList.toggle('got', i < next); li.classList.toggle('now', i === next); });
  }

  /* ---------- checklist: big text, same ticks as the shopping list */
  const isOpen = k => (UI.open[k] === false ? '' : ' open');
  function checklist() {
    const el = $('ck-body');
    if (!B) { setText('ck-prog', ''); el.innerHTML = `<p class="ck-empty">${RUN ? 'Your shopping list is empty.' : 'Waiting for prices.'}</p>${RUN ? '<button type="button" class="copy go" data-jump="run-card">Plan a run</button>' : ''}`; return; }
    const r = RUN, total = B.keys.length, done = ticked();
    setText('ck-prog', `${done} of ${total} done. Cost ${gs(r.cost)}${r.profit == null ? '' : ', expected profit ' + gs(r.profit)}`);
    const row = (key, main, sub, name) => `<div class="ck-r${bought[key] ? ' got' : ''}"><label><input type="checkbox" data-got="${esc(key)}"${bought[key] ? ' checked' : ''}><span>${main}${sub ? `<small>${esc(sub)}</small>` : ''}</span></label>${name ? copyBtn(name, 'Copy name') : ''}</div>`;
    const qty = x => `<b class="ck-q">${int(x.qty)}</b> ${esc(x.name)}`;
    const sec = (id, n, name, keys, html) => (html ? `<details class="ck-s" data-keep="ck-${id}"${isOpen('ck-' + id)}><summary>${n}. ${name}<em>${keys.filter(k => bought[k]).length} of ${keys.length}</em></summary>${html}</details>` : '');
    const ahKey = x => `ah:${x.id}:${x.qty}`, vKey = x => `v:${x.id}:${x.qty}`;
    const ah = r.ah.map(x => row(ahKey(x), qty(x), x.total == null ? 'not listed right now' : `about ${gs(x.total)}${x.each == null ? '' : ', ' + gs(x.each) + ' each'}`, x.name)).join('')
      + r.unknown.map(x => `<p class="ck-note">No price for ${int(x.qty)} ${esc(x.name)}: find it yourself.</p>`).join('');
    const ven = B.stops.map((s, i) => `<div class="ck-stop"><h3><span>Stop ${i + 1}: ${esc(s.npc)}<small>${esc(s.zone)} ${s.x}, ${s.y}</small></span>${copyBtn(s.way, 'Copy /way')}</h3>${s.items.map(x => row(vKey(x), qty(x))).join('')}${s.trades.map(t => row(t.key, 'Trade for ' + qty(t), 'bring Umbral Ink')).join('')}</div>`).join('')
      + (B.noStop.length ? `<div class="ck-stop"><h3><span>No saved location</span></h3>${B.noStop.map(x => row(vKey(x), qty(x), '', x.name)).join('')}</div>` : '');
    const craft = r.steps.map(s => `<div class="ck-stop"><h3><span>${esc(s.toon)}</span></h3>${s.secs.map(x => x.rows.map(y => row(y.key, esc(y.text), y.sub)).join('')).join('')}</div>`).join('');
    const sell = r.sells.map(x => row(x.key, qty(x), (x.spare ? 'spare pigment, ' : '') + sellText(x), x.name)).join('');
    const stepKeys = [].concat(...r.steps.map(s => [].concat(...s.secs.map(x => x.rows.map(y => y.key)))));
    const held = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.got : null;
    let n = 0;
    const how = `<p class="ck-note">To tick this off in game instead: Copy for game, type <b>/ttpaste</b>, paste, press Ctrl+Enter.</p>`
      + `<p class="ck-note">${r.saving > 0 ? `Goblin Mage saves ${esc(gs(r.saving))}. Use <b>Vendor only</b> for the mage's list.${r.goblin ? '' : ' The list below uses normal prices; tick "Goblin prices" on the gold page to match it.'}` : 'Switching to the Goblin Mage is not necessary for this list.'}</p>`;
    el.innerHTML = how + [['ah', 'Buy on the Auction House', r.ah.map(ahKey), ah], ['vendor', 'Visit vendors', r.vendor.map(vKey).concat(r.trades.filter(() => !B.tradesLost).map(t => t.key)), ven],
      ['craft', 'Craft, by character', stepKeys, craft], ['sell', 'Sell', r.sells.map(x => x.key), sell]].map(([id, name, keys, html]) => sec(id, html ? ++n : 0, name, keys, html)).join('')
      + (done === total && total ? '<p class="ck-empty">All done. Clear the list on the gold page to start fresh.</p>' : '');
    if (held) { const cb = el.querySelector(`[data-got="${CSS.escape(held)}"]`); if (cb) cb.focus({ preventScroll: true }); }   // ticking redraws the list; keep the keyboard's place
  }

  /* ------------------------------------------------------------------ moving around */
  let back = null;   // where the checklist was opened from
  function jump(id) {
    const go = () => { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    if (location.hash === '#plan') return go();
    window.addEventListener('hashchange', go, { once: true });   // runs after shell.js has switched views
    location.hash = 'plan';
  }
  /** A link copied for the phone carries the list: #checklist/<key>*<amount>,... */
  function importLink() {
    const m = location.hash.match(/^#checklist\/(.+)$/); if (!m) return false;
    let list = [];
    try { list = m[1].split(',').map(p => { const a = p.split('*'); return { key: decodeURIComponent(a[0]), qty: clampQty(a[1]) }; }).filter(c => /^[rci]:[\w.-]+$/.test(c.key)).slice(0, 200); } catch (e) { list = []; }
    if (!list.length) toast('That link has no list in it', true);
    else if (JSON.stringify(list) !== cartSig() && (!cart.length || confirm('Replace the shopping list on this device with the one from the link?'))) {
      cart = list; bought = {}; saveBought(); saveCart(); renderCalc();
    }
    location.replace('#checklist');   // so a reload doesn't ask again
    return true;
  }
  function sync() {
    if (importLink()) return;
    const on = checking(), was = document.body.classList.contains('checking');
    document.body.classList.toggle('checking', on);
    $('run-check').hidden = !on;
    if (!!UI.check !== on) { UI.check = on; saveUI(); }
    bar();
    if (on) { checklist(); if (!was) { window.scrollTo(0, 0); $('ck-h').focus({ preventScroll: true }); } }
    else if (was && back) { window.scrollTo(0, back.y); back = null; }
  }
  const closeCheck = () => { location.hash = (back && back.hash) || 'plan'; };
  window.addEventListener('hashchange', sync);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && checking()) closeCheck(); });

  /* ------------------------------------------------------------------ buttons */
  function copyRun(key, btn) {
    if (!B) { toast(RUN ? 'Put something on the shopping list first' : 'Prices are still loading', true); return; }
    if (key === 'vendor' && !B.vendor.length) { toast('Nothing on this list comes from a vendor', true); return; }
    if (key === 'all' || key === 'vendor') { UI.show = key; saveUI(); next = 0; game(); }
    const text = key === 'sheet' ? B.sheet : key === 'macro' ? macro : B[key].join('\n');
    copyText(text, btn, () => {
      if (key !== 'sheet') { UI.copied = cartSig(); saveUI(); panel(); }
      toast(key === 'sheet' ? 'Run sheet copied. It is for reading, not for chat.' : key === 'macro' ? 'Stops copied. In game: /macro, New, paste, then click the macro once.'
        : `${key === 'vendor' && RUN.saving > 0 ? 'Goblin Mage list copied' : 'Copied'}. In game: type /ttpaste, paste, press Ctrl+Enter.`);
    }, () => {   // the browser refused: show the text, selected
      const box = $(key === 'sheet' ? 'gm-sheet' : 'gm-text'), d = box.closest('details');
      if (d) d.open = true;
      box.value = text;   // the macro is shorter than the paste shown; the next redraw puts the paste back
      jump('game-card');
      setTimeout(() => { box.focus({ preventScroll: true }); box.select(); }, 100);
      toast('Copy was blocked. The text is selected: press Ctrl+C', true);
    });
  }
  function copyNext() {
    if (!B) return;
    const lines = cmds();
    if (next >= lines.length) next = 0;
    const i = next;
    copyText(lines[i], null, () => { next = i + 1; UI.copied = cartSig(); saveUI(); panel(); markNext(); toast(`Line ${i + 1} copied. Paste it into chat and press Enter.`); });
  }
  function startRun(b) {
    if (!DATA) return;
    const key = b.dataset.startrun, row = b.closest('.pl-row'), q = row ? row.querySelector('.pl-qty').value : b.dataset.qty;
    if (cart.some(c => c.key === key)) toast('Already on your shopping list'); else addToCart(key, q);   // twice must not double it
    jump('run-card');
  }
  document.addEventListener('click', e => {
    const hit = s => e.target.closest(s);
    let b;
    if ((b = hit('[data-copyrun]'))) copyRun(b.dataset.copyrun, b);
    else if (hit('[data-copynext]')) copyNext();
    else if ((b = hit('#gm-lines [data-line] [data-copy]')) && B) { next = Number(b.closest('li').dataset.line) + 1; markNext(); }   // gold.js does the copying
    else if ((b = hit('[data-gmshow]'))) { UI.show = b.dataset.gmshow; saveUI(); if (B) game(); }
    else if ((b = hit('[data-startrun]'))) startRun(b);
    else if ((b = hit('[data-jump]'))) jump(b.dataset.jump);
    else if (hit('[data-check-open]')) { back = { hash: location.hash.slice(1) || 'overview', y: window.scrollY }; location.hash = 'checklist'; }
    else if (hit('[data-check-close]')) closeCheck();
    else if ((b = hit('[data-copylink]'))) {
      if (!cart.length) { toast('Put something on the shopping list first', true); return; }
      copyText(location.href.split('#')[0] + '#checklist/' + cart.map(c => encodeURIComponent(c.key) + '*' + c.qty).join(','), b, () => toast('Link copied. Open it on your phone to see this list.'));
    }
  });
  $('gm-text').addEventListener('click', e => e.target.select());
  // Boxes stay open or closed the way you left them (toggle doesn't bubble, so listen on the way down)
  document.addEventListener('toggle', e => {
    const k = e.target.dataset && e.target.dataset.keep;
    if (k && UI.open[k] !== e.target.open) { UI.open[k] = e.target.open; saveUI(); }
  }, true);
  document.querySelectorAll('details[data-keep]').forEach(d => { d.open = UI.open[d.dataset.keep] === true; });

  window.goldRun = draw;
  draw();
  if (!location.hash && UI.check && cart.length) location.replace('#checklist');   // you left the page in checklist mode
  else sync();
})();
