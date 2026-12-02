{
  let saved = null;
  try { saved = localStorage.getItem('albis-card'); } catch (e) {}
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
