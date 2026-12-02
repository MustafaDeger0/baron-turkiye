// Bu etkinlik İstanbul saatine göre Aralık 2026 ile sınırlıdır.
(() => {
  const parts = new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul', month: 'numeric', year: 'numeric',
  }).formatToParts();
  const year = parts.find(({ type }) => type === 'year')?.value;
  const month = parts.find(({ type }) => type === 'month')?.value;
  document.documentElement.classList.toggle('winter-season', year === '2026' && month === '12');
})();
