/* Midnight shell: header, layered navigation and the views of the Personal page (index.html#week, #chars, #loot, #mplus).
   Loaded before wow.js / gold.js so the header ids (reset, src, when, lock) exist when they run. */
(function () {
  const NAV = [
    { id: 'week', label: 'This Week', href: 'index.html#week' },
    { id: 'chars', label: 'Characters', href: 'index.html#chars' },
    { id: 'loot', label: 'Loot & Vault', href: 'index.html#loot' },
    { id: 'mplus', label: 'Mythic+', kids: [{ id: 'mplus', label: 'My runs', href: 'index.html#mplus' }, { id: 'teams', label: 'Teams', href: 'teams.html' }] },
    { id: 'friends', label: 'Friends', kids: [{ id: 'guests', label: 'Guests', href: 'guests.html' }, { id: 'blake', label: 'Blake', href: 'blake.html' }] },
    { id: 'gold', label: 'Gold', kids: [{ id: 'gold-plan', label: 'Plan & shopping', href: 'gold.html#plan' }, { id: 'gold-scribe', label: 'Glyphs & Marks', href: 'gold.html#scribe' }, { id: 'gold-mats', label: 'Inks & Pigments', href: 'gold.html#mats' }, { id: 'gold-shuffles', label: 'Shuffles', href: 'gold.html#shuffles' }, { id: 'gold-farming', label: 'Farming', href: 'gold.html#farming' }, { id: 'gold-boe', label: 'BOE Farming', href: 'gold.html#boe' }, { id: 'gold-goldfarms', label: 'Gold Farms', href: 'gold.html#goldfarms' }, { id: 'gold-lockouts', label: 'Weekly Lockouts', href: 'gold.html#lockouts' }, { id: 'gold-crafts', label: 'Other professions', href: 'gold.html#crafts' }, { id: 'gold-crafters', label: 'Crafters', href: 'gold.html#crafters' }] }
  ];
  const body = document.body, page = body.dataset.shell || body.dataset.page;
  const VIEWS = [...new Set([...document.querySelectorAll('section[data-view]')].flatMap(el => el.dataset.view.split(' ')))];
  const curView = () => { const h = location.hash.replace('#', ''); return VIEWS.includes(h) ? h : VIEWS[0]; };
  const active = () => page === 'personal' ? curView() : VIEWS.length ? page + '-' + curView() : page;
  const MOON = '<svg viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="mg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6d98a"/><stop offset="1" stop-color="#b48cff"/></linearGradient></defs><path d="M26 5a15 15 0 1 0 9 26A13 13 0 0 1 26 5z" fill="url(#mg)"/><circle cx="31" cy="10" r="1.4" fill="#f6d98a"/><circle cx="35" cy="17" r=".9" fill="#d9c8ff"/></svg>';

  const hdr = document.getElementById('hdr');
  if (hdr) {
    const sub = hdr.dataset.sub || '';
    hdr.className = 'mn-hdr';
    hdr.innerHTML = `<div class="mn-top">
        <a class="mn-brand" href="index.html#week">${MOON}<span><b>Midnight</b><small>Kona's account dashboard</small></span></a>
        <div class="mn-status"><span id="src" class="src snap">Snapshot</span><span id="when"></span><span class="mn-dot">&middot;</span><span id="reset">${sub}</span></div>
        ${hdr.dataset.nolock ? '' : '<button class="lock" id="lock" type="button">&#128274; View only</button>'}
      </div>
      <nav class="mn-nav" id="mn-nav"></nav><nav class="mn-sub" id="mn-sub"></nav>`;
  }
  function paintNav() {
    const a = active(), nav = document.getElementById('mn-nav'), sub = document.getElementById('mn-sub');
    if (!nav) return;
    const group = NAV.find(n => n.id === a || (n.kids || []).some(k => k.id === a));
    nav.innerHTML = NAV.map(n => `<a href="${n.href || n.kids[0].href}" class="${n === group ? 'on' : ''}">${n.label}</a>`).join('');
    sub.innerHTML = group && group.kids ? group.kids.map(k => `<a href="${k.href}" class="${k.id === a ? 'on' : ''}">${k.label}</a>`).join('') : '';
    sub.style.display = group && group.kids ? '' : 'none';
  }
  function paintViews() {
    if (!VIEWS.length) return;
    const v = curView();
    document.querySelectorAll('section[data-view]').forEach(el => { el.hidden = !el.dataset.view.split(' ').includes(v); });
    body.dataset.mnview = v;
  }
  window.addEventListener('hashchange', () => { paintNav(); paintViews();
    const h = location.hash.slice(1), el = !VIEWS.includes(h) && h && document.getElementById(h);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); else window.scrollTo({ top: 0 }); });
  paintNav(); paintViews();
  window.MN = { go: v => { location.hash = v; } };
})();
