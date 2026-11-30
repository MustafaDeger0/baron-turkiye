(() => {
  const catalog = {
    pawn: [
      { id: 'kale', name: 'Taş Kale', price: 650 },
      { id: 'kristal', name: 'Kristal', price: 950 },
      { id: 'fener', name: 'Deniz Feneri', price: 450, symbol: '⛯', color: '#ef7d72' },
      { id: 'davul', name: 'Bayram Davulu', price: 550, symbol: '🥁', color: '#f1b467' },
      { id: 'mantar', name: 'Orman Mantarı', price: 600, symbol: '🍄', color: '#e57487' },
      { id: 'piramit', name: 'Çöl Piramidi', price: 700, symbol: '▲', color: '#edc06e' },
      { id: 'balon', name: 'Gökyüzü Balonu', price: 800, symbol: '🎈', color: '#ff9cb0' },
      { id: 'kumsaati', name: 'Kum Saati', price: 850, symbol: '⌛', color: '#f5cc81' },
      { id: 'uydu', name: 'Yörünge Uydusu', price: 1100, symbol: '🛰', color: '#92c3fa' },
      { id: 'kupa', name: 'Baron Kupası', price: 1400, symbol: '🏆', color: '#ffe09a' },
    ],
    dice: [
      { id: 'lagun', name: 'Lagün Zarları', price: 350, color: '#087b78', pips: '#ffffff' },
      { id: 'gece', name: 'Gece Zarları', price: 550, color: '#342469', pips: '#ffe7a3' },
      { id: 'kehribar', name: 'Kehribar Zarları', price: 250, color: '#b6671a', pips: '#fff7d9' },
      { id: 'buzul', name: 'Buzul Zarları', price: 300, color: '#b4e3f5', pips: '#14394a' },
      { id: 'lavanta', name: 'Lavanta Zarları', price: 400, color: '#d6b7f7', pips: '#3b1957' },
      { id: 'grafit', name: 'Grafit Zarları', price: 450, color: '#242b34', pips: '#f2f5f7' },
      { id: 'mercan', name: 'Mercan Zarları', price: 500, color: '#d45657', pips: '#fff9ed' },
      { id: 'orman', name: 'Orman Zarları', price: 625, color: '#244e30', pips: '#e1ffc4' },
      { id: 'seramik', name: 'Seramik Zarları', price: 725, color: '#fff4df', pips: '#244e89' },
      { id: 'yakut', name: 'Yakut Zarları', price: 900, color: '#921e3a', pips: '#fff2b4' },
    ],
    plate: [
      { id: 'mermer', name: 'Mermer Tabela', price: 300, color: '#f9edd1', ink: '#3b2a14', accent: '#dfb065' },
      { id: 'kutup', name: 'Kutup Tabelası', price: 500, color: '#164965', ink: '#ffffff', accent: '#9fe1f9' },
      { id: 'parsom', name: 'Parşömen Tabela', price: 200, color: '#fff1cb', ink: '#553600', accent: '#c89858' },
      { id: 'liman', name: 'Liman Tabelası', price: 275, color: '#d4eff3', ink: '#123d4d', accent: '#66b3bb' },
      { id: 'asma', name: 'Asma Tabelası', price: 350, color: '#e8f2cf', ink: '#324719', accent: '#91af53' },
      { id: 'gunbatimi', name: 'Gün Batımı Tabelası', price: 400, color: '#a3453a', ink: '#fff2df', accent: '#ffb484' },
      { id: 'morufuk', name: 'Mor Ufuk Tabelası', price: 550, color: '#553777', ink: '#fff4ff', accent: '#d2aff4' },
      { id: 'kobalt', name: 'Kobalt Tabela', price: 675, color: '#284a8f', ink: '#eef5ff', accent: '#a1bfff' },
      { id: 'kizil', name: 'Kızıl Tabela', price: 775, color: '#6f2338', ink: '#fff2e8', accent: '#ed9dac' },
      { id: 'altinyaldiz', name: 'Altın Yaldız Tabela', price: 1000, color: '#30261c', ink: '#ffe5a0', accent: '#dba94b' },
    ],
    frame: [
      { id: 'bakir', name: 'Bakır Çerçeve', price: 250, accent: '#d39865' },
      { id: 'nane', name: 'Nane Çerçeve', price: 400, accent: '#63d8b4' },
      { id: 'gok', name: 'Gök Çerçeve', price: 175, accent: '#88c9ff' },
      { id: 'gul', name: 'Gül Çerçeve', price: 225, accent: '#ee9bb5' },
      { id: 'safir', name: 'Safir Çerçeve', price: 325, accent: '#608cf8' },
      { id: 'zeytin', name: 'Zeytin Çerçeve', price: 375, accent: '#9cab63' },
      { id: 'gumus', name: 'Gümüş Çerçeve', price: 450, accent: '#bdcad4' },
      { id: 'ametist', name: 'Ametist Çerçeve', price: 525, accent: '#c694ff' },
      { id: 'gunes', name: 'Güneş Çerçeve', price: 675, accent: '#ffc867' },
      { id: 'inci', name: 'İnci Çerçeve', price: 850, accent: '#eee1ef' },
    ],
  };
  if (typeof module === 'object' && module.exports) module.exports = catalog;
  else window.BaronShopCatalog = catalog;
})();
