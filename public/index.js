{
  const draw = (need, w) => { Cups.render(document.getElementById('preview'), w, need, null); document.getElementById('pc').textContent = w + '/' + need; };
  draw(6, 1);
  fetch('/api/config').then((r) => r.json()).then((c) => { document.getElementById('free').textContent = c.need + 1; document.getElementById('welc').hidden = !c.welcome; draw(c.need, c.welcome); }).catch(() => {});
  let saved = null;
  try { saved = localStorage.getItem('albis-card'); } catch (e) {}
  // Kunder med et kort sendes direkte til det. /?ny=1 viser forsiden alligevel.
  if (saved && !new URLSearchParams(location.search).has('ny')) { location.replace('/k/' + encodeURIComponent(saved)); }
  if (saved) { document.getElementById('existing').hidden = false; document.getElementById('goCard').href = '/k/' + encodeURIComponent(saved); }
  document.getElementById('f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('err');
    try {
      const r = await fetch('/api/cards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: document.getElementById('name').value }) });
      if (!r.ok) throw new Error();
      const { id } = await r.json();
      try { localStorage.setItem('albis-card', id); } catch (e) {}
      location.href = '/k/' + encodeURIComponent(id) + '?ny=1';
    } catch { err.textContent = 'Noget gik galt. Prøv igen.'; }
  });
}
