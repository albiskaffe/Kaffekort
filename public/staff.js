{
  const $ = (x) => document.getElementById(x);
  let current = null, stream = null, scanning = false;

  const api = async (url, body) => {
    const r = await fetch(url, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && !url.endsWith('/login')) { show(false); }
    if (!r.ok) throw new Error(data.error || 'Noget gik galt.');
    return data;
  };

  function show(staff) { $('login').hidden = staff; $('app').hidden = !staff; if (staff) stats(); }
  async function stats() {
    try {
      const s = await api('/api/staff/stats');
      $('stats').innerHTML = '';
      for (const [n, t] of [[s.stamps_today, 'klip i dag'], [s.redeemed_today, 'gratis kopper i dag'], [s.cards, 'kort i alt']]) {
        const span = document.createElement('span'), b = document.createElement('b');
        b.textContent = n; span.append(b, ' ' + t); $('stats').append(span);
      }
    } catch {}
  }

  function renderCard(c, prev) {
    current = c;
    $('cardPanel').hidden = false;
    $('cname').textContent = c.name || 'Albi’s';
    $('ccode').textContent = 'Kode ' + c.code;
    $('cnt').textContent = `${Math.min(c.stamps, c.need)}/${c.need}`;
    Cups.render($('cups'), c.stamps, c.need, prev);
    $('msg').textContent = c.ready ? 'Kortet er fuldt: kunden får en gratis kop.' : `${c.need - c.stamps} klip til gratis kop.`;
    $('msg').className = 'msg' + (c.ready ? ' ready' : '');
    $('stampBox').hidden = c.ready;
    $('redeem').hidden = !c.ready;
    $('croissantBox').hidden = !c.croissants;
    if (c.croissants) {
      $('ctext').innerHTML = Cups.croissant;
      const d = document.createElement('div');
      d.textContent = c.croissants === 1 ? 'Kunden har 1 croissant til gode for at dele.' : `Kunden har ${c.croissants} croissanter til gode for at dele.`;
      $('ctext').append(d);
    }
    const room = c.need - c.stamps;
    $('amt').innerHTML = '';
    for (let n = 1; n <= 4; n++) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn'; b.textContent = '+' + n; b.disabled = n > room;
      b.onclick = () => act('stamp', n);
      $('amt').append(b);
    }
    $('cardPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function find(code) {
    $('ferr').textContent = ''; $('aerr').textContent = '';
    try { renderCard(await api('/api/staff/cards/' + encodeURIComponent(code)), null); }
    catch (e) { $('ferr').textContent = e.message; }
  }

  let busy = false;
  async function act(kind, amount) {
    if (!current || busy) return;
    busy = true; $('aerr').textContent = ''; $('aerr').className = 'err';
    const prev = current.stamps;
    try {
      const c = await api(`/api/staff/cards/${current.code}/${kind}`, kind === 'stamp' ? { amount } : {});
      renderCard(c, kind === 'stamp' ? prev : null);
      $('aerr').className = 'err ok';
      $('aerr').textContent = kind === 'stamp' ? `${amount} klip givet.` : kind === 'croissant' ? 'Croissant givet.' : 'Gratis kop indløst. Kortet starter forfra.';
      if (c.referral) $('aerr').textContent += c.referral.rewarded ? ` Ny kunde via ${c.referral.by}, som har fået en croissant.` : ` Ny kunde via ${c.referral.by} (har allerede fået månedens croissanter).`;
      stats();
    } catch (e) { $('aerr').textContent = e.message; }
    busy = false;
  }

  // --- QR-scanner med kameraet ---
  async function startScan() {
    if (scanning) return stopScan();
    $('ferr').textContent = '';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    } catch { $('ferr').textContent = 'Kunne ikke åbne kameraet. Tast koden i stedet.'; return; }
    const v = $('video'); v.srcObject = stream; v.hidden = false; await v.play();
    scanning = true; $('scan').textContent = 'Stop scanning';
    const cv = document.createElement('canvas'), ctx = cv.getContext('2d', { willReadFrequently: true });
    const tick = () => {
      if (!scanning) return;
      if (v.readyState >= 2) {
        cv.width = v.videoWidth; cv.height = v.videoHeight;
        ctx.drawImage(v, 0, 0);
        const hit = jsQR(ctx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
        if (hit && /^ALBIS:[A-Z0-9]{6}$/.test(hit.data)) { stopScan(); find(hit.data.slice(6)); return; }
      }
      requestAnimationFrame(tick);
    };
    tick();
  }
  function stopScan() {
    scanning = false; $('scan').textContent = 'Scan QR-kode'; $('video').hidden = true;
    if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null;
  }

  $('scan').onclick = startScan;
  $('manual').addEventListener('submit', (e) => { e.preventDefault(); find($('code').value.trim()); });
  $('redeem').onclick = () => act('redeem');
  $('giveCroissant').onclick = () => act('croissant');
  $('done').onclick = () => { current = null; $('cardPanel').hidden = true; $('code').value = ''; $('aerr').textContent = ''; window.scrollTo({ top: 0, behavior: 'smooth' }); };
  $('login').addEventListener('submit', async (e) => {
    e.preventDefault(); $('lerr').textContent = '';
    try { const r = await api('/api/staff/login', { password: $('pw').value }); $('pw').value = ''; $('adminLink').hidden = r.role !== 'admin'; show(true); }
    catch (err) { $('lerr').textContent = err.message; }
  });
  $('logout').onclick = async () => { await api('/api/staff/logout', {}).catch(() => {}); stopScan(); show(false); };

  api('/api/staff/me').then((r) => { $('adminLink').hidden = r.role !== 'admin'; show(r.staff); }).catch(() => show(false));
}
