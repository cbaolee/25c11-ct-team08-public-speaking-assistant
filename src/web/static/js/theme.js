/* Theme on <html data-theme>, set in <head> before the first paint. The app uses the light theme;
   the dark theme's colours stay in base.css (:root[data-theme="dark"]) but nothing turns them on. */
document.documentElement.dataset.theme = 'light';
