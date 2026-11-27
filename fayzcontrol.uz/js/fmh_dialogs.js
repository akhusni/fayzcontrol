/**
 * Fayz Medical House — Unified Application Shell, Dialogs, Session & Command Layer
 *
 * Provides across all 16 portals:
 *   window.FMH_ConfirmDialog({...})   sanitized rich confirmation dialog
 *   window.fmhConfirm({...})          promise-based confirmation dialog
 *   window.FMH_Toast(message, type)   accessible toast stack
 *   window.FMH_Session                single cached /api/auth/session + can(mod, act)
 *   window.FMH_ClearClientCaches()    wipes all legacy PHI/finance localStorage on logout
 *   window.FMH_DirtyGuard             beforeunload unsaved-changes guard
 *   window.FMH_ClinicProfile          single source of truth for Yunusobod clinic metadata
 *   Unified 3-zone header, mobile/tablet drawer, and Ctrl+K Patient Quick-Jump palette
 */
(function () {
  'use strict';

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Strict HTML sanitizer for rich clinical confirmation dialogs and toasts.
   * Allows only safe structural/formatting tags without event handlers or scripts.
   */
  function sanitizeRichHtml(raw) {
    const template = document.createElement('template');
    template.innerHTML = String(raw || '');
    const ALLOWED_TAGS = new Set(['STRONG', 'B', 'EM', 'I', 'BR', 'DIV', 'SPAN', 'P', 'UL', 'LI', 'SMALL', 'CODE']);
    const ALLOWED_ATTRS = new Set(['class', 'style']);

    function cleanNode(node) {
      const children = Array.from(node.childNodes);
      for (const child of children) {
        if (child.nodeType === Node.ELEMENT_NODE) {
          const tag = child.tagName.toUpperCase();
          if (!ALLOWED_TAGS.has(tag)) {
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT') {
              child.remove();
            } else {
              const txt = document.createTextNode(child.textContent || '');
              child.replaceWith(txt);
            }
            continue;
          }
          for (const attr of Array.from(child.attributes)) {
            const name = attr.name.toLowerCase();
            const val = String(attr.value || '');
            if (!ALLOWED_ATTRS.has(name) || /javascript:|expression\(|url\(/i.test(val)) {
              child.removeAttribute(attr.name);
            }
          }
          cleanNode(child);
        } else if (child.nodeType === Node.COMMENT_NODE) {
          child.remove();
        }
      }
    }
    cleanNode(template.content);
    return template.innerHTML;
  }

  window.FMH_Esc = escHtml;

  // -------------------------------------------------------------------------
  // Official Clinic Profile (Single Source of Truth — Yunusobod, No License)
  // -------------------------------------------------------------------------
  window.FMH_ClinicProfile = {
    name: 'FAYZ MEDICAL HOUSE',
    subtitle: 'Narkologiya, Psixiatriya va Statsionar Reabilitatsiya Klinikasi',
    address: "Toshkent sh., Yunusobod tumani, Nurmakon ko'chasi 2A",
    phones: ['+998 71 209-99-10', '+998 90 372-03-03'],
    phone_display: '+998 71 209-99-10 | +998 90 372-03-03',
    domain: 'fayzcontrol.uz',
    license: ''
  };

  // -------------------------------------------------------------------------
  // Client Storage PHI/Finance Scrub on Logout
  // -------------------------------------------------------------------------
  window.FMH_ClearClientCaches = function () {
    try {
      const keep = new Set(['fmh_theme']);
      Object.keys(localStorage).forEach(k => {
        if (!keep.has(k) && (/^FMH_/i.test(k) || /^fmh_/i.test(k))) {
          localStorage.removeItem(k);
        }
      });
      sessionStorage.clear();
    } catch (e) {}
  };

  // -------------------------------------------------------------------------
  // Unsaved-Changes Dirty Guard
  // -------------------------------------------------------------------------
  let _dirtyReasons = new Set();
  window.FMH_DirtyGuard = {
    markDirty(key = 'form') { _dirtyReasons.add(String(key)); },
    clear(key) {
      if (key == null) _dirtyReasons.clear();
      else _dirtyReasons.delete(String(key));
    },
    isDirty() { return _dirtyReasons.size > 0; }
  };
  window.addEventListener('beforeunload', (e) => {
    if (_dirtyReasons.size > 0) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // -------------------------------------------------------------------------
  // Confirmation Dialog (Sanitized Rich HTML + Accessible Focus Trap)
  // -------------------------------------------------------------------------
  window.FMH_ConfirmDialog = function ({
    title = "Tasdiqlash",
    message = "Ushbu amalni bajarishni tasdiqlaysizmi?",
    confirmText = "Ha, Davom Etish",
    cancelText = "Bekor Qilish",
    type = "danger",
    onConfirm = () => {},
    onCancel = () => {}
  }) {
    const existing = document.getElementById('fmh-confirm-dialog-backdrop');
    if (existing) existing.remove();

    const safeType = ['danger', 'warning', 'primary', 'info'].includes(type) ? type : 'primary';
    const iconClass = safeType === 'danger'
      ? 'fa-trash-alt'
      : (safeType === 'warning' ? 'fa-exclamation-triangle' : 'fa-circle-check');
    const btnClass = safeType === 'danger' ? 'fmh-confirm-btn-danger' : 'fmh-confirm-btn-primary';
    const launcher = document.activeElement;

    const backdrop = document.createElement('div');
    backdrop.id = 'fmh-confirm-dialog-backdrop';
    backdrop.className = 'fmh-confirm-backdrop';

    backdrop.innerHTML = `
      <div class="fmh-confirm-card" role="dialog" aria-modal="true" aria-labelledby="fmh-confirm-title" aria-describedby="fmh-confirm-message">
        <div class="fmh-confirm-icon-badge fmh-confirm-icon-${safeType}">
          <i class="fas ${iconClass}"></i>
        </div>
        <div class="fmh-confirm-title" id="fmh-confirm-title">${escHtml(title)}</div>
        <div class="fmh-confirm-message" id="fmh-confirm-message">${sanitizeRichHtml(message)}</div>
        <div class="fmh-confirm-actions">
          <button type="button" class="fmh-confirm-btn fmh-confirm-btn-cancel" id="fmh-confirm-btn-cancel">
            ${escHtml(cancelText)}
          </button>
          <button type="button" class="fmh-confirm-btn ${btnClass}" id="fmh-confirm-btn-ok" autofocus>
            ${escHtml(confirmText)}
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const confirmBtn = backdrop.querySelector('#fmh-confirm-btn-ok');
    const cancelBtn = backdrop.querySelector('#fmh-confirm-btn-cancel');
    setTimeout(() => confirmBtn && confirmBtn.focus(), 40);

    let settled = false;
    function close(isConfirmed) {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', handleKeyDown);
      backdrop.style.opacity = '0';
      setTimeout(() => backdrop.remove(), 150);
      if (launcher && typeof launcher.focus === 'function') {
        setTimeout(() => { try { launcher.focus(); } catch (e) {} }, 160);
      }
      if (isConfirmed) onConfirm(); else onCancel();
    }

    function handleKeyDown(e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        close(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        close(false);
      } else if (e.key === 'Tab') {
        const focusables = [cancelBtn, confirmBtn].filter(Boolean);
        if (!focusables.length) return;
        const idx = focusables.indexOf(document.activeElement);
        e.preventDefault();
        const next = e.shiftKey
          ? focusables[(idx <= 0 ? focusables.length : idx) - 1]
          : focusables[(idx + 1) % focusables.length];
        next.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    confirmBtn.addEventListener('click', () => close(true));
    cancelBtn.addEventListener('click', () => close(false));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close(false);
    });
  };

  window.fmhConfirm = function (options) {
    return new Promise((resolve) => {
      window.FMH_ConfirmDialog(Object.assign({}, options, {
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false)
      }));
    });
  };

  // -------------------------------------------------------------------------
  // Accessible Toast Notifications
  // -------------------------------------------------------------------------
  const TOAST_DURATION = { success: 3200, info: 3600, warning: 6500, danger: 9000 };

  window.FMH_Toast = function (message, type = 'success', options = {}) {
    if (type === 'error') type = 'danger';
    let container = document.getElementById('fmh-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'fmh-toast-container';
      container.style.cssText = 'position: fixed; top: 72px; right: 20px; z-index: 999999; display: flex; flex-direction: column; gap: 8px; pointer-events: none; max-width: min(420px, calc(100vw - 40px));';
      container.setAttribute('aria-live', 'polite');
      container.setAttribute('aria-atomic', 'false');
      container.setAttribute('role', 'status');
      document.body.appendChild(container);
    }
    container.setAttribute('aria-live', (type === 'danger' || type === 'warning') ? 'assertive' : 'polite');

    while (container.children.length >= 4) {
      container.firstElementChild.remove();
    }

    const bg = type === 'danger'
      ? 'rgba(220, 38, 38, 0.96)'
      : (type === 'warning' ? 'rgba(217, 119, 6, 0.96)' : (type === 'info' ? 'rgba(2, 132, 199, 0.96)' : 'rgba(5, 150, 105, 0.96)'));

    const toast = document.createElement('div');
    toast.className = 'fmh-toast';
    toast.style.cssText = `background: ${bg}; color: #ffffff; padding: 11px 14px 11px 16px; border-radius: 10px; font-family: var(--font-main, 'Plus Jakarta Sans', sans-serif); font-size: 0.84rem; font-weight: 600; box-shadow: 0 10px 24px rgba(15, 23, 42, 0.24); display: flex; align-items: center; gap: 10px; pointer-events: auto; transition: opacity 0.2s ease; line-height: 1.35;`;

    const body = document.createElement('div');
    body.style.cssText = 'flex: 1 1 auto; min-width: 0;';
    body.innerHTML = sanitizeRichHtml(message);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Xabarni yopish');
    closeBtn.innerHTML = '&times;';
    closeBtn.style.cssText = 'flex: 0 0 auto; background: rgba(255,255,255,0.2); border: none; color: #fff; width: 22px; height: 22px; min-width: 22px; border-radius: 6px; cursor: pointer; font-size: 15px; line-height: 1; display: flex; align-items: center; justify-content: center; padding: 0;';

    toast.appendChild(body);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    let timer = null;
    function dismiss() {
      if (timer) clearTimeout(timer);
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 200);
    }
    closeBtn.addEventListener('click', dismiss);

    const duration = options.duration || TOAST_DURATION[type] || TOAST_DURATION.success;
    timer = setTimeout(dismiss, duration);
    toast.addEventListener('mouseenter', () => { if (timer) { clearTimeout(timer); timer = null; } });
    toast.addEventListener('mouseleave', () => { if (!timer) timer = setTimeout(dismiss, 1500); });
    return dismiss;
  };
})();

/* ==========================================================================
   SESSION EXPIRY WRAPPER (401 -> login)
   ========================================================================== */
(function () {
  'use strict';

  if (window.__fmhFetchWrapped) return;
  window.__fmhFetchWrapped = true;

  const nativeFetch = window.fetch.bind(window);
  let redirecting = false;

  function goToLogin() {
    if (redirecting) return;
    redirecting = true;
    const here = location.pathname + location.search;
    const target = '/login.html?next=' + encodeURIComponent(here);
    if (window.FMH_Toast) {
      window.FMH_Toast("Sessiya muddati tugadi — qaytadan kirish talab qilinadi", 'warning');
    }
    setTimeout(() => location.replace(target), 900);
  }

  window.fetch = async function (input, init) {
    const res = await nativeFetch(input, init);
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const sameOrigin = url.startsWith('/') || url.startsWith(location.origin);
      const isOwnApi = sameOrigin && url.indexOf('/api/') !== -1;
      const isLogin = url.indexOf('/api/auth/login') !== -1;
      if (res.status === 401 && isOwnApi && !isLogin) goToLogin();
    } catch (e) {}
    return res;
  };
})();

/* ==========================================================================
   SHARED SESSION, ROLE-AWARE UNIFIED HEADER, MOBILE DRAWER & CTRL+K JUMP
   ========================================================================== */
(function () {
  'use strict';

  if (window.__fmhNavScoped) return;
  window.__fmhNavScoped = true;

  const FMH_DEPARTMENTS = [
    {
      id: 'qabul', label: 'Qabul', icon: 'fa-concierge-bell', colorClass: 'dept-qabul',
      pages: [
        { key: '/reception.html', label: 'Qabulxona', icon: 'fa-concierge-bell', desc: "Bemorlar qabuli, navbat va ro'yxat" },
        { key: '/crm.html', label: 'Bemorlar CRM', icon: 'fa-address-book', desc: "Bemorlar reestri va to'liq tarix" }
      ]
    },
    {
      id: 'klinika', label: 'Klinika', icon: 'fa-user-md', colorClass: 'dept-klinika',
      pages: [
        { key: '/doctor.html', label: 'Shifokor Posti', icon: 'fa-user-md', desc: "EMR, tashxis, dori tayinlash va ko'rik" },
        { key: '/consultation.html', label: 'Konsultatsiya', icon: 'fa-user-doctor', desc: 'Narkologik / psixiatrik konsultatsiya' },
        { key: '/ward.html', label: "Statsionar Ko'rigi", icon: 'fa-stethoscope', desc: "Yotgan bemorlarning kunlik ko'riklari" },
        { key: '/nurse.html', label: 'Hamshira Posti', icon: 'fa-syringe', desc: "Dori berish, muolaja va ko'rsatkichlar" },
        { key: '/medical_blank.html', label: 'Tibbiy Blanklar', icon: 'fa-file-lines', desc: "A4 tibbiy blanklar va shablonlar" },
        { key: '/patient_dossier.html', label: 'PDF Dossye & Tarix', icon: 'fa-file-pdf', desc: "Bemorlarning rasmiy PDF kasallik tarixi" }
      ]
    },
    {
      id: 'statsionar', label: 'Statsionar', icon: 'fa-bed', colorClass: 'dept-statsionar',
      pages: [
        { key: '/building_management.html', label: 'Palatalar Xaritasi', icon: 'fa-bed', desc: 'Palatalar CAD xaritasi, bandlik va joylashtirish' },
        { key: '/duty_schedule.html', label: 'Navbatchilik', icon: 'fa-calendar-check', desc: '24/7 navbatchilik jadvali va smenalar' }
      ]
    },
    {
      id: 'moliya', label: 'Moliya', icon: 'fa-coins', colorClass: 'dept-moliya',
      pages: [
        { key: '/accounting.html', label: 'Buxgalteriya', icon: 'fa-coins', desc: 'Kassa qoldiqlari, tushum, xarajat, maosh' },
        { key: '/warehouse.html', label: 'Dori Ombori', icon: 'fa-boxes-stacked', desc: 'Dori va materiallar kirim/chiqim, FEFO' },
        { key: '/owner.html', label: 'Pul Oqimi', icon: 'fa-chart-line', desc: 'Rahbar uchun umumiy moliyaviy tahlil' }
      ]
    },
    {
      id: 'boshqaruv', label: 'Boshqaruv', icon: 'fa-crown', colorClass: 'dept-boshqaruv',
      pages: [
        { key: '/superpage.html', label: 'Super-Portal', icon: 'fa-crown', desc: 'Boshqaruv markazi, narxlar va sozlamalar' },
        { key: '/hr.html', label: 'HR & Kadrlar', icon: 'fa-users-cog', desc: "Xodimlar ro'yxati, davomat va oyliklar" }
      ]
    }
  ];

  // Shared session singleton + RBAC helper
  let _sessionData = null;
  let _resolveSession = null;
  const sessionReady = new Promise(resolve => { _resolveSession = resolve; });

  function can(moduleName, action = 'read') {
    const s = _sessionData;
    if (!s || !s.authenticated) return false;
    const perms = Array.isArray(s.permissions) ? s.permissions : [];
    if (perms.includes('*')) return true;
    for (const p of perms) {
      const idx = p.indexOf(':');
      const mod = idx === -1 ? p : p.slice(0, idx);
      const scope = idx === -1 ? '' : p.slice(idx + 1);
      if (mod !== moduleName) continue;
      if (!scope) return true;
      if (scope === action) return true;
      if (scope === 'write' && action === 'read') return true;
    }
    return false;
  }

  window.FMH_Session = {
    ready: sessionReady,
    get: () => _sessionData,
    can: can
  };

  async function doLogout() {
    const ok = window.fmhConfirm
      ? await window.fmhConfirm({
          title: 'Tizimdan Chiqish',
          message: 'Hisobingizdan chiqmoqchimisiz?',
          confirmText: 'Chiqish', cancelText: 'Bekor Qilish', type: 'warning'
        })
      : true;
    if (!ok) return;
    window.FMH_DirtyGuard.clear();
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (err) {}
    window.FMH_ClearClientCaches();
    location.replace('/login.html');
  }

  function hydrateEmptyShellHeader() {
    const hdr = document.querySelector('header[data-fmh-shell]');
    if (!hdr || hdr.querySelector('.header-inner')) return;
    const subtitle = hdr.getAttribute('data-subtitle') || 'Klinik Boshqaruv Tizimi';
    const extraHtml = hdr.getAttribute('data-extra-preserved') ? '' : hdr.innerHTML.trim();
    hdr.classList.add('portal-header');
    hdr.innerHTML = `
      <div class="header-inner">
        <a href="/superpage.html" class="portal-brand" aria-label="Bosh sahifa">
          <div class="brand-logo-box">
            <img src="assets/images/logo-emblem.png" alt="FMH" class="brand-logo-img">
          </div>
          <div class="brand-info">
            <span class="brand-title">Fayz Medical House</span>
            <span class="brand-subtitle">${window.FMH_Esc(subtitle)}</span>
          </div>
        </a>
        <div class="portal-master-nav-wrapper">
          <nav class="portal-master-nav" aria-label="Bo'limlar"></nav>
        </div>
        <div class="portal-actions-cluster">
          ${extraHtml}
          <button type="button" class="btn-unified-theme-toggle" title="Kunduzgi / Tungi smena">
            <i class="fas fa-moon"></i> <span>Tungi</span>
          </button>
        </div>
      </div>
    `;
    if (window.FMH_Theme && window.FMH_Theme.bindButtons) {
      window.FMH_Theme.bindButtons();
      window.FMH_Theme.syncButtons();
    }
  }

  document.documentElement.classList.add('fmh-nav-pending');
  function releaseNav() { document.documentElement.classList.remove('fmh-nav-pending'); }
  setTimeout(releaseNav, 1500);

  function buildAllowedSet(session) {
    const allowed = new Set(session.pages || []);
    const userRole = session.role || (session.user && session.user.role);
    if ((allowed.has('/doctor.html') || userRole === 'superadmin' || userRole === 'admin' || userRole === 'chief_doctor' || userRole === 'doctor') && !allowed.has('/patient_dossier.html')) {
      allowed.add('/patient_dossier.html');
    }
    return allowed;
  }

  function renderMenu(session) {
    const nav = document.querySelector('.portal-master-nav');
    const allowed = buildAllowedSet(session);
    if (!nav || !allowed.size) return;

    let here = location.pathname.toLowerCase();
    if (here === '/' || here.endsWith('/index.html')) here = '/superpage.html';

    const built = [];
    FMH_DEPARTMENTS.forEach(dept => {
      const validPages = dept.pages.filter(p => allowed.has(p.key));
      if (!validPages.length) return;
      const isDeptActive = validPages.some(p => here.endsWith(p.key.toLowerCase()));

      if (validPages.length === 1) {
        const p = validPages[0];
        const isCurrent = here.endsWith(p.key.toLowerCase());
        const a = document.createElement('a');
        a.href = p.key;
        a.className = 'fmh-dept-direct-link ' + dept.colorClass + (isCurrent ? ' active' : '');
        a.title = p.desc;
        if (isCurrent) a.setAttribute('aria-current', 'page');
        a.innerHTML = `<i class="fas ${p.icon}"></i> <span>${window.FMH_Esc(p.label)}</span>`;
        built.push(a);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'fmh-dept-dropdown ' + dept.colorClass + (isDeptActive ? ' active-dept' : '');
        const primaryPage = validPages[0];
        const isExactCurrent = here.endsWith(primaryPage.key.toLowerCase());

        const triggerGroup = document.createElement('div');
        triggerGroup.className = 'fmh-dept-trigger-group';

        const link = document.createElement('a');
        link.href = primaryPage.key;
        link.className = 'fmh-dept-trigger-link';
        link.title = dept.label + ' (' + primaryPage.label + ')';
        link.innerHTML = `<i class="fas ${dept.icon}"></i> <span>${window.FMH_Esc(dept.label)}</span>`;

        const arrow = document.createElement('button');
        arrow.type = 'button';
        arrow.className = 'fmh-dept-trigger-arrow';
        arrow.setAttribute('aria-haspopup', 'true');
        arrow.setAttribute('aria-expanded', 'false');
        arrow.setAttribute('aria-label', dept.label + ' menyusi');
        arrow.innerHTML = '<i class="fas fa-chevron-down fmh-dept-arrow"></i>';

        const menu = document.createElement('div');
        menu.className = 'fmh-dept-menu';
        menu.setAttribute('role', 'menu');

        validPages.forEach(p => {
          const isCurrent = here.endsWith(p.key.toLowerCase());
          const item = document.createElement('a');
          item.href = p.key;
          item.className = 'fmh-dept-item' + (isCurrent ? ' active' : '');
          item.setAttribute('role', 'menuitem');
          if (isCurrent) item.setAttribute('aria-current', 'page');
          const badgeHtml = isCurrent ? '<span class="fmh-dept-item-badge">Faol</span>' : '';
          item.innerHTML = `
            <span class="fmh-dept-item-icon"><i class="fas ${p.icon}"></i></span>
            <span class="fmh-dept-item-content">
              <span class="fmh-dept-item-title">${window.FMH_Esc(p.label)}</span>
              <span class="fmh-dept-item-desc">${window.FMH_Esc(p.desc)}</span>
            </span>
            ${badgeHtml}
          `;
          menu.appendChild(item);
        });

        function toggleDropdown(openState) {
          const wasOpen = wrap.classList.contains('is-open');
          const shouldOpen = typeof openState === 'boolean' ? openState : !wasOpen;
          document.querySelectorAll('.fmh-dept-dropdown.is-open').forEach(d => {
            if (d !== wrap) {
              d.classList.remove('is-open');
              const b = d.querySelector('.fmh-dept-trigger-arrow');
              if (b) b.setAttribute('aria-expanded', 'false');
            }
          });
          wrap.classList.toggle('is-open', shouldOpen);
          arrow.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
        }

        arrow.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleDropdown();
        });
        link.addEventListener('click', (e) => {
          if (isExactCurrent) {
            e.preventDefault();
            e.stopPropagation();
            toggleDropdown();
          }
        });

        triggerGroup.appendChild(link);
        triggerGroup.appendChild(arrow);
        wrap.appendChild(triggerGroup);
        wrap.appendChild(menu);
        built.push(wrap);
      }
    });

    nav.replaceChildren(...built);
    nav.setAttribute('aria-label', "Bo'limlar");
  }

  // Mobile / Ward Tablet Navigation Drawer
  function openMobileDrawer(session) {
    const existing = document.getElementById('fmh-mobile-drawer');
    if (existing) existing.remove();
    const allowed = buildAllowedSet(session);
    const here = location.pathname.toLowerCase();

    const backdrop = document.createElement('div');
    backdrop.id = 'fmh-mobile-drawer';
    backdrop.className = 'fmh-drawer-backdrop';

    let groupsHtml = '';
    FMH_DEPARTMENTS.forEach(dept => {
      const valid = dept.pages.filter(p => allowed.has(p.key));
      if (!valid.length) return;
      groupsHtml += `<div><div class="fmh-drawer-group-title">${window.FMH_Esc(dept.label)}</div>`;
      valid.forEach(p => {
        const active = here.endsWith(p.key.toLowerCase()) ? ' active' : '';
        groupsHtml += `
          <a href="${p.key}" class="fmh-dept-item${active}">
            <span class="fmh-dept-item-icon"><i class="fas ${p.icon}"></i></span>
            <span class="fmh-dept-item-content">
              <span class="fmh-dept-item-title">${window.FMH_Esc(p.label)}</span>
              <span class="fmh-dept-item-desc">${window.FMH_Esc(p.desc)}</span>
            </span>
          </a>`;
      });
      groupsHtml += '</div>';
    });

    backdrop.innerHTML = `
      <div class="fmh-drawer-panel" role="dialog" aria-modal="true" aria-label="Portal menyusi">
        <div class="fmh-drawer-head">
          <span>Fayz Medical House</span>
          <button type="button" class="fmh-user-action-btn" id="fmh-drawer-close" aria-label="Yopish">
            <i class="fas fa-times"></i>
          </button>
        </div>
        <div class="fmh-drawer-body">${groupsHtml}</div>
      </div>
    `;
    document.body.appendChild(backdrop);
    backdrop.querySelector('#fmh-drawer-close').addEventListener('click', () => backdrop.remove());
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
  }

  // Global Ctrl+K Patient Quick-Jump Palette
  let _cachedPatients = null;
  async function openQuickJump(session) {
    if (!can('crm', 'read')) return;
    const existing = document.getElementById('fmh-cmd-palette');
    if (existing) { existing.remove(); return; }

    const allowed = buildAllowedSet(session);
    const backdrop = document.createElement('div');
    backdrop.id = 'fmh-cmd-palette';
    backdrop.className = 'fmh-cmd-backdrop';
    backdrop.innerHTML = `
      <div class="fmh-cmd-card" role="dialog" aria-modal="true" aria-label="Tezkor bemor qidiruvi">
        <div class="fmh-cmd-input-row">
          <i class="fas fa-magnifying-glass"></i>
          <input type="text" class="fmh-cmd-input" id="fmh-cmd-input" placeholder="Bemor F.I.Sh, FMH kodi yoki telefon raqami..." autocomplete="off">
          <button type="button" class="fmh-user-action-btn" id="fmh-cmd-close" aria-label="Yopish"><i class="fas fa-times"></i></button>
        </div>
        <div class="fmh-cmd-results" id="fmh-cmd-results">
          <div style="padding:20px;text-align:center;color:var(--text-muted);font-size:0.84rem;">Yuklanmoqda...</div>
        </div>
        <div class="fmh-cmd-foot">
          <span>Tezkor o'tish: EMR, Konsultatsiya, Dossye, CRM</span>
          <span>ESC — yopish</span>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const input = backdrop.querySelector('#fmh-cmd-input');
    const resultsEl = backdrop.querySelector('#fmh-cmd-results');
    const close = () => backdrop.remove();
    backdrop.querySelector('#fmh-cmd-close').addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    setTimeout(() => input.focus(), 30);

    function renderList(q) {
      const list = Array.isArray(_cachedPatients) ? _cachedPatients : [];
      const term = (q || '').trim().toLowerCase();
      const matched = term
        ? list.filter(p =>
            String(p.full_name || '').toLowerCase().includes(term) ||
            String(p.patient_code || '').toLowerCase().includes(term) ||
            String(p.phone || '').toLowerCase().includes(term))
        : list.slice(0, 12);
      const top = matched.slice(0, 20);
      if (!top.length) {
        resultsEl.innerHTML = '<div style="padding:22px;text-align:center;color:var(--text-muted);font-size:0.84rem;">Mos bemor topilmadi.</div>';
        return;
      }
      resultsEl.innerHTML = top.map(p => {
        const pid = encodeURIComponent(p.id || p.patient_code || '');
        const allergy = p.medical_allergies && String(p.medical_allergies).trim().toLowerCase() !== "yo'q"
          ? `<span class="fmh-badge fmh-badge-danger"><i class="fas fa-triangle-exclamation"></i> ${window.FMH_Esc(p.medical_allergies)}</span>`
          : '';
        const links = [];
        if (allowed.has('/doctor.html')) links.push(`<a class="fmh-cmd-pill" href="/doctor.html?patient_id=${pid}">EMR</a>`);
        if (allowed.has('/consultation.html')) links.push(`<a class="fmh-cmd-pill" href="/consultation.html?patient_id=${pid}">Konsultatsiya</a>`);
        if (allowed.has('/patient_dossier.html')) links.push(`<a class="fmh-cmd-pill" href="/patient_dossier.html?patient_id=${pid}">PDF</a>`);
        if (allowed.has('/crm.html')) links.push(`<a class="fmh-cmd-pill" href="/crm.html?patient_id=${pid}">CRM</a>`);
        return `
          <div class="fmh-cmd-item">
            <div class="fmh-cmd-meta">
              <span class="fmh-cmd-name">${window.FMH_Esc(p.full_name || 'Bemor')}</span>
              <span class="fmh-cmd-sub">
                <span class="font-mono">${window.FMH_Esc(p.patient_code || '')}</span>
                ${p.phone ? `<span>${window.FMH_Esc(p.phone)}</span>` : ''}
                ${allergy}
              </span>
            </div>
            <div class="fmh-cmd-links">${links.join('')}</div>
          </div>`;
      }).join('');
    }

    input.addEventListener('input', () => renderList(input.value));
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

    if (!_cachedPatients) {
      try {
        const r = await fetch('/api/crm/patients');
        if (r.ok) {
          const data = await r.json();
          _cachedPatients = Array.isArray(data) ? data : (data.patients || []);
        } else {
          _cachedPatients = [];
        }
      } catch (e) {
        _cachedPatients = [];
      }
    }
    renderList('');
  }

  if (!window.__fmhNavEventsBound) {
    window.__fmhNavEventsBound = true;
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.fmh-dept-dropdown')) {
        document.querySelectorAll('.fmh-dept-dropdown.is-open').forEach(d => {
          d.classList.remove('is-open');
          const t = d.querySelector('.fmh-dept-trigger-arrow');
          if (t) t.setAttribute('aria-expanded', 'false');
        });
      }
    });
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (_sessionData && can('crm', 'read')) {
          e.preventDefault();
          openQuickJump(_sessionData);
        }
      } else if (e.key === 'Escape') {
        document.querySelectorAll('.fmh-dept-dropdown.is-open').forEach(d => {
          d.classList.remove('is-open');
          const t = d.querySelector('.fmh-dept-trigger-arrow');
          if (t) t.setAttribute('aria-expanded', 'false');
        });
        const cmd = document.getElementById('fmh-cmd-palette');
        if (cmd) cmd.remove();
        const drw = document.getElementById('fmh-mobile-drawer');
        if (drw) drw.remove();
      }
    });
  }

  function hrefPath(a) {
    const raw = a.getAttribute('href') || '';
    if (!raw || raw.startsWith('http') || raw.startsWith('#')) return null;
    return '/' + raw.replace(/^\.?\//, '').split('?')[0];
  }

  function buildUserExtraActions() {
    const extra = document.createElement('div');
    extra.className = 'fmh-user-extra-actions';

    if (location.pathname !== '/change-password.html') {
      const pw = document.createElement('a');
      pw.href = '/change-password.html';
      pw.className = 'fmh-user-action-btn fmh-key-btn';
      pw.setAttribute('aria-label', "Parolni o'zgartirish");
      pw.title = "Parolni o'zgartirish";
      pw.innerHTML = '<i class="fas fa-key"></i>';
      extra.appendChild(pw);
    }

    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'fmh-user-action-btn fmh-logout-btn';
    out.setAttribute('aria-label', 'Tizimdan chiqish');
    out.title = 'Tizimdan chiqish';
    out.innerHTML = '<i class="fas fa-right-from-bracket"></i>';
    out.addEventListener('click', (e) => {
      e.stopPropagation();
      doLogout();
    });
    extra.appendChild(out);
    return extra;
  }

  function applyScope(session) {
    const allowed = buildAllowedSet(session);
    if (!allowed.size) return;

    renderMenu(session);

    document.querySelectorAll('.portal-nav-pill, .portal-master-nav a[href], .portal-actions-cluster a[href]').forEach(a => {
      const p = hrefPath(a);
      if (!p || !p.endsWith('.html')) return;
      if (!allowed.has(p)) a.remove();
    });

    if (session.home) {
      document.querySelectorAll('a.portal-brand').forEach(a => a.setAttribute('href', session.home));
    }

    document.querySelectorAll('a[href$=".html"]').forEach(a => {
      if (a.classList.contains('portal-brand')) return;
      const p = hrefPath(a);
      if (!p || p === '/login.html' || p === '/change-password.html') return;
      if (!allowed.has(p)) {
        const card = a.closest('.super-module-card, .module-card, .super-grid-item');
        (card || a).remove();
      }
    });

    // Enforce declarative data-fmh-perm="module:write" read-only gating across portals
    document.querySelectorAll('[data-fmh-perm]').forEach(el => {
      const spec = el.getAttribute('data-fmh-perm') || '';
      const [mod, act] = spec.split(':');
      if (mod && !can(mod, act || 'write')) {
        el.classList.add('fmh-readonly-hidden');
        if ('disabled' in el) el.disabled = true;
      }
    });

    const cluster = document.querySelector('.portal-actions-cluster');
    if (cluster) {
      // Mobile Drawer trigger
      if (!cluster.querySelector('.fmh-mobile-nav-btn')) {
        const mBtn = document.createElement('button');
        mBtn.type = 'button';
        mBtn.className = 'fmh-mobile-nav-btn';
        mBtn.setAttribute('aria-label', 'Menyuni ochish');
        mBtn.innerHTML = '<i class="fas fa-bars"></i>';
        mBtn.addEventListener('click', () => openMobileDrawer(session));
        cluster.appendChild(mBtn);
      }

      // Ctrl+K Quick Patient Jump trigger for roles with CRM read access
      if (can('crm', 'read') && !cluster.querySelector('.fmh-quickjump-btn')) {
        const qBtn = document.createElement('button');
        qBtn.type = 'button';
        qBtn.className = 'fmh-quickjump-btn';
        qBtn.title = 'Tezkor bemor qidiruvi (Ctrl+K)';
        qBtn.setAttribute('aria-label', 'Tezkor bemor qidiruvi');
        qBtn.innerHTML = '<i class="fas fa-magnifying-glass"></i><span>Bemor</span><kbd>Ctrl+K</kbd>';
        qBtn.addEventListener('click', () => openQuickJump(session));
        cluster.insertBefore(qBtn, cluster.firstChild);
      }

      const existingWidget = cluster.querySelector('.user-role-widget');
      if (existingWidget) {
        existingWidget.classList.add('fmh-identity-capsule');
        if (!existingWidget.querySelector('.fmh-user-extra-actions')) {
          existingWidget.appendChild(buildUserExtraActions());
        }
      } else if (!document.getElementById('fmh-session-chip')) {
        const chip = document.createElement('div');
        chip.id = 'fmh-session-chip';
        chip.className = 'fmh-session-chip fmh-identity-capsule';

        const u = session.user || {};
        const name = u.full_name || u.username || '';
        const role = session.role_label || u.role || '';

        const avatar = document.createElement('span');
        avatar.className = 'user-avatar-badge';
        avatar.textContent = '\uD83D\uDC64';

        const label = document.createElement('span');
        label.className = 'user-display-name';
        label.textContent = name;
        chip.title = role ? name + ' — ' + role : name;

        chip.appendChild(avatar);
        chip.appendChild(label);
        chip.appendChild(buildUserExtraActions());
        cluster.appendChild(chip);
      }
    }
  }

  function start() {
    hydrateEmptyShellHeader();
    fetch('/api/auth/session')
      .then(r => r.ok ? r.json() : null)
      .then(s => {
        _sessionData = s;
        if (_resolveSession) _resolveSession(s);
        if (!s || !s.authenticated) { releaseNav(); return; }
        if (s.must_change_password && location.pathname !== '/change-password.html') {
          location.replace('/change-password.html');
          return;
        }
        applyScope(s);
        releaseNav();
        // Refresh official clinic profile silently once per page
        fetch('/api/settings/clinic-profile')
          .then(r => r.ok ? r.json() : null)
          .then(prof => { if (prof && prof.name) Object.assign(window.FMH_ClinicProfile, prof); })
          .catch(() => {});
      })
      .catch(() => {
        if (_resolveSession) _resolveSession(null);
        releaseNav();
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
