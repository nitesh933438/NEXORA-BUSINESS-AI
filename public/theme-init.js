(function () {
  var STORAGE_KEY = 'nexora_theme_mode';
  var preference = 'system';
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      var saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'light' || saved === 'dark' || saved === 'system') {
        preference = saved;
      }
    }
  } catch (_e) {
    preference = 'system';
  }

  var prefersDark = false;
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      prefersDark = Boolean(window.matchMedia('(prefers-color-scheme: dark)').matches);
    }
  } catch (_e) {
    prefersDark = false;
  }

  var resolved =
    preference === 'dark'
      ? 'dark'
      : preference === 'light'
        ? 'light'
        : prefersDark
          ? 'dark'
          : 'light';

  var root = typeof document !== 'undefined' ? document.documentElement : null;
  if (root) {
    if (resolved === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.remove('dark');
      root.classList.add('light');
    }
    if (root.style) {
      root.style.colorScheme = resolved;
    }
    root.setAttribute('data-theme', resolved);
    root.setAttribute('data-theme-preference', preference);
  }

  try {
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      var themeMeta =
        document.querySelector('meta[name="theme-color"][data-nexora-theme-color="true"]') ||
        document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', resolved === 'dark' ? '#0B0F19' : '#f8fafc');
      }
    }
  } catch (_e) {
    // Ignore non-browser environments
  }
})();
