{
  const $ = (x) => document.getElementById(x);
  let data = null, days = 30, sortKey = 'created_at', sortAsc = false;
  try { days = Number(localStorage.getItem('albis-admin-days')) || 30; } catch (e) {}

  const api = async (url, body) => {
    const r = await fetch(url, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || 'Noget gik galt.'); e.status = r.status; throw e; }
    return d;
  };
  const num = (n) => Number(n).toLocaleString('da-DK');
  const date = (s, time) => s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('da-DK', time
    ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', ...(s.slice(0, 4) !== String(new Date().getFullYear()) && { year: 'numeric' }) }) : '–';
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  function show(mode, msg) {
    $('login').hidden = mode !== 'login'; $('app').hidden = mode !== 'app'; $('tools').hidden = mode !== 'app';
    if (msg) $('lerr').textContent = msg;
  }

  async function load() {
    try { data = await api('/api/admin/overview?days=' + days); show('app'); render(); loadInfo(); }
    catch (e) { show('login', e.status === 403 ? 'Denne kode giver kun adgang til kassen. Log ind med ejerkoden.' : ''); }
  }

  function render() {
    for (const b of $('seg').children) b.setAttribute('aria-pressed', Number(b.dataset.d) === days);
    const p = data.period, t = data.totals, label = days === 365 ? 'sidste år' : `sidste ${days} dage`;
    const kpis = [
      ['Kopper købt', p.cups, `${num(t.cups)} i alt`],
      ['Gratis kopper givet', p.free, `${num(t.free)} i alt`],
      ['Nye kunder', p.newCards, `${num(t.cards)} kort i alt`],
      ['Aktive kunder', p.activeCustomers, 'har fået klip eller gratis kop'],
      ['Croissanter for at dele', p.croissants || 0, `${num(t.croissants)} i alt, ${num(t.croissantsUsed)} indløst · ${num(t.referred)} kunder henvist`],
    ];
    $('kpis').innerHTML = '';
    for (const [l, v, s] of kpis) {
      const k = el('div', 'kpi'); k.append(el('div', 'l', l), el('div', 'v', num(v)), el('div', 's', s)); $('kpis').append(k);
    }
    $('chartTitle').textContent = `Kopper pr. dag, ${label}`;
    drawChart();
    renderTable();
    const ul = $('recent'); ul.innerHTML = '';
    if (!data.recent.length) ul.append(el('li', null, 'Ingen aktivitet endnu'));
    for (const e of data.recent) {
      const li = el('li'), what = ({ redeem: 'fik en gratis kop', welcome: 'oprettede et kort', croissant: 'fik en croissant for at dele', croissant_used: 'indløste en croissant' })[e.kind] || `+${e.amount} ${e.amount === 1 ? 'kop' : 'kopper'}`;
      const left = el('span'); left.append(el('b', null, e.name || e.code), ' ' + what);
      li.append(left, el('time', null, date(e.at, true))); ul.append(li);
    }
  }

  function drawChart() {
    const box = $('chart'), W = box.clientWidth, H = box.clientHeight, d = data.daily;
    if (!W) return;
    const m = { l: 32, r: 6, t: 10, b: 26 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    const max = Math.max(4, ...d.map((x) => x.cups + x.free));
    const step = Math.pow(10, Math.floor(Math.log10(max))), nice = Math.ceil(max / step) * step;
    const ticks = [0, nice / 2, nice].filter((v, i, a) => a.indexOf(v) === i && Number.isInteger(v));
    const y = (v) => m.t + ih - (v / nice) * ih, bw = iw / d.length, gap = bw > 6 ? Math.min(4, bw * 0.25) : 0;
    const cupCol = getComputedStyle(document.querySelector('.sw.cup')).backgroundColor;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Kopper pr. dag">`;
    for (const v of ticks) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
    const every = Math.ceil(d.length / Math.max(2, Math.floor(iw / 60)));
    d.forEach((x, i) => {
      const x0 = m.l + i * bw + gap / 2, w = Math.max(1, bw - gap);
      if (x.cups) s += `<rect x="${x0}" y="${y(x.cups)}" width="${w}" height="${y(0) - y(x.cups)}" fill="${cupCol}" rx="${Math.min(3, w / 3)}"><title>${x.date}: ${x.cups} kopper købt</title></rect>`;
      if (x.free) s += `<rect x="${x0}" y="${y(x.cups + x.free)}" width="${w}" height="${y(0) - y(x.free)}" fill="var(--acc)" rx="${Math.min(3, w / 3)}"><title>${x.date}: ${x.free} gratis</title></rect>`;
      if ((d.length - 1 - i) % every === 0) {
        const [, mo, da] = x.date.split('-');
        s += `<text x="${x0 + w / 2}" y="${H - 6}" text-anchor="middle">${Number(da)}/${Number(mo)}</text>`;
      }
    });
    box.innerHTML = s + '</svg>';
  }
  const ro = new ResizeObserver(() => data && drawChart()); ro.observe($('chart'));

  function renderTable() {
    const q = $('q').value.trim().toLowerCase();
    let rows = data.cards.filter((c) => !q || (c.name || '').toLowerCase().includes(q) || c.code.toLowerCase().includes(q));
    rows.sort((a, b) => {
      const x = a[sortKey] ?? '', y = b[sortKey] ?? '';
      const r = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'da');
      return sortAsc ? r : -r;
    });
    for (const th of $('tbl').tHead.rows[0].cells) th.dataset.k === sortKey ? th.setAttribute('aria-sort', sortAsc ? 'ascending' : 'descending') : th.removeAttribute('aria-sort');
    const tb = $('tbl').tBodies[0]; tb.innerHTML = '';
    for (const c of rows.slice(0, 500)) {
      const tr = el('tr', c.stamps >= data.need ? 'ready' : '');
      const n = el('td'); n.append(c.name || 'Uden navn', el('span', 'code', c.code));
      if (c.via) n.append(el('span', 'code', 'via ' + c.via));
      tr.append(n, el('td', null, date(c.created_at)), el('td', 'n', `${c.stamps}/${data.need}`), el('td', 'n', num(c.cups)), el('td', 'n', num(c.redeemed)), el('td', 'n', c.friends ? `${c.friends} / ${c.croissants}` : '–'), el('td', null, c.last_seen ? date(c.last_seen, true) : 'Ikke endnu'), delCell(c));
      tb.append(tr);
    }
    $('count').textContent = rows.length === data.cards.length ? `${num(rows.length)} kunder` : `${num(rows.length)} af ${num(data.cards.length)} kunder`;
  }

  function delCell(c) {
    const td = el('td', 'n'), b = el('button', 'del', 'Slet');
    b.type = 'button'; b.title = `Slet kortet ${c.code}`;
    b.onclick = async () => {
      const who = c.name ? `${c.name} (${c.code})` : `kortet ${c.code}`;
      if (!confirm(`Slet ${who}?\n\nKlip, historik og croissanter forsvinder, og kunden kan ikke længere bruge kortet. Det kan ikke fortrydes.`)) return;
      b.disabled = true;
      try { await api(`/api/admin/cards/${encodeURIComponent(c.code)}/delete`, {}); load(); }
      catch (e) { b.disabled = false; alert(e.message); }
    };
    td.append(b); return td;
  }

  // --- Infoside bag A5-QR'en ---
  let infoDefaults = null, infoLoaded = false;
  async function loadInfo() {
    if (infoLoaded) return;
    try {
      const d = await api('/api/admin/info'); infoLoaded = true; infoDefaults = d.defaults;
      fillInfo(d);
      $('infoUrl').textContent = location.host + '/info';
      $('infoVisits').textContent = `Scannet/åbnet ${num(d.visits.total)} gange i alt, ${num(d.visits.d30)} de sidste 30 dage.`;
    } catch (e) {}
  }
  function fillInfo(d) { $('iTitle').value = d.title; $('iBody').value = d.body; $('iButton').value = d.button; $('iRedirect').value = d.redirect || ''; }
  $('infoForm').addEventListener('submit', async (e) => {
    e.preventDefault(); $('iMsg').className = 'err'; $('iMsg').textContent = '';
    try {
      await api('/api/admin/info', { title: $('iTitle').value, body: $('iBody').value, button: $('iButton').value, redirect: $('iRedirect').value });
      $('iMsg').className = 'err ok'; $('iMsg').textContent = 'Gemt. Siden er opdateret.';
    } catch (err) { $('iMsg').textContent = err.message; }
  });
  $('iReset').onclick = () => { if (infoDefaults) { fillInfo(infoDefaults); $('iMsg').className = 'err'; $('iMsg').textContent = 'Husk at trykke Gem.'; } };

  $('tbl').tHead.addEventListener('click', (e) => {
    const k = e.target.closest('th')?.dataset.k; if (!k) return;
    sortAsc = k === sortKey ? !sortAsc : k === 'name'; sortKey = k; renderTable();
  });
  $('q').addEventListener('input', renderTable);
  $('seg').addEventListener('click', (e) => {
    const d = Number(e.target.dataset.d); if (!d) return;
    days = d; try { localStorage.setItem('albis-admin-days', d); } catch (err) {} load();
  });
  $('login').addEventListener('submit', async (e) => {
    e.preventDefault(); $('lerr').textContent = '';
    try { await api('/api/staff/login', { password: $('pw').value }); $('pw').value = ''; load(); }
    catch (err) { $('lerr').textContent = err.message; }
  });
  $('logout').onclick = async () => { await api('/api/staff/logout', {}).catch(() => {}); show('login'); };
  load();
  setInterval(() => { if (!document.hidden && !$('app').hidden) load(); }, 60000);
}
