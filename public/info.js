{
  const $ = (x) => document.getElementById(x);
  let saved = null;
  try { saved = localStorage.getItem('albis-card'); } catch (e) {}
  if (saved) { $('mine').href = '/k/' + encodeURIComponent(saved); $('mine').hidden = false; $('go').hidden = true; }
  fetch('/api/info', { cache: 'no-store' }).then((r) => r.json()).then((d) => {
    $('title').textContent = d.title; document.title = d.title;
    $('go').textContent = d.button;
    $('body').innerHTML = '';
    for (const para of String(d.body || '').split(/\n\s*\n/)) {
      if (!para.trim()) continue;
      const p = document.createElement('p');
      para.split('\n').forEach((line, i) => { if (i) p.append(document.createElement('br')); p.append(line); });
      $('body').append(p);
    }
  }).catch(() => {});
}
