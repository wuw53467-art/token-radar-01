// Token Launch Radar page: renders window.RADAR (written by main.ts into
// ../data.js) with no network. Board, filters, sorting, detail drawer with
// the full model breakdown and farm plan, peer table, live-token evidence.
(function () {
  'use strict';
  var R = window.RADAR;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  function money(v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(v);
  }
  function pct(v) {
    if (v == null) return '<span class="flat">n/a</span>';
    var cls = v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat';
    return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  }
  function ageText(days) {
    if (days == null) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    if (days >= 30) return Math.round(days / 30) + 'mo';
    return days + 'd';
  }
  var TIER_LABEL = { watchlist: 'Watchlist floor', 'above-floor': 'Above-floor find', early: 'Early radar' };

  // ---- header, stats, model ---------------------------------------------
  $('meta').innerHTML =
    'Snapshot <b>' + esc(R.as_of) + '</b> · sealed DefiLlama data<br>' +
    'Model <b>' + esc(R.model_version) + '</b> · watchlist floor ' + money(R.floor_usd);
  var c = R.counts;
  var stats = [
    [c.board, 'pre-token protocols ranked', true],
    [c.watchlist + ' / ' + c.watchlist, 'watchlist floor covered', false],
    [c.above_floor, 'above-floor finds off the watchlist', false],
    [c.early, 'early radar rows below the floor', false],
    [c.live_total, 'live tokens used as pricing evidence', false],
    [c.set_aside, 'wrapped / staked / bridged set aside', false],
  ];
  $('stats').innerHTML = stats.map(function (s) {
    return '<div class="stat' + (s[2] ? ' hot' : '') + '"><div class="v">' + s[0] + '</div><div class="k">' + s[1] + '</div></div>';
  }).join('');
  $('formula').textContent =
    'implied value = TVL x peer multiple (category median mcap/TVL) x size decay x growth x maturity x chain breadth';
  $('peers').innerHTML =
    '<table><thead><tr><th>Category</th><th>Live peers</th><th>Median mcap/TVL</th><th>Multiple used</th></tr></thead><tbody>' +
    R.peers.map(function (p) {
      return '<tr><td>' + esc(p.category) + '</td><td>' + p.live_peers + '</td><td>' +
        p.median_multiple.toFixed(3) + 'x</td><td>' + p.used_multiple.toFixed(3) + 'x</td></tr>';
    }).join('') +
    '</tbody></table><p class="note" style="color:var(--muted);font-size:13px;margin-top:8px">Global median across live protocols: ' +
    R.global_peer_median.toFixed(3) + 'x. Thin categories are shrunk toward it; the used multiple is clamped to 0.04x-0.55x.</p>';

  // ---- controls ----------------------------------------------------------
  var state = { tier: 'all', q: '', cat: '', chain: '', sort: 'rank' };
  function fillSelect(el, values, allLabel) {
    el.innerHTML = '<option value="">' + allLabel + '</option>' + values.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
    }).join('');
  }
  var cats = [], chains = [];
  R.rows.forEach(function (r) {
    if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
    r.chains.forEach(function (ch) { if (chains.indexOf(ch) < 0) chains.push(ch); });
  });
  fillSelect($('cat'), cats.sort(), 'All categories');
  fillSelect($('chain'), chains.sort(), 'All chains');

  var maxVal = R.rows.length ? R.rows[0].implied_value_usd : 1;
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = R.rows.filter(function (r) {
      if (state.tier !== 'all' && r.tier !== state.tier) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = {
      rank: function (r) { return r.rank; },
      tvl: function (r) { return -r.tvl_usd; },
      growth: function (r) { return -(r.change_7d == null ? -999 : r.change_7d); },
      age: function (r) { return -(r.age_days == null ? -1 : r.age_days); },
      multiple: function (r) { return -r.implied_multiple; },
    }[state.sort];
    return rows.sort(function (a, b) { return key(a) - key(b) || a.rank - b.rank; });
  }

  function render() {
    var rows = visibleRows();
    $('count').textContent = rows.length + ' of ' + R.rows.length + ' shown';
    $('empty').hidden = rows.length > 0;
    $('rows').innerHTML = rows.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (r.rank <= 3 ? ' class="top3"' : '') + '>' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td><div class="pname">' + esc(r.name) + '</div><div class="slug">' + esc(r.slug) +
        ' · <span class="tier ' + r.tier + '">' + TIER_LABEL[r.tier] + '</span></div></td>' +
        '<td><span class="chip">' + esc(r.category || 'Uncategorised') + '</span></td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + ageText(r.age_days) + '</td>' +
        '<td class="num"><span class="val">' + money(r.implied_value_usd) + '</span><div class="mult">' +
        r.implied_multiple.toFixed(2) + 'x TVL</div></td>' +
        '<td class="barcell"><div class="bar"><i style="width:' +
        Math.max(1.5, (Math.log10(r.implied_value_usd) / Math.log10(maxVal)) * 100).toFixed(1) + '%"></i></div></td></tr>';
    }).join('');
    Array.prototype.forEach.call($('rows').querySelectorAll('tr'), function (tr) {
      tr.addEventListener('click', function () { openDetail(tr.getAttribute('data-slug')); });
    });
  }

  // ---- detail drawer ------------------------------------------------------
  function why(r) {
    var m = r.model;
    var bits = [];
    bits.push(r.name + ' records no token in the snapshot and holds ' + money(r.tvl_usd) + ' of TVL across ' +
      r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains') + '.');
    bits.push('Live ' + (r.category || 'uncategorised') + ' peers trade at a ' + m.peer_multiple.toFixed(2) +
      'x mcap/TVL multiple (' + m.peer_live_count + ' peers), and the size decay of ' + m.size_decay.toFixed(2) +
      ' keeps a protocol this large from being priced like a small one.');
    if (r.change_7d != null) bits.push('TVL moved ' + (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) +
      '% in seven days, a growth multiplier of ' + m.growth_multiplier.toFixed(2) + '.');
    bits.push(r.age_days == null
      ? 'DefiLlama gives no listing date, so maturity uses the neutral 365-day assumption.'
      : 'It has run ' + ageText(r.age_days) + ' with no token recorded, a maturity multiplier of ' + m.maturity_multiplier.toFixed(2) + '.');
    if (r.tier === 'above-floor') bits.push('It sits above the ' + money(R.floor_usd) + ' watchlist floor but off the watchlist itself — exactly the kind of row a radar should surface rather than hide.');
    if (r.tier === 'early') bits.push('It is below the watchlist floor: an early row, ranked on the same model so it can be compared with the giants.');
    return bits.join(' ');
  }

  function openDetail(slug) {
    var r = null;
    R.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    var m = r.model;
    $('detail').innerHTML =
      '<div class="tier ' + r.tier + '">' + TIER_LABEL[r.tier] + ' · rank #' + r.rank + ' of ' + R.rows.length + '</div>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<div class="slug">' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) + '</div>' +
      '<div class="big">' + money(r.implied_value_usd) + '</div>' +
      '<div style="color:var(--muted)">implied launch value · ' + r.implied_multiple.toFixed(2) + 'x TVL</div>' +
      '<div class="grid">' +
      cell('TVL', money(r.tvl_usd)) + cell('7d TVL change', r.change_7d == null ? 'n/a' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') +
      cell('Listed by DefiLlama', r.listed_at || 'unknown') + cell('Time without token', ageText(r.age_days)) +
      cell('Chains', String(r.chains.length)) + cell('Token recorded', 'none (pre-token)') +
      '</div>' +
      '<h3>Model breakdown</h3><table>' +
      row('Peer multiple (' + (r.category || 'global') + ', ' + m.peer_live_count + ' live peers)', m.peer_multiple.toFixed(3) + 'x') +
      row('Size decay at ' + money(r.tvl_usd) + ' TVL', m.size_decay.toFixed(3) + 'x') +
      row('Growth multiplier (' + (m.growth_pct > 0 ? '+' : '') + m.growth_pct.toFixed(1) + '% clamped)', m.growth_multiplier.toFixed(3) + 'x') +
      row('Maturity multiplier (' + ageText(r.age_days) + ')', m.maturity_multiplier.toFixed(3) + 'x') +
      row('Chain breadth multiplier', m.breadth_multiplier.toFixed(3) + 'x') +
      row('Implied value', money(r.implied_value_usd)) +
      '</table>' +
      '<p class="why">' + esc(why(r)) + '</p>' +
      '<h3 style="margin-top:18px">Farm plan — ' + r.farm_steps.length + ' steps</h3><ol>' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    $('scrim').hidden = false;
    $('drawer').hidden = false;
    $('drawer').scrollTop = 0;
    function cell(k, v) { return '<div class="cell"><div class="k">' + k + '</div><div class="v">' + esc(v) + '</div></div>'; }
    function row(k, v) { return '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>'; }
  }
  function closeDetail() { $('scrim').hidden = true; $('drawer').hidden = true; }
  $('close').addEventListener('click', closeDetail);
  $('scrim').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });

  // ---- live evidence + footer --------------------------------------------
  $('livenote').textContent =
    'The ' + c.live_shown + ' largest live-token protocols by market cap, of ' + c.live_total +
    ' in the snapshot. They are not ranked and not farm targets here; their mcap/TVL multiples are the evidence the model prices pre-token rows with.';
  $('live').innerHTML = R.live.map(function (p) {
    return '<div class="livecard"><span class="n">' + esc(p.name) + '</span> <span class="s">' + esc(p.symbol || '') + '</span>' +
      '<div class="d">' + esc(p.category || 'Uncategorised') + ' · mcap ' + money(p.mcap_usd) + ' · TVL ' + money(p.tvl_usd) +
      ' · <b>' + p.multiple.toFixed(2) + 'x</b></div></div>';
  }).join('');
  $('foot').textContent = 'Data: ' + R.source + '. Board: ' + c.board + ' rows from ' + c.protocols +
    ' snapshot protocols; every watchlist slug is ranked, and rank is by implied value, highest first.';

  // ---- wiring + hash state (shareable views, used for screenshots) -------
  Array.prototype.forEach.call(document.querySelectorAll('.seg button'), function (b) {
    b.addEventListener('click', function () {
      state.tier = b.getAttribute('data-tier');
      Array.prototype.forEach.call(document.querySelectorAll('.seg button'), function (x) {
        x.classList.toggle('on', x === b);
      });
      render();
    });
  });
  $('q').addEventListener('input', function () { state.q = $('q').value; render(); });
  $('cat').addEventListener('change', function () { state.cat = $('cat').value; render(); });
  $('chain').addEventListener('change', function () { state.chain = $('chain').value; render(); });
  $('sort').addEventListener('change', function () { state.sort = $('sort').value; render(); });

  function applyHash() {
    var h = {};
    location.hash.replace(/^#/, '').split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) h[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
    });
    if (h.tier) {
      state.tier = h.tier;
      Array.prototype.forEach.call(document.querySelectorAll('.seg button'), function (x) {
        x.classList.toggle('on', x.getAttribute('data-tier') === h.tier);
      });
    }
    if (h.cat) { state.cat = h.cat; $('cat').value = h.cat; }
    if (h.chain) { state.chain = h.chain; $('chain').value = h.chain; }
    if (h.q) { state.q = h.q; $('q').value = h.q; }
    if (h.sort) { state.sort = h.sort; $('sort').value = h.sort; }
    render();
    if (h.detail) openDetail(h.detail);
  }
  window.addEventListener('hashchange', applyHash);
  applyHash();
})();
