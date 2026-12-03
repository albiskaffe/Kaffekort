{
  const id = decodeURIComponent(location.pathname.split('/').pop());
  try { localStorage.setItem('albis-card', id); } catch (e) {}
  if (new URLSearchParams(location.search).has('ny')) document.getElementById('new').hidden = false;
  const $ = (x) => document.getElementById(x);
  $('qr').src = '/api/cards/' + encodeURIComponent(id) + '/qr.svg';
  let last = null;
  async function load() {
    try {
      const r = await fetch('/api/cards/' + encodeURIComponent(id), { cache: 'no-store' });
      if (r.status === 404) { try { localStorage.removeItem('albis-card'); } catch (e) {} $('msg').innerHTML = 'Kortet findes ikke. <a href="/" style="color:inherit">Opret et nyt kort</a>.'; return; }
      const c = await r.json();
      const key = c.stamps + '/' + c.redeemed;
      if (key === last) return;
      const prev = last === null ? null : Number(last.split('/')[0]);
      last = key;
      Cups.render($('cups'), c.stamps, c.need, prev !== null && c.stamps > prev ? prev : null);
      $('cnt').textContent = `${Math.min(c.stamps, c.need)}/${c.need}`;
      $('msg').textContent = Cups.message(c);
      $('msg').className = 'msg' + (c.ready ? ' ready' : '');
      $('who').textContent = c.name ? `${c.name}s kaffeklippekort` : 'Kaffeklippekort';
      $('code').textContent = c.code;
      Cups.history($('hist'), c.events);
      $('earned').textContent = c.redeemed ? `Du har fået ${c.redeemed} gratis ${c.redeemed === 1 ? 'kop' : 'kopper'}. Medlem siden ${Cups.date(c.created_at)}` : `Medlem siden ${Cups.date(c.created_at)}`;
    } catch { $('msg').textContent = 'Ingen forbindelse. Prøver igen…'; last = null; }
  }
  load();
  // Opdater mens kortet er åbent, så klippet dukker op med det samme ved kassen
  setInterval(() => { if (!document.hidden) load(); }, 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
}
