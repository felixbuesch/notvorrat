// Darstellung: standardmäßig hell. „dark“ und „auto“ (wie iPhone) sind in den Einstellungen wählbar.
// Wird ohne Modul direkt im <head> geladen, damit beim Start nichts in der falschen Farbe aufblitzt.
(function () {
  var KEY = 'notvorrat-theme';
  var system = window.matchMedia('(prefers-color-scheme: dark)');
  function read() {
    try { return localStorage.getItem(KEY) || 'light'; } catch (e) { return 'light'; }
  }
  var current = read();
  function apply() {
    var dark = current === 'dark' || (current === 'auto' && system.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#04140d' : '#0a3323';
  }
  window.setNotvorratTheme = function (value) {
    current = value;
    try { localStorage.setItem(KEY, value); } catch (e) { /* gilt dann nur bis zum Neustart */ }
    apply();
  };
  system.addEventListener('change', apply);
  apply();
})();
