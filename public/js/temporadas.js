(() => {
  const apply = (payload) => {
    const tema = payload && typeof payload === 'object' ? payload : null;
    document.body.removeAttribute('data-temporada');
    document.body.style.removeProperty('--temporada-color');
    document.body.style.removeProperty('--temporada-acento');
    document.body.style.removeProperty('--temporada-decoracion');
    if (tema?.clave) {
      document.body.setAttribute('data-temporada', tema.clave);
      document.body.style.setProperty('--temporada-color', tema.color || '#7c3aed');
      document.body.style.setProperty('--temporada-acento', tema.acento || '#f97316');
      document.body.style.setProperty('--temporada-decoracion', `'${String(tema.decoracion || tema.emoji || '✨').replace(/['\\]/g, '')}'`);
    }
  };
  window.aplicarTemporada = apply;
  const refresh = () => fetch('/api/tema', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).then((d) => apply(d?.tema)).catch(() => {});
  refresh();
  // Si el usuario deja la aplicación abierta, el modo automático también cambia al cruzar una fecha.
  setInterval(refresh, 30 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
