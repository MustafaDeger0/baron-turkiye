(() => {
  const social = {
    reactions: {
      clap: { icon: '👏', label: 'Alkış' },
      nice: { icon: '🙌', label: 'İyi hamle!' },
      wow: { icon: '😮', label: 'Vay be!' },
      laugh: { icon: '😄', label: 'Güldüm' },
      cheer: { icon: '🎉', label: 'Kutlama' },
      thanks: { icon: '🤝', label: 'Teşekkürler' },
    },
    personalities: {
      saver: { icon: '🛡️', label: 'Tedbirli', description: 'Nakit tutar ve takasta kolay ödün vermez.' },
      trader: { icon: '🤝', label: 'Pazarlıkçı', description: 'Renk setlerini tamamlamak için daha sık takas önerir.' },
      builder: { icon: '🏗️', label: 'Müteahhit', description: 'Tamamladığı setlere hızla ev ve otel diker.' },
      bidder: { icon: '🔨', label: 'Açık Artırmacı', description: 'Değerli gördüğü mülkler için ihalede daha yüksek teklif verir.' },
      collector: { icon: '🧩', label: 'Koleksiyoncu', description: 'Eksik parçaları toplar ve tamamlanmak üzere olan setlerini korur.' },
    },
  };
  if (typeof module === 'object' && module.exports) module.exports = social;
  else window.BaronTableSocial = social;
})();
