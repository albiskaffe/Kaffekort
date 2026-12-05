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
      const key = [c.stamps, c.redeemed, c.croissants, c.friends, c.events[0]?.at].join('/');
      if (key === last) return;
      const prev = last === null ? null : Number(last.split('/')[0]);
      last = key;
      renderExtras(c);
      Cups.render($('cups'), c.stamps, c.need, prev !== null && c.stamps > prev ? prev : null);
      $('cnt').textContent = `${Math.min(c.stamps, c.need)}/${c.need}`;
      $('msg').textContent = Cups.message(c);
      $('msg').className = 'msg' + (c.ready ? ' ready' : '');
      $('who').textContent = c.name ? `${c.name}${/[sxz]$/i.test(c.name) ? '’' : 's'} kaffekort` : 'Kaffekort';
      $('code').textContent = c.code;
      Cups.history($('hist'), c.events, c.refBy);
      $('earned').textContent = c.redeemed ? `Du har fået ${c.redeemed} ${c.redeemed === 1 ? 'gratis varm drik' : 'gratis varme drikke'}. Medlem siden ${Cups.date(c.created_at)}` : `Medlem siden ${Cups.date(c.created_at)}`;
    } catch { $('msg').textContent = 'Ingen forbindelse. Prøver igen…'; last = null; }
  }
  function renderExtras(c) {
    // Vis vennen i 7 dage, at den der inviterede har fået en croissant
    const th = c.events.find((e) => e.kind === 'ref_thanks');
    const fresh = th && Date.now() - new Date(th.at.replace(' ', 'T') + 'Z') < 7 * 864e5;
    $('thanks').hidden = !fresh;
    if (fresh) { $('thanks').innerHTML = Cups.croissant; const d = document.createElement('div'); d.textContent = `${c.refBy || 'Din ven'} har fået en croissant, fordi du købte din første varme drik. Tak fordi du kom forbi!`; $('thanks').append(d); }
    const t = $('treat');
    t.hidden = !c.croissants;
    if (c.croissants) {
      t.innerHTML = Cups.croissant;
      const d = document.createElement('div'), small = document.createElement('small');
      d.textContent = c.croissants === 1 ? 'Du har en croissant til gode. Vis kortet ved kassen.' : `Du har ${c.croissants} croissanter til gode. Vis kortet ved kassen.`;
      small.textContent = 'Gælder til ' + new Date(c.croissantExpires.replace(' ', 'T') + 'Z').toLocaleDateString('da-DK', { day: 'numeric', month: 'long' });
      d.append(small); t.append(d);
    }
    $('share').hidden = !c.sharing;
    shareUrl = location.origin + '/?ven=' + encodeURIComponent(c.code);
    const parts = [];
    if (c.friends) parts.push(`${c.friends} ${c.friends === 1 ? 'ven har' : 'venner har'} oprettet et kort via dig`);
    if (c.croissantsEarned) parts.push(`du har fået ${c.croissantsEarned} ${c.croissantsEarned === 1 ? 'croissant' : 'croissanter'}`);
    $('shareStats').textContent = parts.length ? parts.join(', ').replace(/^./, (x) => x.toUpperCase()) + '.' : '';
  }
  let shareUrl = '';
  $('shareBtn').onclick = async () => {
    const text = 'Få et kaffekort hos Albi’s. Hver 7. varme drik er på huset.';
    if (navigator.share) { try { await navigator.share({ title: 'Albi’s kaffekort', text, url: shareUrl }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(shareUrl); $('shareMsg').textContent = 'Linket er kopieret: ' + shareUrl; }
    catch { $('shareMsg').textContent = 'Kopiér dit link: ' + shareUrl; }
  };
  load();
  // Opdater mens kortet er åbent, så klippet dukker op med det samme ved kassen
  setInterval(() => { if (!document.hidden) load(); }, 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
}
