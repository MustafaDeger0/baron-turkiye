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
      { id: 'lagun', name: 'Lagün Zarları', price: 350, color: '#087b78', pips: '#ffffff', motion: 'dalga', animation: 'Dalga dönüşü', flare: '#62ffdc' },
      { id: 'gece', name: 'Gece Zarları', price: 550, color: '#342469', pips: '#ffe7a3', motion: 'yorunge', animation: 'Yörünge dönüşü', flare: '#b99bff' },
      { id: 'kehribar', name: 'Kehribar Zarları', price: 250, color: '#b6671a', pips: '#fff7d9', motion: 'sivrama', animation: 'Yüksek sıçrama', flare: '#ffca68' },
      { id: 'buzul', name: 'Buzul Zarları', price: 300, color: '#b4e3f5', pips: '#14394a', motion: 'kayma', animation: 'Buzda kayış', flare: '#a2edff' },
      { id: 'lavanta', name: 'Lavanta Zarları', price: 400, color: '#d6b7f7', pips: '#3b1957', motion: 'suzulus', animation: 'Süzülerek iniş', flare: '#eec7ff' },
      { id: 'grafit', name: 'Grafit Zarları', price: 450, color: '#242b34', pips: '#f2f5f7', motion: 'agir', animation: 'Ağır iniş', flare: '#bfcedb' },
      { id: 'mercan', name: 'Mercan Zarları', price: 500, color: '#d45657', pips: '#fff9ed', motion: 'sekme', animation: 'Çift sekme', flare: '#ffa5a3' },
      { id: 'orman', name: 'Orman Zarları', price: 625, color: '#244e30', pips: '#e1ffc4', motion: 'salinim', animation: 'Sağa sola salınım', flare: '#b8f679' },
      { id: 'seramik', name: 'Seramik Zarları', price: 725, color: '#fff4df', pips: '#244e89', motion: 'ikili', animation: 'Sıralı takla', flare: '#85adf5' },
      { id: 'yakut', name: 'Yakut Zarları', price: 900, color: '#921e3a', pips: '#fff2b4', motion: 'sarmal', animation: 'Hızlı sarmal', flare: '#ff7195' },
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
    // Önceden alınmış çerçeveler aynı kategori ve ürün kimliğiyle avatara dönüşür.
    frame: [
      { id: 'bakir', name: 'Bakır Tilki', price: 250, symbol: '🦊', color: '#78392d', accent: '#ef9563' },
      { id: 'nane', name: 'Nane Kurbağa', price: 400, symbol: '🐸', color: '#215845', accent: '#89e2a8' },
      { id: 'gok', name: 'Gök Balina', price: 175, symbol: '🐳', color: '#255584', accent: '#85cbef' },
      { id: 'gul', name: 'Gül Tavşanı', price: 225, symbol: '🐰', color: '#8d426c', accent: '#fab7d2' },
      { id: 'safir', name: 'Safir Robot', price: 325, symbol: '🤖', color: '#303870', accent: '#8cacff' },
      { id: 'zeytin', name: 'Zeytin Kaplumbağa', price: 375, symbol: '🐢', color: '#354d2f', accent: '#c1c56c' },
      { id: 'gumus', name: 'Gümüş Kurt', price: 450, symbol: '🐺', color: '#3e4a61', accent: '#b9cad7' },
      { id: 'ametist', name: 'Ametist Ahtapot', price: 525, symbol: '🐙', color: '#563b8a', accent: '#c099f1' },
      { id: 'gunes', name: 'Güneş Aslanı', price: 675, symbol: '🦁', color: '#95501f', accent: '#ffd06b' },
      { id: 'inci', name: 'İnci Baykuşu', price: 850, symbol: '🦉', color: '#67557e', accent: '#e1c9ee' },
    ],
  };
  if (typeof module === 'object' && module.exports) module.exports = catalog;
  else window.BaronShopCatalog = catalog;
})();
