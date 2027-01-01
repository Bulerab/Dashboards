/* Gold page overview: WoW Token forecast card.
   Loaded after gold-extras.js, which shares the live token price and the hover box (window.goldShared) and calls
   goldForecast() whenever the token card is redrawn. History, patch dates and the average path around past patches
   come from token-forecast.json. When a patch date moves, change it in that file; nothing here needs editing.
   Days are whole day numbers (days since 1970, UTC), so a date never shifts with the time zone. */
(function () {
  const DAY = 864e5, FILE = 'token-forecast.json';
  const AHEAD = 122;       // days of projection, about four months
  const LOW_WITHIN = 56;   // the low is looked for in the 8 weeks after release
  const NEAR_LOW = 1.01;   // the buying window is every day within 1% of that low
  const STALE = 21;        // days after its last week started that the saved history counts as out of date

  const dayOf = s => { const [y, m, d] = String(s).split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; };
  const today = () => { const n = new Date(); return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / DAY; };   // the viewer's own calendar day
  const fmt = (d, opts) => new Date(d * DAY).toLocaleDateString('en-US', Object.assign({ timeZone: 'UTC' }, opts || { month: 'short', day: 'numeric', year: 'numeric' }));
  const yearOf = d => new Date(d * DAY).getUTCFullYear();
  const fmtRange = (a, b) => (yearOf(a) === yearOf(b) ? fmt(a, { month: 'short', day: 'numeric' }) : fmt(a)) + ' to ' + fmt(b);
  const gold = n => g(Math.round(n / 1000) * 1000);   // projections are rounded: the last digits would mean nothing
  const off = r => { const p = Math.round((r - 1) * 100); return p === 0 ? 'about the same as' : `about ${Math.abs(p)}% ${p < 0 ? 'below' : 'above'}`; };
  const shortPatch = e => String(e.patch).replace(/\.0$/, '');

  let FC = null, tried = 0, loading = false, failed = false, view = null, drawnFor = '', width = 0;
  let range = 'year', showMinor = false, spots = [];

  async function load() {
    if (loading || FC || Date.now() - tried < 6e4) return;
    loading = true; tried = Date.now();
    try {
      const r = await fetch(FILE, { cache: 'no-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const hist = j.history.weekly.map(p => ({ d: dayOf(p[0]), v: Number(p[1]) })).filter(p => p.d > 0 && p.v > 0).sort((a, b) => a.d - b.d);
      const profile = j.model.major.profile.slice().sort((a, b) => a.d - b.d);
      if (!hist.length || !profile.length) throw new Error('no data');
      FC = { hist, profile, past: j.model.major.events || [], sources: j.sources || [],
        events: j.events.map(e => Object.assign({}, e, { d: dayOf(e.date) })).filter(e => e.d > 0).sort((a, b) => a.d - b.d) };
      failed = false;
    } catch (e) { failed = true; }
    loading = false;
    draw();
  }

  /** The profile row for a day relative to release; outside the profile, its nearest end */
  function at(d) {
    const p = FC.profile;
    return p[Math.max(0, Math.min(p.length - 1, d - p[0].d))];
  }

  /** Everything the card shows, worked out from today's date and the newest token price */
  function work() {
    const t = today(), last = FC.hist[FC.hist.length - 1], majors = FC.events.filter(e => e.kind === 'major');
    let live = (window.goldShared && window.goldShared.token()) || null;
    if (live && live[0] / DAY < last.d) live = null;   // a reading kept from an old visit, older than the saved history
    const v = { t, live, price: live ? live[1] : last.v, last, next: null, proj: [] };
    v.fresh = !!live && Date.now() - live[0] <= 2 * DAY;
    v.ref = v.fresh ? "today's price" : 'the last known price';
    // The next patch when it is close enough to project, otherwise the last one until the stretch its low falls in is over
    v.next = majors.find(e => e.d >= t && e.d <= t + AHEAD) || majors.filter(e => e.d < t && t <= e.d + LOW_WITHIN).pop() || null;
    if (!v.next) return v;
    // At least up to the end of the stretch the low is looked for in, so a patch months away isn't cut off at its release
    const rel = v.next.d, k = v.price / at(t - rel).mean, end = Math.min(Math.max(t + AHEAD, rel + LOW_WITHIN), rel + FC.profile[FC.profile.length - 1].d);
    const point = d => { const p = at(d - rel); return { d, v: p.mean * k, lo: p.p25 * k, hi: p.p75 * k, mid: p.median * k }; };
    v.proj.push({ d: t, v: v.price, lo: v.price, hi: v.price, mid: v.price });   // today's price is known, so the band starts from a point
    for (let d = t + 1; d <= end; d++) v.proj.push(point(d));
    // The low is looked for from release day on, even when part of that is already past, so its dates don't move with today
    const after = [];
    for (let d = rel; d <= rel + LOW_WITHIN; d++) after.push(point(d));
    const least = key => after.reduce((a, b) => (b[key] < a[key] ? b : a));
    v.low = least('v'); v.midLow = least('mid'); v.start = after[0];
    v.peak = v.proj.filter(p => p.d <= rel).reduce((a, b) => (b.v > a.v ? b : a), v.proj[0]);   // after release: just today
    let i = after.indexOf(v.low), j = i;
    while (i > 0 && after[i - 1].v <= v.low.v * NEAR_LOW) i--;
    while (j < after.length - 1 && after[j + 1].v <= v.low.v * NEAR_LOW) j++;
    v.from = after[i].d; v.to = after[j].d;
    v.out = t > rel; v.lowAhead = v.low.d >= t;
    return v;
  }

  /* ---------- the two answers */
  function callouts(v) {
    if (!v.next) {
      const lastMajor = FC.events.filter(e => e.kind === 'major' && e.d < v.t).pop(), far = FC.events.find(e => e.kind === 'major' && e.d >= v.t);
      const recent = lastMajor && v.t <= lastMajor.d + AHEAD;
      return `<div class="fc-call"><span>${far ? 'Too early to project' : 'No upcoming patch date is saved'}</span><p>${far
        ? `The next major patch, ${esc(shortPatch(far))}, is dated ${fmt(far.d)}. The projection appears about four months before it.`
        : 'The chart shows past prices only. The projection comes back when the next major patch date is added to the forecast file.'}</p>
        ${recent ? `<p>The eight weeks after patch ${esc(shortPatch(lastMajor))} in which its low was expected ended ${fmt(lastMajor.d + LOW_WITHIN)}.</p>` : ''}</div>`;
    }
    const n = v.next, name = `patch ${esc(shortPatch(n))}${n.name ? ' "' + esc(n.name) + '"' : ''}`, r = x => x / v.price, up = Math.round((r(v.peak.v) - 1) * 100);
    // A date that has gone by but is still marked "announced" may have moved without the file being updated
    const dated = n.status === 'announced' ? `announced for ${fmt(n.d)} (${v.out ? 'not marked as released in the forecast file yet' : 'subject to change'})` : `dated ${fmt(n.d)}`;
    const basis = `<small>Based on ${name}, ${dated}, and the average of ${FC.past.length} past major patches.</small>`;
    return buyCall(v, r, up, basis) + dropCall(v, name, up, basis);
  }

  function buyCall(v, r, up, basis) {
    const when = `<b>${fmtRange(v.from, v.to)}</b>`;
    if (v.t > v.to) {
      const end = v.proj[v.proj.length - 1], rise = Math.round((r(end.v) - 1) * 100);
      return `<div class="fc-call"><span>The projected low window has passed</span>${when}
        <p>That was the projected best time to buy a token with gold. The average path rises afterwards${rise >= 1 ? `, to about ${rise}% above ${v.ref} by ${fmt(end.d)}, so buying sooner is projected to cost less than waiting` : ''}.</p>
        ${basis}</div>`;
    }
    const head = `<div class="fc-call buy"><span>Best time to buy a token with gold</span>${when}`;
    if (v.t >= v.from) {
      return `${head}<p><strong>That window is open now.</strong> The projected low ${v.low.d < v.t ? 'was' : 'is'} around ${fmt(v.low.d)}. The average path stays close to it until about ${fmt(v.to)}, then rises.</p>
        <p>Past patches varied a lot, so treat these dates as a rough guide.</p>${basis}</div>`;
    }
    const wks = Math.round((v.low.d - v.next.d) / 7);
    return `${head}<p>The projected low is about <strong>${gold(v.low.v)}</strong> around ${fmt(v.low.d)}, ${off(r(v.low.v))} ${v.ref} of ${g(Math.round(v.price))}. That is about ${wks} week${wks === 1 ? '' : 's'} after the patch.</p>
        <p>${v.out ? 'Past patches varied a lot, so treat this as a rough guide.' : `The middle half of past cases ran from ${off(r(v.low.lo))} to ${off(r(v.low.hi))} ${v.ref} at that point.`}${up >= 1 ? ` Waiting until just before the patch is projected to cost up to ${up}% more than ${v.ref}.` : ''}</p>
        ${basis}</div>`;
  }

  function dropCall(v, name, up, basis) {
    const d = v.next.d;
    if (v.out) {
      return `<div class="fc-call drop"><span>The drop was expected to start around</span><b>${fmt(d)}</b>
        <p>That is the release date of ${name}. On the average path the price falls from about then until ${fmt(v.low.d)}.</p>
        <p>Selling a token for gold instead? ${v.t < v.low.d ? 'Sell soon, before its gold price falls further, or wait for the recovery.' : 'On the average path its gold price recovers from here, so waiting brings in more.'}</p>
        ${basis}</div>`;
    }
    const until = v.t === d ? '' : ` Until then the price is projected to stay ${up >= 1 ? 'flat or rise slightly' : 'about flat'}.`;
    return `<div class="fc-call drop"><span>Expect prices to start dropping around</span><b>${fmtRange(d, d + 7)}</b>
        <p>Right after ${name} comes out.${until}</p>
        <p>Selling a token for gold instead? Sell before the drop, while its gold price is still high.</p>
        ${basis}</div>`;
  }

  /* ---------- chart */
  const KINDS = { expansion: 'Expansion launch', prepatch: 'Pre-patch', major: 'Major patch', minor: 'Minor patch' };
  /** Each kind has its own shape as well as its own colour */
  function mark(kind, x, y) {
    if (kind === 'major') return `<circle class="fc-m major" cx="${x}" cy="${y}" r="4"/>`;
    if (kind === 'minor') return `<circle class="fc-m minor" cx="${x}" cy="${y}" r="2.5"/>`;
    return `<path class="fc-m ${esc(kind)}" d="M${x} ${y - 5}l5 5l-5 5l-5 -5Z"/>`;
  }
  const label = e => (e.kind === 'prepatch' ? 'Pre-patch' : e.kind === 'expansion' ? e.name.replace(/ launch$/, '').replace(/^The /, '') : shortPatch(e));
  const badge = (n, x, y) => `<g class="fc-n n${n}"><circle cx="${x}" cy="${y}" r="8"/><text x="${x}" y="${y + 4}">${n}</text></g>`;

  function xTicks(x0, x1, plot) {
    const out = [], months = (x1 - x0) / 30.4, every = [1, 2, 3, 6, 12, 24].find(n => months / n * 44 <= plot) || 24, s = new Date(x0 * DAY);
    for (let i = s.getUTCFullYear() * 12 + s.getUTCMonth(); ; i++) {
      const d = Date.UTC(Math.floor(i / 12), i % 12, 1) / DAY;
      if (d > x1) return out;
      if (d >= x0 && i % every === 0) out.push({ d, text: i % 12 === 0 ? String(Math.floor(i / 12)) : fmt(d, { month: 'short' }) });
    }
  }

  function chart() {
    const box = $('fc-chart'), v = view, W = Math.round(box.clientWidth);
    width = W;
    if (!v || !W) return;   // the Overview tab is hidden: width 0 makes fit() draw it again when it is shown
    const H = W < 560 ? 290 : 330, L = 42, R = 10, T = 46, B = 24, n = v.next;
    const x1 = n ? v.proj[v.proj.length - 1].d : v.t + 14, x0 = range === 'all' ? FC.hist[0].d : Math.min(v.t, v.last.d) - 365;
    const hist = FC.hist.filter(p => p.d >= x0 && p.d <= v.t).map(p => ({ d: p.d, v: p.v, week: true }));
    if (v.fresh && v.t - v.last.d <= STALE) hist.push({ d: v.t, v: v.price });   // join up to now unless the saved history is old
    const vals = hist.map(p => p.v).concat(v.price, v.proj.flatMap(p => [p.lo, p.hi, p.v]));
    const min = Math.min(...vals), max = Math.max(...vals), step = [1e4, 2e4, 5e4, 1e5, 2e5, 5e5].find(s => (max - min) / s <= 5) || 1e6;
    const y0 = Math.floor(min / step) * step, y1 = Math.max(Math.ceil(max / step) * step, y0 + step);
    const X = d => Math.round((L + (d - x0) / (x1 - x0) * (W - L - R)) * 10) / 10, Y = p => Math.round((T + (y1 - p) / (y1 - y0) * (H - T - B)) * 10) / 10;
    const line = (list, key) => list.map((p, i) => (i ? 'L' : 'M') + X(p.d) + ' ' + Y(p[key])).join('');

    let grid = '';
    for (let p = y0; p <= y1; p += step) grid += `<line class="fc-g" x1="${L}" x2="${W - R}" y1="${Y(p)}" y2="${Y(p)}"/><text class="fc-t" x="${L - 6}" y="${Y(p) + 4}" text-anchor="end">${Math.round(p / 1000)}K</text>`;
    xTicks(x0, x1, W - L - R).forEach(k => { const x = X(k.d); if (x > L + 8 && x < W - R - 12) grid += `<text class="fc-t" x="${x}" y="${H - 7}" text-anchor="middle">${k.text}</text>`; });

    // Patch markers. Names go on one row, most important first; one that would overlap is left to the hover text and table.
    const evs = FC.events.filter(e => e.d >= x0 && e.d <= x1 && (e.kind !== 'minor' || showMinor)), taken = [];
    const name = (text, x, y, cls) => {
      const w = text.length * 6.4, a = Math.max(L, Math.min(x - w / 2, W - R - w));
      if (y > 20) { if (taken.some(k => a < k[1] + 6 && a + w > k[0] - 6)) return ''; taken.push([a, a + w]); }
      return `<text class="fc-t ${cls || ''}" x="${Math.round(a + w / 2)}" y="${y}" text-anchor="middle">${esc(text)}</text>`;
    };
    let marks = evs.map(e => `<line class="fc-v ${esc(e.kind)}" x1="${X(e.d)}" x2="${X(e.d)}" y1="${T - 5}" y2="${H - B}"/>${mark(e.kind, X(e.d), T - 10)}`).join('');
    if (n) marks += name(`${shortPatch(n)}: ${fmt(n.d)}${n.status === 'announced' && !v.out ? ' (may change)' : ''}`, X(n.d), 12, 'strong');
    marks += `<line class="fc-now" x1="${X(v.t)}" x2="${X(v.t)}" y1="${T - 12}" y2="${H - B}"/>` + name('Today', X(v.t), 27, 'strong');
    ['expansion', 'major', 'prepatch'].forEach(k => evs.filter(e => e.kind === k && e !== n).reverse().forEach(e => { marks += name(label(e), X(e.d), 27); }));

    let future = '';
    if (n) {
      future = `<path class="fc-band" d="${line(v.proj, 'hi')}${v.proj.slice().reverse().map(p => 'L' + X(p.d) + ' ' + Y(p.lo)).join('')}Z"/><path class="fc-p" d="${line(v.proj, 'v')}"/>`;
      // After release, 1 sits at the top of the patch's own line: the projection has no point there any more
      future += v.out ? badge(1, X(v.start.d), T + 9) : `<circle class="fc-d" cx="${X(v.start.d)}" cy="${Y(v.start.v)}" r="4"/>` + badge(1, X(v.start.d), Math.max(T + 9, Y(v.start.v) - 17));
      if (v.lowAhead) future += `<circle class="fc-d" cx="${X(v.low.d)}" cy="${Y(v.low.v)}" r="4"/>` + badge(2, X(v.low.d), Math.min(H - B - 9, Y(v.low.v) + 17));
    }
    const say = `US WoW Token price by week since ${fmt(x0)}.` + (n ? ` Projected from ${fmt(v.t)}: ${v.out ? 'the drop was expected to start' : 'starts to drop'} around ${fmt(v.start.d)}, ${
      v.lowAhead ? `lowest around ${fmt(v.low.d)} at about ${gold(v.low.v)}` : `the projected low was around ${fmt(v.low.d)}`}.` : '');
    box.innerHTML = `<svg class="fc-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(say)}">${grid}${marks}
      ${hist.length ? `<path class="l-p" d="${line(hist, 'v')}"/>` : ''}${future}
      <circle class="l-e" cx="${X(v.t)}" cy="${Y(v.price)}" r="4"/><g class="cross"><line y1="${T}" y2="${H - B}"/><circle r="4"/></g></svg>`;
    spots = hist.filter(p => p.week).concat({ d: v.t, v: v.price, now: true }, v.proj.slice(1)).map(p => Object.assign({ x: X(p.d), y: Y(p.v) }, p));
  }

  function hover(e) {
    const svg = e.target.closest('.fc-svg');
    if (!svg || !spots.length) return;
    e.stopPropagation();   // the page's own hover handler would hide the box again
    document.querySelectorAll('.cross.on').forEach(c => c.classList.remove('on'));
    const x = e.clientX - svg.getBoundingClientRect().left, p = spots.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a)), c = svg.querySelector('.cross');
    c.classList.add('on');
    c.querySelector('line').setAttribute('x1', p.x); c.querySelector('line').setAttribute('x2', p.x);
    c.querySelector('circle').setAttribute('cx', p.x); c.querySelector('circle').setAttribute('cy', p.y);
    const past = p.week || p.now, to = p.week ? p.d + 6 : p.d;
    const evs = FC.events.filter(k => (k.kind !== 'minor' || showMinor) && k.d >= p.d && k.d <= to);
    const text = p.week ? `<b>${g(p.v)}</b> average<br>Week of ${fmt(p.d)}` : p.now ? `<b>${g(Math.round(p.v))}</b> ${view.fresh ? 'latest price' : view.live ? 'last known price, from ' + liveDate(view) : 'last saved weekly price, week of ' + fmt(view.last.d)}<br>${fmt(p.d)}`
      : `<b>${gold(p.v)}</b> projected<br>${fmt(p.d)}<br>Middle half of past cases: ${gold(p.lo)} to ${gold(p.hi)}`;
    window.goldShared.tip(text + evs.map(k => `<br>${esc(k.name)}${past ? '' : ' (' + esc(k.status) + ')'}: ${fmt(k.d)}`).join(''), e.clientX, e.clientY);
  }

  function legend(v) {
    const key = (svg, text) => `<span><svg width="22" height="14" aria-hidden="true">${svg}</svg>${text}</span>`;
    const kinds = ['expansion', 'prepatch', 'major'].concat(showMinor ? 'minor' : []);
    return key('<path class="l-p" d="M1 7H21"/>', 'Weekly price')
      + (v.next ? key('<path class="fc-p" d="M1 7H21"/>', 'Projected (average)') + key('<rect class="fc-band" width="22" height="14" rx="2"/>', 'Middle half of past cases') : '')
      + kinds.map(k => key(mark(k, 11, 7), KINDS[k])).join('')
      + (v.next ? key(badge(1, 11, 7).replace('r="8"', 'r="7"'), `${v.out ? 'Drop expected from' : 'Starts to drop'}, ${fmt(v.start.d)}`) : '')
      + (v.next && v.lowAhead ? key(badge(2, 11, 7).replace('r="8"', 'r="7"'), `Projected low, ${fmt(v.low.d)}`) : '');
  }

  function tables(v) {
    const isStart = p => p.d === v.start.d, isLow = p => p.d === v.low.d;   // either may already be past, and then has no row
    const rows = v.proj.filter((p, i) => i % 7 === 0 || isStart(p) || isLow(p));
    const proj = rows.length ? `<table><thead><tr><th>Date</th><th class="num">Projected</th><th class="num">Middle half of past cases</th></tr></thead><tbody>${rows.map(p =>
      `<tr><td>${fmt(p.d)}${p.d === v.t ? ' (today)' : isStart(p) ? ' (patch)' : isLow(p) ? ' (low)' : ''}</td><td class="num">${gold(p.v)}</td><td class="num">${p.d === v.t ? '' : gold(p.lo) + ' to ' + gold(p.hi)}</td></tr>`).join('')}</tbody></table>` : '';
    const evs = FC.events.filter(e => e.kind !== 'minor' || showMinor).slice().reverse();
    return proj + `<table><thead><tr><th>Release</th><th>Kind</th><th>Date</th></tr></thead><tbody>${evs.map(e =>
      `<tr><td>${esc(e.name)}${e.kind === 'major' ? ' (' + esc(shortPatch(e)) + ')' : ''}</td><td>${KINDS[e.kind] || esc(e.kind)}</td><td>${fmt(e.d)}${e.status === 'announced' ? (e.d >= v.t ? ', subject to change' : ', as announced') : ''}</td></tr>`).join('')}</tbody></table>`;
  }

  const liveDate = v => new Date(v.live[0]).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  function priceNote(v) {
    const old = v.t - v.last.d > STALE, rough = v.next ? ' The projected gold amounts are rough until a newer price loads.' : '';
    if (!v.live) return `No live price yet, so this uses the last saved weekly price (week of ${fmt(v.last.d)}).${old ? rough : ''}`;
    if (!v.fresh) return `The newest price on hand is from ${liveDate(v)}.${rough}`;
    return old ? `The saved weekly prices stop at the week of ${fmt(v.last.d)}, so the chart has a gap between then and today. The projection uses the latest price.` : '';
  }

  function draw() {
    if (!FC) {
      $('fc-msg').textContent = failed ? 'The forecast could not be loaded. The rest of the page still works; this tries again in a few minutes.' : 'Loading the forecast…';
      return;
    }
    try {   // nothing here may throw: the token card's own drawing calls this
      const v = work(), sig = [v.t, v.price, v.live && v.live[0], v.fresh, range, showMinor].join('|');
      if (sig === drawnFor) return;
      view = v;
      $('fc-calls').innerHTML = callouts(v);
      const note = priceNote(v); $('fc-note').textContent = note; $('fc-note').hidden = !note;
      $('fc-legend').innerHTML = legend(v);
      $('fc-table').innerHTML = tables(v);
      $('fc-mid').textContent = !v.next ? '' : 'The average hides a wide spread. ' + (v.out
        ? `The average path is lowest around ${fmt(v.low.d)}; the middle past case was lowest around ${fmt(v.midLow.d)}.`
        : `At the projected low on ${fmt(v.low.d)}, the middle past case was ${off(v.low.mid / v.price)} ${v.ref}; it reached its own low around ${fmt(v.midLow.d)}, ${off(v.midLow.mid / v.price)} ${v.ref}.`);
      $('fc-src').innerHTML = FC.sources.filter(s => /^https:\/\//.test(s.url)).map(s => `<li><a class="item" href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.what)}</a></li>`).join('');
      document.querySelectorAll('[data-fcrange]').forEach(b => { const on = b.dataset.fcrange === range; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      $('fc-minor').classList.toggle('on', showMinor); $('fc-minor').setAttribute('aria-pressed', showMinor);
      $('fc-msg').hidden = true; $('fc-body').hidden = false;   // shown before drawing: the chart needs its real width
      chart();
      drawnFor = sig;
    } catch (e) {
      drawnFor = '';
      $('fc-body').hidden = true; $('fc-msg').hidden = false;
      $('fc-msg').textContent = 'The forecast could not be drawn from the saved data. The rest of the page still works.';
    }
  }

  $('fc-body').addEventListener('click', e => {
    const r = e.target.closest('[data-fcrange]');
    if (r) range = r.dataset.fcrange; else if (e.target.closest('#fc-minor')) showMinor = !showMinor; else return;
    draw();
  });
  $('fc-chart').addEventListener('mousemove', hover);
  // Redraw at the real pixel width, so text keeps its size on a phone. Also fires when the Overview tab is opened.
  const fit = () => requestAnimationFrame(() => { if (Math.round($('fc-chart').clientWidth) !== width) chart(); });
  if (window.ResizeObserver) new ResizeObserver(fit).observe($('fc-chart')); else window.addEventListener('resize', fit);

  window.goldForecast = () => { load(); draw(); };
  window.goldForecast();
})();
