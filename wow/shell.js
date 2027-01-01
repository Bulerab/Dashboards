/* Shared shell for every page: brand, live badge, edit lock, weekly reset countdown, page tabs and the views inside a page.
   Loaded before wow.js / gold.js so the header ids they use (reset, src, when, lock) exist when they run.
   The reset countdown is shown once, in the header; this file keeps it ticking. */
(function () {
  const PAGES = [
    { id: 'personal', label: 'Personal', href: 'index.html', views: [['week', 'This Week'], ['chars', 'Characters'], ['loot', 'Loot & Vault'], ['mplus', 'Mythic+ Runs']] },
    { id: 'gold', label: 'Gold', title: 'Gold Making', href: 'gold.html', views: [['overview', 'Overview'], ['plan', 'Plan & Shopping'], ['scribe', 'Glyphs & Marks'], ['mats', 'Inks & Pigments'],
      ['crafts', 'Other Professions'], ['shuffles', 'Shuffles'], ['farming', 'Farming'], ['boe', 'BOE Farming'], ['goldfarms', 'Gold Farms'], ['lockouts', 'Weekly Lockouts'], ['crafters', 'Crafters']] },
    { id: 'teams', label: 'Mythic+ Teams', href: 'teams.html' },
    { id: 'guests', label: 'Guests', href: 'guests.html' },
    { id: 'blake', label: 'Blake', href: 'blake.html' }
  ];
  const body = document.body, pageId = body.dataset.shell || body.dataset.page;
  const page = PAGES.find(p => p.id === pageId) || PAGES[0];
  const SECTIONS = [...document.querySelectorAll('section[data-view]')];
  const VIEWS = [...new Set(SECTIONS.flatMap(el => el.dataset.view.split(' ')))];
  const isCheck = h => VIEWS.includes('plan') && /^checklist(\/|$)/.test(h);   // gold page: the in-game checklist (gold-run.js) sits on top of the plan view
  const curView = () => { const h = location.hash.slice(1); return isCheck(h) ? 'plan' : VIEWS.includes(h) ? h : VIEWS[0]; };
  const amp = s => s.replace(/&/g, '&amp;');
  const MOON = '<svg viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="mg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6d98a"/><stop offset="1" stop-color="#4fbf7f"/></linearGradient></defs><path d="M26 5a15 15 0 1 0 9 26A13 13 0 0 1 26 5z" fill="url(#mg)"/><circle cx="31" cy="10" r="1.4" fill="#f6d98a"/><circle cx="35" cy="17" r=".9" fill="#c6ecd1"/></svg>';

  /* ---------- weekly reset: US realms reset Tuesday 15:00 UTC all year (10 AM Central in summer time, 9 AM in winter) */
  function nextReset() {
    const n = new Date(), r = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), 15));
    while (r.getUTCDay() !== 2 || r <= n) r.setUTCDate(r.getUTCDate() + 1);
    return r;
  }
  const two = n => String(n).padStart(2, '0');
  const resetLabel = () => nextReset().toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' CT';
  function tick() {
    const s = Math.max(0, Math.floor((nextReset() - Date.now()) / 1000));
    const txt = `${Math.floor(s / 86400)}d ${two(Math.floor(s % 86400 / 3600))}h ${two(Math.floor(s % 3600 / 60))}m ${two(s % 60)}s`;
    document.querySelectorAll('[data-countdown]').forEach(el => { el.textContent = txt; });
  }

  /* ---------- header */
  const hdr = document.getElementById('hdr');
  if (hdr) {
    hdr.className = 'mn-hdr';
    hdr.innerHTML = `<a class="skip" href="#main">Skip to content</a>
      <div class="mn-top">
        <a class="mn-brand" href="index.html">${MOON}<span><b>WoW Midnight</b><small><em>${amp(page.title || page.label)}</em> &middot; Kona's hub &middot; Apotheosis, Eldre'Thalas (US)</small></span></a>
        <div class="mn-side"><div class="mn-reset" title="US weekly reset"><span>Weekly reset &middot; ${resetLabel()}</span><b data-countdown role="timer" aria-live="off"></b></div>
          <button class="lock" id="lock" type="button">&#128274; View only</button></div>
      </div>
      <div class="mn-status"><span id="src" class="src snap">Loading</span><span id="when"></span><span id="reset"></span></div>
      <div class="mn-bar"><nav class="mn-nav" aria-label="Pages">${PAGES.map(p => `<a href="${p.href}"${p === page ? ' class="on" aria-current="page"' : ''}>${amp(p.label)}</a>`).join('')}</nav>
        <nav class="mn-sub" id="mn-sub" aria-label="${amp(page.label)} sections" hidden></nav></div>`;
  }

  /* ---------- views inside a page */
  function paint() {
    if (!VIEWS.length) return;
    const v = curView(), sub = document.getElementById('mn-sub');
    SECTIONS.forEach(el => { el.hidden = !el.dataset.view.split(' ').includes(v); });
    if (sub && page.views) {
      sub.hidden = false;
      sub.innerHTML = page.views.map(([id, label]) => `<a href="#${id}"${id === v ? ' class="on" aria-current="true"' : ''}>${amp(label)}</a>`).join('');
      const on = sub.querySelector('.on');   // on a phone, keep the current tab in sight
      if (on) sub.scrollLeft = on.offsetLeft - sub.clientWidth / 2 + on.offsetWidth / 2;
    }
  }
  window.addEventListener('hashchange', () => {
    const h = location.hash.slice(1);
    if (h === 'main') return;   // the skip link, not a view
    paint();
    if (isCheck(h)) return;
    const el = h && !VIEWS.includes(h) && document.getElementById(h);
    if (el) el.scrollIntoView({ block: 'start' }); else window.scrollTo({ top: 0 });
  });

  /* ---------- edit lock on the gold page: same key and button as the other pages (wow.js runs its own there) */
  const KEY = 'wowDashboardEditKey', lock = document.getElementById('lock');
  if (page.id === 'gold' && lock) {
    const get = () => { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
    const draw = () => { const on = !!get(); lock.className = 'lock' + (on ? ' on' : ''); lock.innerHTML = on ? '&#128275; Editing (click to lock)' : '&#128274; View only'; };
    lock.title = 'Unlocks editing on the other pages. Gold recipes and prices are edited on the gold sheet.';
    lock.addEventListener('click', () => {
      try {
        if (get()) localStorage.removeItem(KEY);
        else { const k = prompt('Enter your edit key (the one set in the hub under WoW > Set web page edit key):'); if (k && k.trim()) localStorage.setItem(KEY, k.trim()); }
      } catch (e) { /* storage blocked */ }
      draw();
    });
    draw();
  }

  paint(); tick();
  setInterval(tick, 1000);
})();
