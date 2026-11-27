/**
 * FAYZ MEDICAL HOUSE — CENTRALIZED CLINICAL THEME & SHIFT ENGINE
 * Default: Day Shift (high-contrast clinical light mode) with instant 1-click
 * Night Shift toggle, zero-flash boot, cross-tab sync, and unified FMH_Toast feedback.
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'fmh_theme';
  const DEFAULT_THEME = 'day'; // Clinical Day Shift default for bright hospital wards

  function getStoredTheme() {
    try {
      return localStorage.getItem(STORAGE_KEY) || DEFAULT_THEME;
    } catch (e) {
      return DEFAULT_THEME;
    }
  }

  function applyTheme(theme, showNotification = false) {
    const activeTheme = (theme === 'night' || theme === 'dark') ? 'night' : 'day';

    document.documentElement.setAttribute('data-theme', activeTheme);
    if (document.body) {
      document.body.classList.remove('day-mode', 'night-mode', 'light-mode', 'dark-mode');
      document.body.classList.add(`${activeTheme}-mode`);
    }

    try {
      localStorage.setItem(STORAGE_KEY, activeTheme);
    } catch (e) {}

    syncButtons(activeTheme);

    if (showNotification && window.FMH_Toast) {
      const msg = activeTheme === 'day'
        ? '☀️ <strong>Kunduzgi smena</strong> yoqildi'
        : '🌙 <strong>Tungi smena</strong> yoqildi';
      window.FMH_Toast(msg, 'info', { duration: 2200 });
    }

    try {
      window.dispatchEvent(new CustomEvent('fmh-theme-changed', { detail: { theme: activeTheme } }));
    } catch (e) {}

    return activeTheme;
  }

  let lastToggleTime = 0;
  function toggleTheme() {
    const now = Date.now();
    if (now - lastToggleTime < 220) return getStoredTheme();
    lastToggleTime = now;
    const next = getStoredTheme() === 'day' ? 'night' : 'day';
    applyTheme(next, true);
    return next;
  }

  function syncButtons(theme) {
    const activeTheme = theme || getStoredTheme();
    const isDay = activeTheme === 'day';
    const buttons = document.querySelectorAll(
      '.btn-unified-theme-toggle, .theme-toggle-btn, [data-action="toggle-theme"], ' +
      '#super-theme-toggle-btn, #building-theme-toggle, #reception-theme-toggle, ' +
      '#accounting-theme-toggle, #doctor-theme-toggle, #crm-theme-toggle, #hr-theme-toggle, #report-theme-toggle, #blank-theme-toggle'
    );
    buttons.forEach(btn => {
      if (isDay) {
        btn.innerHTML = '<i class="fas fa-moon"></i> <span>Tungi</span>';
        btn.title = "Tungi rejimga o'tish (Night Shift)";
        btn.setAttribute('aria-label', "Tungi rejimga o'tish");
        btn.classList.add('shift-day-active');
        btn.classList.remove('shift-night-active');
      } else {
        btn.innerHTML = '<i class="fas fa-sun"></i> <span>Kunduzgi</span>';
        btn.title = "Kunduzgi rejimga o'tish (Day Shift)";
        btn.setAttribute('aria-label', "Kunduzgi rejimga o'tish");
        btn.classList.add('shift-night-active');
        btn.classList.remove('shift-day-active');
      }
    });
  }

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY && e.newValue) {
      applyTheme(e.newValue, false);
    }
  });

  window.FMH_Theme = {
    get: getStoredTheme,
    set: applyTheme,
    toggle: toggleTheme,
    syncButtons: syncButtons
  };

  function bridgeToPortals() {
    const portals = ['FMH_Super', 'FMH_Reception', 'FMH_Building', 'FMH_Accounting', 'FMH_Doctor', 'FMH_CRM', 'FMH_HR', 'FMH_Report'];
    portals.forEach(portalName => {
      window[portalName] = window[portalName] || {};
      window[portalName].toggleTheme = toggleTheme;
      window[portalName].applyTheme = applyTheme;
    });
  }
  bridgeToPortals();

  // Zero-flash immediate boot application
  const initial = getStoredTheme();
  document.documentElement.setAttribute('data-theme', initial);
  if (document.body) {
    document.body.classList.add(`${initial}-mode`);
  }

  function bindThemeButtons() {
    document.querySelectorAll('.btn-unified-theme-toggle, .theme-toggle-btn, [data-action="toggle-theme"]').forEach(btn => {
      if (!btn.getAttribute('data-theme-bound')) {
        btn.setAttribute('data-theme-bound', 'true');
        if (!btn.getAttribute('onclick')) {
          btn.addEventListener('click', (e) => {
            e.preventDefault();
            toggleTheme();
          });
        }
      }
    });
  }

  function onReady() {
    applyTheme(getStoredTheme(), false);
    bridgeToPortals();
    syncButtons();
    bindThemeButtons();
  }

  window.FMH_Theme.bindButtons = bindThemeButtons;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onReady);
  } else {
    onReady();
  }
})();
