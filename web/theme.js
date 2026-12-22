// Runs in <head> before the page is drawn, so the saved theme never flashes. Light is the default.
(() => {
  const root = document.documentElement;
  const saved = () => { try { return localStorage.getItem('theme'); } catch { return null; } };
  const set = (t) => {
    root.dataset.theme = t;
    const b = document.getElementById('theme');
    if (b) b.setAttribute('aria-label', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  };
  set(saved() === 'dark' ? 'dark' : 'light');
  document.addEventListener('DOMContentLoaded', () => {
    set(root.dataset.theme);
    document.getElementById('theme').onclick = () => {
      const t = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('theme', t); } catch { /* private window: lasts until reload */ }
      set(t);
    };
  });
})();
