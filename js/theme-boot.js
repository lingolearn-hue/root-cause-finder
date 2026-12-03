/* Sets the theme before first paint to avoid a light flash in dark mode (full logic in utilities.js). */
(function () {
  var m = 'auto'; try { m = localStorage.getItem('rca.theme') || 'auto'; } catch (e) { /* ignore */ }
  var dark = m === 'dark' || (m === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();
