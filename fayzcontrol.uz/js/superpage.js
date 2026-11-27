/**
 * Fayz Medical House — Executive Command Center (superpage.html)
 * 100% live MySQL telemetry, strict RBAC gating (zero 403s for any role),
 * zero localStorage ghost state, and complete Pricing / Users / Audit Admin controls.
 */
(function () {
  'use strict';

  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const showToast = (msg, type = 'success') => {
    if (window.FMH_Toast) window.FMH_Toast(msg, type);
  };

  const formatUZS = n => (Math.round(Number(n) || 0)).toLocaleString('uz-UZ') + " so'm";

  const PORTAL_CARDS = [
    { key: '/reception.html', dept: 'Qabul', name: 'Qabulxona & Triaj', icon: 'fa-concierge-bell', tone: 'primary', desc: "Yangi bemorlar qabuli, ambulator kurslar, navbat va sayt arizalari" },
    { key: '/crm.html', dept: 'Qabul', name: 'Bemorlar CRM Reestri', icon: 'fa-address-book', tone: 'danger', desc: "Bemorlar kartotekasi, tarixiy qabullar, allergiya va Excel eksport" },
    { key: '/doctor.html', dept: 'Klinika', name: 'Shifokor Posti (EMR)', icon: 'fa-user-md', tone: 'primary', desc: "Anamnez, XKT-10 tashxis, dori tayinlash, kundalik ko'rik va epikriz" },
    { key: '/consultation.html', dept: 'Klinika', name: 'Konsultatsiya & Reja', icon: 'fa-user-doctor', tone: 'info', desc: "6 bo'limli narkologik/psixiatrik baholash va davolash rejasi" },
    { key: '/ward.html', dept: 'Klinika', name: "Statsionar Ko'rigi", icon: 'fa-stethoscope', tone: 'teal', desc: "Statsionarda yotgan bemorlarning kunlik shifokor ko'rigi" },
    { key: '/nurse.html', dept: 'Klinika', name: 'Hamshira Posti (eMAR)', icon: 'fa-syringe', tone: 'teal', desc: "Dori berish jadvali, vital ko'rsatkichlar va smena qaydlari" },
    { key: '/medical_blank.html', dept: 'Klinika', name: 'A4 Tibbiy Blanklar', icon: 'fa-file-lines', tone: 'info', desc: "Rasmiy A4 tibbiy anamnez va konsultatsiya blankalari" },
    { key: '/patient_dossier.html', dept: 'Klinika', name: 'PDF Dossye & Tarix', icon: 'fa-file-pdf', tone: 'danger', desc: "Bemorlarning 2–4 sahifali rasmiy PDF kasallik tarixi arxivi" },
    { key: '/building_management.html', dept: 'Statsionar', name: 'Palatalar CAD Xaritasi', icon: 'fa-bed', tone: 'teal', desc: "Palatalar va karavotlar bandligi, ko'chirish va chiqarish" },
    { key: '/duty_schedule.html', dept: 'Statsionar', name: '24/7 Navbatchilik', icon: 'fa-calendar-check', tone: 'info', desc: "Shifokor, hamshira va sanitarkalar oylik smena jadvali" },
    { key: '/accounting.html', dept: 'Moliya', name: 'Buxgalteriya & Kassa', icon: 'fa-coins', tone: 'success', desc: "Bemorlar hisobi, to'lovlar, xarajatlar, inkasso va bonuslar" },
    { key: '/warehouse.html', dept: 'Moliya', name: 'Tibbiy Ombor (FEFO)', icon: 'fa-boxes-stacked', tone: 'warning', desc: "Dori va sarflanuvchi materiallar kirim/chiqim, partiyalar nazorati" },
    { key: '/owner.html', dept: 'Moliya', name: 'Rahbar Pul Oqimi', icon: 'fa-chart-line', tone: 'success', desc: "Klinika egasi uchun daromad-xarajat tahlili va shaxsiy hisob" },
    { key: '/hr.html', dept: 'Boshqaruv', name: 'HR & Kadrlar', icon: 'fa-users-cog', tone: 'info', desc: "Xodimlar reestri, T-13 davomat tabeli va oylik maosh hisobi" }
  ];

  const PRICE_INPUTS = {
    'price-standard-shared': 'statsionar_shared',
    'price-vip-solo': 'statsionar_full_room',
    'price-daycare': 'kunlik_statsionar',
    'price-ambulator-1': 'ambulator_1',
    'price-ambulator-2': 'ambulator_2',
    'price-consultation': 'consultation'
  };

  const DUTY_TARIFF_INPUTS = {
    'price-duty-doctor-night': 'doctor_night',
    'price-duty-nurse-24h': 'nurse_24h',
    'price-duty-sanitar-24h': 'sanitar_24h'
  };

  const AUDIT_ACTION_LABELS = {
    CREATE: 'Yaratildi', UPDATE: "O'zgartirildi", DELETE: "O'chirildi",
    CHECK_IN: 'Joylashtirildi', CHECK_OUT: 'Chiqarildi', TRANSFER: "Ko'chirildi",
    PAYMENT_RECEIVED: "To'lov", LOGIN: 'Kirdi', LOGIN_FAILED: 'Kirish xatosi',
    LOGOUT: 'Chiqdi', ACCESS_DENIED: 'Rad etildi', PASSWORD_CHANGED: "Parol o'zgardi",
    POST_RECEIPT: 'Kirim tasdiqlandi', CANCEL: 'Bekor qilindi', REVERSE: 'Qaytarildi'
  };

  let session = null;
  let pricingConfig = { packages: {}, duty_tariffs: {}, additional_services: [] };
  let adminRoles = [];
  let adminStaff = [];
  let adminUsers = [];
  const auditState = { offset: 0, total: 0, facetsLoaded: false, busy: false };

  function can(mod, act = 'read') {
    return window.FMH_Session ? window.FMH_Session.can(mod, act) : false;
  }

  async function readError(res, fallback) {
    try {
      const d = await res.json();
      return (d && (d.error || d.detail)) || fallback;
    } catch (_) {
      return fallback;
    }
  }

  // ---------- Modals ----------
  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.hidden = false;
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
    if (id === 'super-user-password-modal') {
      const v = document.getElementById('user-pw-value');
      if (v) v.value = '';
    }
  }

  // ---------- Launchpad & Hero ----------
  function renderHero(sess) {
    const u = (sess && sess.user) || {};
    const greet = document.getElementById('cmd-greeting');
    if (greet && u.full_name) {
      greet.textContent = `Xush kelibsiz, ${u.full_name}`;
    }
    const sub = document.getElementById('cmd-date-subtitle');
    if (sub) {
      const today = new Date().toLocaleDateString('uz-UZ', {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
      });
      const roleLbl = (sess && sess.role_label) || u.role || '';
      sub.textContent = `${today}${roleLbl ? ' · ' + roleLbl : ''}`;
    }
  }

  function renderLaunchpad(sess) {
    const grid = document.getElementById('cmd-launchpad-grid');
    if (!grid) return;
    const allowed = new Set((sess && sess.pages) || []);
    const cards = PORTAL_CARDS.filter(c => allowed.has(c.key));
    if (!cards.length) {
      grid.innerHTML = '<p class="cmd-muted">Sizga biriktirilgan qo\'shimcha portallar mavjud emas.</p>';
      return;
    }
    grid.innerHTML = cards.map(c => `
      <a class="cmd-portal-card" href="${esc(c.key)}" data-tone="${esc(c.tone)}">
        <div class="cmd-portal-icon"><i class="fas ${esc(c.icon)}"></i></div>
        <div class="cmd-portal-body">
          <span class="cmd-portal-dept">${esc(c.dept)}</span>
          <span class="cmd-portal-name">${esc(c.name)}</span>
          <span class="cmd-portal-desc">${esc(c.desc)}</span>
        </div>
      </a>
    `).join('');
  }

  // ---------- Live Telemetry ----------
  async function loadSummary() {
    try {
      const res = await fetch('/api/stats/summary');
      if (!res.ok) return;
      const d = await res.json();

      const occ = Number(d.occupied_beds || 0);
      const tot = Number(d.total_beds || 14);
      const avail = Number(d.available_beds != null ? d.available_beds : Math.max(0, tot - occ));
      const pct = tot > 0 ? Math.min(100, Math.round((occ / tot) * 100)) : 0;

      const ratioEl = document.getElementById('kpi-beds-ratio');
      if (ratioEl) ratioEl.textContent = `${occ} / ${tot}`;
      const barEl = document.getElementById('kpi-beds-bar');
      if (barEl) barEl.style.width = `${pct}%`;
      const bedsSub = document.getElementById('kpi-beds-sub');
      if (bedsSub) bedsSub.textContent = `Bandlik: ${pct}% · Bo'sh o'rinlar: ${avail} ta`;

      const aptsEl = document.getElementById('kpi-today-apts');
      if (aptsEl) aptsEl.textContent = `${Number(d.today_appointments || 0)} ta`;
      const recSub = document.getElementById('kpi-reception-sub');
      if (recSub) recSub.textContent = `Ambulator: ${Number(d.today_walkins || 0)} · Yangi qo'ng'iroq: ${Number(d.new_calls || 0)}`;

      if (can('accounting', 'read') || can('owner', 'read')) {
        const finCard = document.getElementById('kpi-card-finance');
        if (finCard) finCard.classList.remove('fmh-readonly-hidden');
        const colEl = document.getElementById('kpi-collected');
        if (colEl) colEl.textContent = formatUZS(d.total_revenue_collected || 0);
        const finSub = document.getElementById('kpi-finance-sub');
        if (finSub) finSub.textContent = `Naqd kassa: ${formatUZS(d.cash_in_hand || 0)} · Sof: ${formatUZS(d.net_profit || 0)}`;
      }

      const stEl = document.getElementById('kpi-staff-total');
      if (stEl) stEl.textContent = `${Number(d.total_staff || 0)} nafar`;
      const stockSub = document.getElementById('kpi-stock-sub');
      if (stockSub) {
        stockSub.textContent = `Shifokor: ${Number(d.active_doctors || 0)} · Hamshira: ${Number(d.active_nurses || 0)} · Kam qoldiq: ${Number(d.low_stock_meds || 0)}`;
      }

      renderBuildings(d.buildings || []);
    } catch (e) {
      showToast("Klinika statistikasini yuklab bo'lmadi.", 'warning');
    }
  }

  function renderBuildings(buildings) {
    const host = document.getElementById('cmd-buildings-body');
    if (!host) return;
    if (!Array.isArray(buildings) || !buildings.length) {
      host.innerHTML = '<p class="cmd-muted">Binolar bo\'yicha ma\'lumot topilmadi.</p>';
      return;
    }
    host.innerHTML = '<div class="cmd-bldg-list">' + buildings.map(b => {
      const bNum = Number(b.building_number || 1);
      const tot = Number(b.total_beds || 0);
      const occ = Number(b.occupied_beds || 0);
      const av = Number(b.available_beds || 0);
      const pct = tot > 0 ? Math.min(100, Math.round((occ / tot) * 100)) : 0;
      return `
        <div class="cmd-bldg-row">
          <div class="cmd-bldg-top">
            <span>${bNum}-Bino</span>
            <span class="tabular-nums">${occ} / ${tot} band (${av} bo'sh)</span>
          </div>
          <div class="cmd-progress-track"><div class="cmd-progress-fill" style="width:${pct}%"></div></div>
        </div>`;
    }).join('') + '</div>';
  }

  async function loadTodayDuty() {
    const host = document.getElementById('cmd-duty-body');
    if (!host) return;
    try {
      const res = await fetch('/api/duty-schedule');
      if (!res.ok) {
        host.innerHTML = '<p class="cmd-muted">Navbatchilik jadvali yuklanmadi.</p>';
        return;
      }
      const data = await res.json();
      const todayIso = new Date().toISOString().slice(0, 10);
      const shifts = Array.isArray(data.shifts) ? data.shifts : [];
      const row = shifts.find(s => String(s.date || '').slice(0, 10) === todayIso);
      if (!row) {
        host.innerHTML = `<p class="cmd-muted">Bugun (${esc(todayIso)}) uchun tasdiqlangan navbatchilik smenasi kiritilmagan.</p>`;
        return;
      }
      const items = [
        ['Tungi shifokor', row.doctor_night],
        ['1-Qavat hamshira', row.nurse_primary],
        ['2-Qavat hamshira', row.nurse_secondary],
        ['Sanitarka (24 soat)', row.sanitar_primary]
      ].filter(([, v]) => v);
      host.innerHTML = items.length
        ? '<div class="cmd-duty-list">' + items.map(([role, name]) => `
            <div class="cmd-duty-row">
              <span class="cmd-duty-role">${esc(role)}</span>
              <span class="cmd-duty-name">${esc(name)}</span>
            </div>`).join('') + '</div>'
        : '<p class="cmd-muted">Bugungi smenada xodim belgilanmagan.</p>';
    } catch (e) {
      host.innerHTML = '<p class="cmd-muted">Navbatchilik jadvalini yuklashda xatolik.</p>';
    }
  }

  // ---------- Admin Panel: Pricing, Users, Audit ----------
  function setupAdminAccess() {
    const canPrice = can('accounting', 'write');
    const canUsersRead = can('admin', 'read');
    const canUsersWrite = can('admin', 'write');
    if (!canPrice && !canUsersRead) return;

    const panel = document.getElementById('cmd-admin-panel');
    const openBtn = document.getElementById('btn-open-admin');
    if (panel) panel.classList.remove('fmh-readonly-hidden');
    if (openBtn) openBtn.classList.remove('fmh-readonly-hidden');

    if (canUsersRead) {
      document.getElementById('tab-btn-users')?.classList.remove('fmh-readonly-hidden');
      document.getElementById('tab-btn-audit')?.classList.remove('fmh-readonly-hidden');
    }
    if (canUsersWrite) {
      document.getElementById('admin-create-user-form')?.classList.remove('fmh-readonly-hidden');
    }
    if (!canPrice) {
      document.getElementById('tab-btn-pricing')?.classList.add('fmh-readonly-hidden');
      switchAdminTab('users');
    } else {
      loadPricingTab();
    }
  }

  function switchAdminTab(name) {
    document.querySelectorAll('.cmd-tab').forEach(b => b.classList.toggle('active', b.dataset.adminTab === name));
    document.querySelectorAll('.cmd-tab-pane').forEach(p => p.classList.toggle('active', p.id === `admin-tab-${name}`));
    if (name === 'pricing') loadPricingTab();
    else if (name === 'users') renderAdminUsersTab();
    else if (name === 'audit') renderAuditTab();
  }

  async function loadPricingTab() {
    try {
      const res = await fetch('/api/settings/pricing');
      if (!res.ok) return;
      pricingConfig = await res.json();
      Object.entries(PRICE_INPUTS).forEach(([inputId, pkgKey]) => {
        const el = document.getElementById(inputId);
        const pkg = pricingConfig.packages && pricingConfig.packages[pkgKey];
        if (el && pkg && pkg.daily_rate != null) el.value = pkg.daily_rate;
      });
      Object.entries(DUTY_TARIFF_INPUTS).forEach(([inputId, tKey]) => {
        const el = document.getElementById(inputId);
        const dt = pricingConfig.duty_tariffs || {};
        if (el && dt[tKey] != null) el.value = dt[tKey];
      });
      renderServicesTable();
    } catch (e) {}
  }

  function renderServicesTable() {
    const tbody = document.getElementById('admin-services-table-body');
    if (!tbody) return;
    const services = Array.isArray(pricingConfig.additional_services) ? pricingConfig.additional_services : [];
    if (!services.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="cmd-muted-cell">Qo\'shimcha xizmatlar mavjud emas.</td></tr>';
      return;
    }
    tbody.innerHTML = services.map(s => `
      <tr>
        <td><strong>${esc(s.name)}</strong></td>
        <td><span class="fmh-badge fmh-badge-info">${esc(s.category || 'Muolaja')}</span></td>
        <td class="tabular-nums"><strong>${formatUZS(s.price)}</strong></td>
        <td>
          <button type="button" class="fmh-btn fmh-btn-sm" data-del-svc="${esc(s.id)}" aria-label="O'chirish">
            <i class="fas fa-trash"></i>
          </button>
        </td>
      </tr>
    `).join('');
  }

  async function savePricingSettings(e) {
    if (e) e.preventDefault();
    const packages = {};
    for (const [inputId, pkgKey] of Object.entries(PRICE_INPUTS)) {
      const el = document.getElementById(inputId);
      if (!el) continue;
      const val = Number(el.value);
      if (!Number.isFinite(val) || val < 0) {
        showToast("Narx noto'g'ri kiritilgan.", 'warning');
        el.focus();
        return false;
      }
      packages[pkgKey] = { daily_rate: val };
      const existingName = pricingConfig.packages && pricingConfig.packages[pkgKey] && pricingConfig.packages[pkgKey].name_uz;
      if (existingName) packages[pkgKey].name_uz = existingName;
    }

    const dutyTariffs = {};
    for (const [inputId, tKey] of Object.entries(DUTY_TARIFF_INPUTS)) {
      const el = document.getElementById(inputId);
      if (!el) continue;
      const val = Number(el.value);
      if (!Number.isFinite(val) || val < 0) {
        showToast("Navbatchilik tarifi noto'g'ri.", 'warning');
        el.focus();
        return false;
      }
      dutyTariffs[tKey] = val;
    }

    try {
      const res = await fetch('/api/settings/pricing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packages,
          duty_tariffs: dutyTariffs,
          additional_services: pricingConfig.additional_services || []
        })
      });
      if (!res.ok) {
        showToast(await readError(res, "Narxlarni saqlab bo'lmadi."), 'danger');
        return false;
      }
      if (window.FMH_Pricing && window.FMH_Pricing.reload) await window.FMH_Pricing.reload();
      await loadPricingTab();
      showToast("Narxlar va tariflar muvaffaqiyatli saqlandi.", 'success');
      return true;
    } catch (_) {
      showToast("Server bilan aloqa xatoligi.", 'danger');
      return false;
    }
  }

  async function handleAddService(e) {
    e.preventDefault();
    const name = (document.getElementById('svc-name').value || '').trim();
    const category = document.getElementById('svc-category').value || 'Muolaja';
    const price = Number(document.getElementById('svc-price').value);
    if (!name || !Number.isFinite(price) || price < 0) {
      showToast("Xizmat nomi va to'g'ri narxini kiriting.", 'warning');
      return;
    }
    pricingConfig.additional_services = pricingConfig.additional_services || [];
    pricingConfig.additional_services.push({
      id: `SRV-${Date.now().toString(36).toUpperCase()}`,
      name, category, price
    });
    const ok = await savePricingSettings();
    if (ok) {
      document.getElementById('form-add-service').reset();
      closeModal('modal-add-service');
    }
  }

  async function deleteService(id) {
    const ok = await window.fmhConfirm({
      title: "Xizmatni o'chirish",
      message: "Ushbu qo'shimcha xizmatni tariflar ro'yxatidan o'chirmoqchimisiz?",
      confirmText: "O'chirish", cancelText: "Bekor qilish", type: 'danger'
    });
    if (!ok) return;
    pricingConfig.additional_services = (pricingConfig.additional_services || []).filter(s => String(s.id) !== String(id));
    await savePricingSettings();
  }

  // --- Users Management ---
  function roleLabel(key) {
    const r = adminRoles.find(x => x.key === key);
    return r ? r.label : key;
  }

  async function loadAdminLookups() {
    if (!adminRoles.length) {
      try {
        const res = await fetch('/api/users/roles');
        if (res.ok) {
          adminRoles = await res.json();
          const opts = adminRoles.map(r => `<option value="${esc(r.key)}">${esc(r.label)} (${esc(r.key)})</option>`).join('');
          const reg = document.getElementById('reg-role');
          if (reg) reg.innerHTML = '<option value="">— Rolni tanlang —</option>' + opts;
          const edit = document.getElementById('user-edit-role');
          if (edit) edit.innerHTML = opts;
        }
      } catch (_) {}
    }
    try {
      const res = await fetch('/api/staff');
      if (res.ok) {
        adminStaff = await res.json();
        const opts = '<option value="">— Bog\'lanmagan —</option>' + adminStaff.map(s =>
          `<option value="${esc(s.id)}">${esc(s.full_name || s.id)} (${esc(s.role || '')})</option>`).join('');
        ['reg-staff', 'user-edit-staff'].forEach(id => {
          const el = document.getElementById(id);
          if (el) { const prev = el.value; el.innerHTML = opts; el.value = prev; }
        });
      }
    } catch (_) {}
  }

  async function renderAdminUsersTab() {
    const tbody = document.getElementById('admin-users-table-body');
    if (!tbody || !can('admin', 'read')) return;
    await loadAdminLookups();
    const canWrite = can('admin', 'write');
    try {
      const res = await fetch('/api/users');
      if (!res.ok) {
        tbody.innerHTML = `<tr><td colspan="5" class="cmd-muted-cell">${esc(await readError(res, "Yuklab bo'lmadi"))}</td></tr>`;
        return;
      }
      adminUsers = await res.json();
      if (!adminUsers.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="cmd-muted-cell">Foydalanuvchilar topilmadi.</td></tr>';
        return;
      }
      tbody.innerHTML = adminUsers.map(u => {
        const active = u.is_active !== false;
        const uid = esc(u.id || u.username);
        const actions = canWrite ? `
          <div class="cmd-user-actions">
            <button type="button" class="fmh-btn fmh-btn-sm" data-user-action="edit" data-uid="${uid}" title="Tahrirlash"><i class="fas fa-pen"></i></button>
            ${u.protected ? '<span class="fmh-badge fmh-badge-muted">Himoyalangan</span>' : `
              <button type="button" class="fmh-btn fmh-btn-sm" data-user-action="reset" data-uid="${uid}" title="Parolni tiklash"><i class="fas fa-key"></i></button>
              <button type="button" class="fmh-btn fmh-btn-sm fmh-btn-danger" data-user-action="delete" data-uid="${uid}" title="O'chirish"><i class="fas fa-trash"></i></button>
            `}
          </div>` : '<span class="fmh-badge fmh-badge-muted">Faqat ko\'rish</span>';
        return `
          <tr>
            <td class="font-mono"><strong>${esc(u.username)}</strong></td>
            <td><strong>${esc(u.full_name)}</strong><br><small class="cmd-muted">${esc(u.phone || '')}${u.staff_id ? ' · ' + esc(u.staff_id) : ''}</small></td>
            <td><span class="fmh-badge fmh-badge-primary">${esc(roleLabel(u.role))}</span></td>
            <td>
              ${active ? '<span class="fmh-badge fmh-badge-success">Faol</span>' : '<span class="fmh-badge fmh-badge-danger">Bloklangan</span>'}
              ${u.must_change_password ? ' <span class="fmh-badge fmh-badge-warning">Parol yangilanmagan</span>' : ''}
            </td>
            <td>${actions}</td>
          </tr>`;
      }).join('');
    } catch (_) {
      tbody.innerHTML = '<tr><td colspan="5" class="cmd-muted-cell">Server bilan aloqa xatoligi.</td></tr>';
    }
  }

  function showOneTimePassword(username, password) {
    document.getElementById('user-pw-username').textContent = username || '';
    const v = document.getElementById('user-pw-value');
    v.value = password || '';
    openModal('super-user-password-modal');
    v.focus();
    v.select();
  }

  async function handleCreateUser(e) {
    e.preventDefault();
    const payload = {
      username: document.getElementById('reg-username').value.trim(),
      full_name: document.getElementById('reg-fullname').value.trim(),
      role: document.getElementById('reg-role').value,
      phone: document.getElementById('reg-phone').value.trim()
    };
    const pw = document.getElementById('reg-password').value;
    const stf = document.getElementById('reg-staff').value;
    if (pw) payload.password = pw;
    if (stf) payload.staff_id = stf;
    if (!payload.username || !payload.full_name || !payload.role) {
      showToast("Login, F.I.Sh va rolni to'ldiring.", 'warning');
      return;
    }
    const res = await fetch('/api/users', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      showToast(await readError(res, "Foydalanuvchi yaratilmadi."), 'danger');
      return;
    }
    const data = await res.json().catch(() => ({}));
    document.getElementById('admin-create-user-form').reset();
    showToast(`<strong>${esc(payload.full_name)}</strong> yaratildi.`, 'success');
    if (data.temporary_password) showOneTimePassword(payload.username, data.temporary_password);
    renderAdminUsersTab();
  }

  async function openUserEdit(uid) {
    const u = adminUsers.find(x => x.id === uid || x.username === uid);
    if (!u) return;
    await loadAdminLookups();
    document.getElementById('user-edit-id').value = u.id || u.username;
    document.getElementById('user-edit-username').textContent = u.username || '';
    document.getElementById('user-edit-fullname').value = u.full_name || '';
    document.getElementById('user-edit-phone').value = u.phone || '';
    const roleSel = document.getElementById('user-edit-role');
    roleSel.value = u.role || '';
    roleSel.disabled = !!u.protected;
    const staffSel = document.getElementById('user-edit-staff');
    if (u.staff_id && !Array.from(staffSel.options).some(o => o.value === u.staff_id)) {
      staffSel.insertAdjacentHTML('beforeend', `<option value="${esc(u.staff_id)}">${esc(u.staff_id)} (faol emas)</option>`);
    }
    staffSel.value = u.staff_id || '';
    const actSel = document.getElementById('user-edit-active');
    actSel.value = u.is_active === false ? '0' : '1';
    actSel.disabled = !!u.protected;
    document.getElementById('user-edit-protected-note').hidden = !u.protected;
    openModal('super-user-edit-modal');
  }

  async function handleUserEdit(e) {
    e.preventDefault();
    const uid = document.getElementById('user-edit-id').value;
    const u = adminUsers.find(x => x.id === uid || x.username === uid);
    if (!u) return;
    const payload = {};
    const fullName = document.getElementById('user-edit-fullname').value.trim();
    const phone = document.getElementById('user-edit-phone').value.trim();
    const role = document.getElementById('user-edit-role').value;
    const staffId = document.getElementById('user-edit-staff').value;
    const active = document.getElementById('user-edit-active').value === '1';
    if (fullName !== (u.full_name || '')) payload.full_name = fullName;
    if (phone !== (u.phone || '')) payload.phone = phone;
    if (staffId !== (u.staff_id || '')) payload.staff_id = staffId;
    if (!u.protected) {
      if (role !== u.role) payload.role = role;
      if (active !== (u.is_active !== false)) payload.is_active = active;
    }
    if (!Object.keys(payload).length) { closeModal('super-user-edit-modal'); return; }
    const res = await fetch(`/api/users/${encodeURIComponent(uid)}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      showToast(await readError(res, "Saqlab bo'lmadi."), 'danger');
      return;
    }
    closeModal('super-user-edit-modal');
    showToast("Foydalanuvchi yangilandi.", 'success');
    renderAdminUsersTab();
  }

  async function resetUserPassword(uid) {
    const u = adminUsers.find(x => x.id === uid || x.username === uid);
    const ok = await window.fmhConfirm({
      title: 'Parolni tiklash',
      message: `<strong>${esc(u ? u.username : uid)}</strong> uchun yangi bir martalik parol yaratilsinmi? Ochiq sessiyalar yopiladi.`,
      confirmText: 'Tiklash', cancelText: 'Bekor qilish', type: 'warning'
    });
    if (!ok) return;
    const res = await fetch(`/api/users/${encodeURIComponent(uid)}/reset-password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    if (!res.ok) { showToast(await readError(res, "Parolni tiklab bo'lmadi."), 'danger'); return; }
    const data = await res.json();
    showOneTimePassword(data.username || uid, data.temporary_password);
    renderAdminUsersTab();
  }

  async function deleteUser(uid) {
    const ok = await window.fmhConfirm({
      title: "Foydalanuvchini o'chirish",
      message: "Ushbu foydalanuvchi hisobini butunlay o'chirmoqchimisiz?",
      confirmText: "O'chirish", cancelText: "Bekor qilish", type: 'danger'
    });
    if (!ok) return;
    const res = await fetch(`/api/users/${encodeURIComponent(uid)}`, { method: 'DELETE' });
    if (!res.ok) { showToast(await readError(res, "O'chirib bo'lmadi."), 'danger'); return; }
    showToast("Foydalanuvchi o'chirildi.", 'info');
    renderAdminUsersTab();
  }

  // --- Audit Trail ---
  async function renderAuditTab() {
    const tbody = document.getElementById('admin-audit-table-body');
    if (!tbody || auditState.busy || !can('admin', 'read')) return;
    auditState.busy = true;
    const val = id => (document.getElementById(id) || {}).value || '';
    const params = new URLSearchParams();
    ['from', 'to', 'user', 'entity', 'action', 'q'].forEach(k => {
      const v = val('audit-' + k).trim();
      if (v) params.set(k, v);
    });
    params.set('offset', String(auditState.offset));
    params.set('limit', '50');
    if (!auditState.facetsLoaded) params.set('facets', '1');
    try {
      const res = await fetch('/api/audit?' + params.toString());
      if (!res.ok) {
        tbody.innerHTML = `<tr><td colspan="6" class="cmd-muted-cell">${esc(await readError(res, "Jurnal yuklanmadi"))}</td></tr>`;
        return;
      }
      const data = await res.json();
      if (data.entities) {
        const ent = document.getElementById('audit-entity');
        ent.innerHTML = '<option value="">Barchasi</option>' + data.entities.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
        const act = document.getElementById('audit-action');
        act.innerHTML = '<option value="">Barchasi</option>' + (data.actions || []).map(x => `<option value="${esc(x)}">${esc(AUDIT_ACTION_LABELS[x] || x)}</option>`).join('');
        auditState.facetsLoaded = true;
      }
      auditState.total = Number(data.total || 0);
      const rows = data.rows || [];
      tbody.innerHTML = rows.length ? rows.map(r => `
        <tr>
          <td class="tabular-nums font-mono">${esc(r.timestamp)}</td>
          <td><strong>${esc(r.actor || '—')}</strong><br><small class="cmd-muted">${esc(r.actor_role || '')}${r.ip ? ' · ' + esc(r.ip) : ''}</small></td>
          <td><span class="fmh-badge fmh-badge-muted">${esc(AUDIT_ACTION_LABELS[r.action] || r.action)}</span></td>
          <td>${esc(r.entity)}</td>
          <td class="font-mono">${esc(r.entity_id)}</td>
          <td>${esc(r.summary || '')}</td>
        </tr>`).join('')
        : '<tr><td colspan="6" class="cmd-muted-cell">Mos yozuv topilmadi.</td></tr>';
      const first = rows.length ? auditState.offset + 1 : 0;
      const last = auditState.offset + rows.length;
      document.getElementById('audit-page-info').textContent = `${first}–${last} / ${auditState.total}`;
      document.getElementById('audit-prev').disabled = auditState.offset <= 0;
      document.getElementById('audit-next').disabled = auditState.offset + 50 >= auditState.total;
    } catch (_) {
      tbody.innerHTML = '<tr><td colspan="6" class="cmd-muted-cell">Server bilan aloqa xatoligi.</td></tr>';
    } finally {
      auditState.busy = false;
    }
  }

  // ---------- Event Binding & Boot ----------
  function bindEvents() {
    document.getElementById('btn-cmd-refresh')?.addEventListener('click', () => {
      loadSummary();
      loadTodayDuty();
      showToast("Ko'rsatkichlar yangilandi.", 'info', { duration: 1800 });
    });
    document.getElementById('btn-open-admin')?.addEventListener('click', () => {
      document.getElementById('cmd-admin-panel')?.scrollIntoView({ behavior: 'smooth' });
    });
    document.querySelectorAll('.cmd-tab').forEach(btn => {
      btn.addEventListener('click', () => switchAdminTab(btn.dataset.adminTab));
    });
    document.getElementById('pricing-settings-form')?.addEventListener('submit', savePricingSettings);
    document.getElementById('btn-open-add-service')?.addEventListener('click', () => openModal('modal-add-service'));
    document.getElementById('form-add-service')?.addEventListener('submit', handleAddService);
    document.getElementById('admin-services-table-body')?.addEventListener('click', e => {
      const btn = e.target.closest('button[data-del-svc]');
      if (btn) deleteService(btn.dataset.delSvc);
    });
    document.getElementById('admin-create-user-form')?.addEventListener('submit', handleCreateUser);
    document.getElementById('admin-users-table-body')?.addEventListener('click', e => {
      const btn = e.target.closest('button[data-user-action]');
      if (!btn) return;
      const uid = btn.dataset.uid;
      if (btn.dataset.userAction === 'edit') openUserEdit(uid);
      else if (btn.dataset.userAction === 'reset') resetUserPassword(uid);
      else if (btn.dataset.userAction === 'delete') deleteUser(uid);
    });
    document.getElementById('form-user-edit')?.addEventListener('submit', handleUserEdit);
    document.getElementById('btn-copy-otp')?.addEventListener('click', async () => {
      const v = document.getElementById('user-pw-value');
      if (!v || !v.value) return;
      try { await navigator.clipboard.writeText(v.value); } catch (_) { v.select(); }
      showToast('Parol nusxalandi.', 'success');
    });
    document.getElementById('admin-audit-filter-form')?.addEventListener('submit', e => {
      e.preventDefault();
      auditState.offset = 0;
      renderAuditTab();
    });
    document.getElementById('btn-audit-reset')?.addEventListener('click', () => {
      document.getElementById('admin-audit-filter-form')?.reset();
      auditState.offset = 0;
      renderAuditTab();
    });
    document.getElementById('audit-prev')?.addEventListener('click', () => {
      if (auditState.offset >= 50) { auditState.offset -= 50; renderAuditTab(); }
    });
    document.getElementById('audit-next')?.addEventListener('click', () => {
      if (auditState.offset + 50 < auditState.total) { auditState.offset += 50; renderAuditTab(); }
    });
    document.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.cmd-modal-backdrop').forEach(bd => {
      bd.addEventListener('click', e => { if (e.target === bd) closeModal(bd.id); });
    });
  }

  async function init() {
    bindEvents();
    session = window.FMH_Session ? await window.FMH_Session.ready : null;
    if (!session || !session.authenticated) return;
    renderHero(session);
    renderLaunchpad(session);
    setupAdminAccess();
    loadSummary();
    loadTodayDuty();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
