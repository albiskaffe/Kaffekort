// Fælles tegning af kortets kopper (bruges af kunde- og personaleside)
window.Cups = {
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
    if (c.ready) return 'Din næste kop er gratis! Vis kortet ved kassen.';
    if (left === 1) return 'Kun 1 kop mere, så er den næste gratis.';
    return `${left} kopper mere, så er den ${c.need + 1}. gratis.`;
  },
  date(s) {
    return new Date(s.replace(' ', 'T') + 'Z').toLocaleDateString('da-DK', { day: 'numeric', month: 'short' });
  },
  history(ul, events) {
    ul.innerHTML = '';
    if (!events.length) { const li = document.createElement('li'); li.textContent = 'Ingen klip endnu'; ul.append(li); return; }
    for (const e of events) {
      const li = document.createElement('li'), a = document.createElement('span'), t = document.createElement('time');
      a.textContent = e.kind === 'redeem' ? 'Gratis kop indløst' : e.kind === 'welcome' ? `Velkomstklip (+${e.amount})` : `+${e.amount} klip`;
      t.textContent = this.date(e.at);
      li.append(a, t); ul.append(li);
    }
  },
};
