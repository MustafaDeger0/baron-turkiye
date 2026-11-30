(() => {
  const catalog = {
    pawn: [
      { id: 'kale', name: 'Taş Kale', price: 650 },
      { id: 'kristal', name: 'Kristal', price: 950 },
    ],
    dice: [
      { id: 'lagun', name: 'Lagün Zarları', price: 350, color: '#087b78', pips: '#ffffff' },
      { id: 'gece', name: 'Gece Zarları', price: 550, color: '#342469', pips: '#ffe7a3' },
    ],
    plate: [
      { id: 'mermer', name: 'Mermer Tabela', price: 300, color: '#f9edd1', ink: '#3b2a14', accent: '#dfb065' },
      { id: 'kutup', name: 'Kutup Tabelası', price: 500, color: '#164965', ink: '#ffffff', accent: '#9fe1f9' },
    ],
    frame: [
      { id: 'bakir', name: 'Bakır Çerçeve', price: 250, accent: '#d39865' },
      { id: 'nane', name: 'Nane Çerçeve', price: 400, accent: '#63d8b4' },
    ],
  };
  if (typeof module === 'object' && module.exports) module.exports = catalog;
  else window.BaronShopCatalog = catalog;
})();
