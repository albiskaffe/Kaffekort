// Fælles tegning af kortets kopper (bruges af kunde- og personaleside)
window.Cups = {
  croissant: '<svg viewBox="0 0 48 32" aria-hidden="true"><path d="M4 22c2-9 10-16 20-16s18 7 20 16c-3 3-7 3-9 1l-3-8-3 10c-3 2-7 2-10 0l-3-10-3 8c-2 2-6 2-9-1z" fill="#d9973b"/><path d="M18 15l3 10M30 15l-3 10M24 7v17" stroke="#a8611c" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>',
  svg: '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M8 14h20v10a9 9 0 0 1-9 9h-2a9 9 0 0 1-9-9z" fill="currentColor"/><path d="M28 17h3a4 4 0 0 1 0 8h-3" fill="none" stroke="currentColor" stroke-width="2.6"/><ellipse cx="18" cy="14" rx="10" ry="2.4" fill="#e6c08f"/></svg>',
  render(el, stamps, need, prev) {
    const total = need + 1;
    el.style.gridTemplateColumns = total <= 7 ? `repeat(${total},minmax(0,1fr))` : '';
    el.innerHTML = Array.from({ length: total }, (_, i) => {
      const on = i < stamps, free = i === total - 1;
      const pop = on && prev != null && i >= prev ? ' pop' : '';
      return `<div class="cup${on ? ' on' : ''}${free ? ' free' : ''}${pop}">${this.svg}${free ? '<span class="lbl">Gratis</span>' : ''}</div>`;
    }).join('');
  },
  message(c) {
    const left = c.need - c.stamps;
    if (c.ready) return 'Din næste varme drik er på huset! Vis kortet ved kassen.';
    if (left === 1) return 'Kun 1 klip mere, så er din næste varme drik på huset.';
    return `${left} klip mere, så er din næste varme drik på huset.`;
  },
  date(s) {
    return new Date(s.replace(' ', 'T') + 'Z').toLocaleDateString('da-DK', { day: 'numeric', month: 'short' });
  },
  history(ul, events, refBy) {
    ul.innerHTML = '';
    if (!events.length) { const li = document.createElement('li'); li.textContent = 'Ingen klip endnu'; ul.append(li); return; }
    for (const e of events) {
      const li = document.createElement('li'), a = document.createElement('span'), t = document.createElement('time');
      a.textContent = ({ redeem: 'Gratis varm drik indløst', welcome: `Velkomstklip (+${e.amount})`, croissant: 'Croissant optjent: en ven købte sin første varme drik', croissant_used: 'Croissant indløst', ref_thanks: `${refBy || 'Din ven'} fik en croissant, fordi du købte din første varme drik` })[e.kind] || `+${e.amount} klip`;
      t.textContent = this.date(e.at);
      li.append(a, t); ul.append(li);
    }
  },
};
