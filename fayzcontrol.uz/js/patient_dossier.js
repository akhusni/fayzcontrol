/**
 * Fayz Medical House — Patient Dossier Windows File Explorer & Registry Portal
 * Displays all clinic patients (Last-Came-First-Served / LIFO order),
 * provides direct download and preview for Section A, B, C, D, and the unified full dossier.
 */

(function () {
  'use strict';

  // Global State
  const state = {
    patients: [],
    filteredPatients: [],
    activeFilter: 'treating', // 'treating' | 'discharged' | 'all' | 'outpatient'
    searchTerm: '',
    isLoading: false
  };

  // DOM Elements
  const el = {};

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  function init() {
    cacheElements();
    bindEvents();
    fetchPatients();
  }

  function cacheElements() {
    el.searchInput = document.getElementById('patient-search-input');
    el.btnClearSearch = document.getElementById('btn-clear-search');
    el.filterBtns = document.querySelectorAll('.filter-btn');
    el.btnRefresh = document.getElementById('btn-refresh-list');
    el.tbody = document.getElementById('registry-table-tbody');
    el.showingCount = document.getElementById('table-showing-count');

    // Stats & Tabs
    el.statTotal = document.getElementById('stat-total-patients');
    el.statInpatient = document.getElementById('stat-inpatient-count');
    el.statDischarged = document.getElementById('stat-discharged-count');
    el.statOutpatient = document.getElementById('stat-outpatient-count');
    el.tabCntTreating = document.getElementById('tab-cnt-treating');
    el.tabCntDischarged = document.getElementById('tab-cnt-discharged');
    el.tabCntAll = document.getElementById('tab-cnt-all');
    el.tabCntOutpatient = document.getElementById('tab-cnt-outpatient');

    // PDF Viewer Modal
    el.pdfModal = document.getElementById('pdf-viewer-modal');
    el.pdfModalTitle = document.getElementById('pdf-modal-filename');
    el.pdfModalIframe = document.getElementById('pdf-modal-iframe');
    el.btnPdfModalDownload = document.getElementById('btn-pdf-modal-download');
    el.btnPdfModalPrint = document.getElementById('btn-pdf-modal-print');
    el.btnClosePdfModal = document.getElementById('btn-close-pdf-modal');
  }

  function bindEvents() {
    // Search input
    if (el.searchInput) {
      el.searchInput.addEventListener('input', function (e) {
        state.searchTerm = (e.target.value || '').trim().toLowerCase();
        if (el.btnClearSearch) {
          el.btnClearSearch.style.display = state.searchTerm ? 'block' : 'none';
        }
        applyFilterAndRender();
      });
    }

    if (el.btnClearSearch) {
      el.btnClearSearch.addEventListener('click', function () {
        if (el.searchInput) el.searchInput.value = '';
        state.searchTerm = '';
        el.btnClearSearch.style.display = 'none';
        applyFilterAndRender();
        if (el.searchInput) el.searchInput.focus();
      });
    }

    // Filter Buttons
    if (el.filterBtns) {
      el.filterBtns.forEach(function (btn) {
        btn.addEventListener('click', function () {
          el.filterBtns.forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          state.activeFilter = btn.dataset.filter || 'all';
          applyFilterAndRender();
        });
      });
    }

    // Refresh Button
    if (el.btnRefresh) {
      el.btnRefresh.addEventListener('click', function () {
        fetchPatients(true);
      });
    }

    // Modal Events
    if (el.btnClosePdfModal) {
      el.btnClosePdfModal.addEventListener('click', closePdfModal);
    }

    if (el.pdfModal) {
      el.pdfModal.addEventListener('click', function (e) {
        if (e.target === el.pdfModal) closePdfModal();
      });
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && el.pdfModal && el.pdfModal.classList.contains('active')) {
        closePdfModal();
      }
    });

    if (el.btnPdfModalPrint) {
      el.btnPdfModalPrint.addEventListener('click', function () {
        if (el.pdfModalIframe && el.pdfModalIframe.contentWindow) {
          try {
            el.pdfModalIframe.contentWindow.focus();
            el.pdfModalIframe.contentWindow.print();
          } catch (err) {
            if (el.pdfModalIframe.src) {
              window.open(el.pdfModalIframe.src, '_blank', 'noopener,noreferrer');
            }
          }
        }
      });
    }

    // Delegated click listener for table action buttons
    if (el.tbody) {
      el.tbody.addEventListener('click', function (e) {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();

        const action = btn.dataset.action;
        const section = btn.dataset.section;
        const pid = btn.dataset.id;
        const code = btn.dataset.code;
        const name = btn.dataset.name;

        const titleMap = {
          'a': 'Kasallik tarixi va anamnez',
          'b': 'Psixosomatik status va ko\'rik',
          'c': 'Dorilar varaqasi',
          'd': 'Chiqarish epikrizi',
          'full': 'Umumiy to\'liq dossye'
        };
        const title = `${titleMap[section] || 'Dossye'} (${name || code || pid})`;

        if (action === 'download') {
          downloadSection(pid, section, code, name);
        } else if (action === 'preview') {
          previewSection(pid, section, title, name);
        }
      });
    }
  }

  // --- API CALLS ---
  function fetchPatients(isManualRefresh = false) {
    state.isLoading = true;
    renderLoading();

    fetch('/api/dossiers/patients')
      .then(function (res) {
        if (!res.ok) throw new Error('Bemorlar ro\'yxatini olishda xatolik: ' + res.status);
        return res.json();
      })
      .then(function (data) {
        state.patients = data.patients || [];
        updateStats();
        applyFilterAndRender();
        if (isManualRefresh && window.FMH_Toast) {
          window.FMH_Toast('Bemorlar reestri muvaffaqiyatli yangilandi', 'success');
        }
      })
      .catch(function (err) {
        console.error(err);
        renderError('Ma\'lumotlarni yuklab bo\'lmadi: ' + err.message);
        if (window.FMH_Toast) {
          window.FMH_Toast('Xatolik: ' + err.message, 'danger');
        }
      })
      .finally(function () {
        state.isLoading = false;
      });
  }

  function updateStats() {
    const total = state.patients.length;
    let inp = 0;
    let disch = 0;
    let out = 0;

    state.patients.forEach(function (p) {
      if (p.admission_id) {
        inp++;
      } else if (p.status === 'discharged' || p.last_discharge_admission_id || (p.epicrisis_count && p.epicrisis_count > 0)) {
        disch++;
      } else {
        out++;
      }
    });

    if (el.statTotal) el.statTotal.textContent = total.toLocaleString();
    if (el.statInpatient) el.statInpatient.textContent = inp.toLocaleString();
    if (el.statDischarged) el.statDischarged.textContent = disch.toLocaleString();
    if (el.statOutpatient) el.statOutpatient.textContent = out.toLocaleString();

    if (el.tabCntTreating) el.tabCntTreating.textContent = inp;
    if (el.tabCntDischarged) el.tabCntDischarged.textContent = disch;
    if (el.tabCntAll) el.tabCntAll.textContent = total;
    if (el.tabCntOutpatient) el.tabCntOutpatient.textContent = out;
  }

  function applyFilterAndRender() {
    let list = state.patients.slice();

    // 1. Dedicated Menus Filter (Hozirda davolanayotgan vs Davolanib chiqib ketgan)
    if (state.activeFilter === 'treating' || state.activeFilter === 'inpatient') {
      list = list.filter(p => !!p.admission_id);
    } else if (state.activeFilter === 'discharged') {
      list = list.filter(p => !p.admission_id && (p.status === 'discharged' || !!p.last_discharge_admission_id || (p.epicrisis_count && p.epicrisis_count > 0)));
    } else if (state.activeFilter === 'outpatient') {
      list = list.filter(p => !p.admission_id && p.status !== 'discharged' && !p.last_discharge_admission_id && (!p.epicrisis_count || p.epicrisis_count === 0));
    }

    // 2. Search Filter (Supports both Cyrillic and Latin queries seamlessly)
    if (state.searchTerm) {
      const cyrMap = {
        'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'j','з':'z',
        'и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r',
        'с':'s','т':'t','у':'u','ф':'f','х':'x','ц':'ts','ч':'ch','ш':'sh','щ':'sh',
        'ъ':"'",'ы':'i','ь':'','э':'e','ю':'yu','я':'ya','ў':"o'",'қ':'q','ғ':"g'",'ҳ':'h'
      };
      const toLat = function (str) {
        if (!str) return '';
        return String(str).toLowerCase().split('').map(function (c) {
          return cyrMap[c] || c;
        }).join('').replace(/['`ʻʼ]/g, '');
      };

      const q = state.searchTerm.toLowerCase().replace(/['`ʻʼ]/g, '');
      const qLat = toLat(q);

      list = list.filter(function (p) {
        const name = (p.full_name || '').toLowerCase().replace(/['`ʻʼ]/g, '');
        const nameLat = toLat(name);
        const code = (p.patient_code || '').toLowerCase();
        const phone = (p.phone || '').toLowerCase();
        const diag = (p.diagnosis || '').toLowerCase();
        const diagLat = toLat(diag);

        return name.includes(q) || nameLat.includes(qLat) || nameLat.includes(q) || name.includes(qLat) ||
               code.includes(q) || phone.includes(q) ||
               diag.includes(q) || diagLat.includes(qLat);
      });
    }

    state.filteredPatients = list;
    renderTable();
  }

  // --- RENDER TABLE ---
  function renderTable() {
    if (!el.tbody) return;

    if (state.filteredPatients.length === 0) {
      el.tbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align: center; padding: 40px; color: var(--dossier-text-muted);">
            <i class="fas fa-search" style="font-size: 28px; margin-bottom: 10px; color: var(--dossier-text-light);"></i>
            <p style="font-weight: 600; font-size: 14px; margin: 0;">Bunday mezon bo'yicha bemorlar topilmadi</p>
            <p style="font-size: 12px; color: var(--dossier-text-light); margin-top: 4px;">Qidiruv so'zini o'zgartirib ko'ring yoki filtrni barchasiga o'tkazing.</p>
          </td>
        </tr>
      `;
      if (el.showingCount) el.showingCount.textContent = "Ko'rsatilmoqda: 0 ta bemor";
      return;
    }

    let html = '';
    const currentYear = new Date().getFullYear();

    state.filteredPatients.forEach(function (pt, idx) {
      const isInpatient = !!pt.admission_id;
      const isDischarged = !isInpatient && (pt.status === 'discharged' || !!pt.last_discharge_admission_id || (pt.epicrisis_count && pt.epicrisis_count > 0));
      const hasEpicrisis = isDischarged || (pt.epicrisis_count && pt.epicrisis_count > 0);
      const ageStr = pt.birth_year ? (currentYear - parseInt(pt.birth_year)) + ' yosh' : '—';
      const safeCode = pt.patient_code || ('ID:' + pt.id);
      const safeName = pt.full_name || 'Nomsiz bemor';

      // Location badge
      let locHtml = '';
      if (isInpatient) {
        const roomTxt = pt.room_number ? (pt.room_number + '-xona') : 'Statsionar';
        const bedTxt = pt.bed_number ? (', ' + pt.bed_number) : '';
        locHtml = `<span class="ward-badge inpatient"><i class="fas fa-bed-pulse"></i> Davolanmoqda: ${escapeHtml(roomTxt + bedTxt)}</span>`;
      } else if (isDischarged) {
        const roomTxt = pt.room_number ? (pt.room_number + '-xona') : '';
        const bedTxt = pt.bed_number ? (' ' + pt.bed_number) : '';
        const placeInfo = (roomTxt || bedTxt) ? ` (${roomTxt}${bedTxt})` : '';
        locHtml = `<span class="ward-badge discharged"><i class="fas fa-check-circle"></i> Davolangan / Chiqarilgan${escapeHtml(placeInfo)}</span>`;
      } else {
        locHtml = `<span class="ward-badge outpatient"><i class="fas fa-walking"></i> Ambulator</span>`;
      }

      // Gender badge
      let genderHtml = '';
      if (pt.gender === 'female') {
        genderHtml = `<span class="gender-badge female"><i class="fas fa-venus"></i> Ayol</span>`;
      } else if (pt.gender === 'male') {
        genderHtml = `<span class="gender-badge male"><i class="fas fa-mars"></i> Erkak</span>`;
      } else {
        genderHtml = `<span class="gender-badge" style="color: var(--dossier-text-light);">—</span>`;
      }

      html += `
        <tr data-patient-id="${pt.id}">
          <td class="col-num">${idx + 1}</td>

          <td class="col-patient">
            <div class="patient-cell-wrap">
              <div class="patient-name-row">
                <span class="patient-name">${escapeHtml(safeName)}</span>
                <span class="patient-code-tag">${escapeHtml(safeCode)}</span>
              </div>
              <div class="patient-meta-row">
                ${locHtml}
                ${pt.diagnosis ? `<span title="${escapeHtml(pt.diagnosis)}" style="max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">• ${escapeHtml(pt.diagnosis)}</span>` : ''}
              </div>
            </div>
          </td>

          <td class="col-phone">
            <div class="phone-cell-wrap">
              <i class="fas fa-phone-alt"></i>
              <span>${escapeHtml(pt.phone || '—')}</span>
            </div>
          </td>

          <td class="col-age">
            <div class="age-gender-wrap">
              <span class="age-text">${ageStr}</span>
              ${genderHtml}
            </div>
          </td>

          <!-- Kasallik tarixi & Anamnez -->
          <td class="col-section col-sec-a">
            <div class="section-action-cell">
              <i class="fas fa-check-circle file-status-indicator" title="Kasallik tarixi shakllantirishga tayyor"></i>
              <button type="button" class="btn-sec-download" data-action="download" data-section="a" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="Kasallik tarixi va anamnezni ko'chirish (PDF)">
                <i class="fas fa-download"></i> <span>Ko'chirish</span>
              </button>
              <button type="button" class="btn-sec-preview" data-action="preview" data-section="a" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="Kasallik tarixini ko'rish">
                <i class="fas fa-eye"></i>
              </button>
            </div>
          </td>

          <!-- Status & Ko'rik -->
          <td class="col-section col-sec-b">
            <div class="section-action-cell">
              <i class="fas fa-check-circle file-status-indicator" title="Status va ko'rik shakllantirishga tayyor"></i>
              <button type="button" class="btn-sec-download" data-action="download" data-section="b" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="Psixosomatik status va ko'rikni ko'chirish (PDF)">
                <i class="fas fa-download"></i> <span>Ko'chirish</span>
              </button>
              <button type="button" class="btn-sec-preview" data-action="preview" data-section="b" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="Status va ko'rikni ko'rish">
                <i class="fas fa-eye"></i>
              </button>
            </div>
          </td>

          <!-- Dorilar varaqasi -->
          <td class="col-section col-sec-c">
            <div class="section-action-cell">
              <i class="fas fa-check-circle file-status-indicator" title="Dorilar varaqasi shakllantirishga tayyor"></i>
              <button type="button" class="btn-sec-download" data-action="download" data-section="c" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="Dorilar varaqasini ko'chirish (PDF)">
                <i class="fas fa-download"></i> <span>Ko'chirish</span>
              </button>
              <button type="button" class="btn-sec-preview" data-action="preview" data-section="c" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="Dorilar varaqasini ko'rish">
                <i class="fas fa-eye"></i>
              </button>
            </div>
          </td>

          <!-- Chiqarish epikrizi -->
          <td class="col-section col-sec-d">
            <div class="section-action-cell">
              ${hasEpicrisis ? `
                <i class="fas fa-check-circle file-status-indicator" style="color: #10b981;" title="Chiqarish epikrizi tasdiqlangan"></i>
                <button type="button" class="btn-sec-download" data-action="download" data-section="d" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="Chiqarish epikrizini ko'chirish (PDF)">
                  <i class="fas fa-download"></i> <span>Ko'chirish</span>
                </button>
                <button type="button" class="btn-sec-preview" data-action="preview" data-section="d" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="Chiqarish epikrizini ko'rish">
                  <i class="fas fa-eye"></i>
                </button>
              ` : `
                <i class="fas fa-clock file-status-indicator" style="color: #d97706;" title="Chiqarish epikrizi davolanish yakunlanganda shifokor tomonidan tasdiqlanadi"></i>
                <button type="button" class="btn-sec-download" data-action="download" data-section="d" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="Chiqarish epikrizini ko'chirish (PDF)">
                  <i class="fas fa-download"></i> <span>Ko'chirish</span>
                </button>
                <button type="button" class="btn-sec-preview" data-action="preview" data-section="d" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="Chiqarish epikrizini ko'rish">
                  <i class="fas fa-eye"></i>
                </button>
              `}
            </div>
          </td>

          <!-- Umumiy to'liq dossye -->
          <td class="col-general">
            <div class="full-action-cell">
              <button type="button" class="btn-full-download" data-action="download" data-section="full" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="1 ta umumlashtirilgan to'liq rasmiy dossyeni ko'chirish">
                <i class="fas fa-file-pdf"></i> <span>To'liq Dossye</span>
              </button>
              <button type="button" class="btn-full-preview" data-action="preview" data-section="full" data-id="${escapeHtml(pt.id)}" data-code="${escapeHtml(safeCode)}" data-name="${escapeHtml(safeName)}" title="To'liq dossyeni ko'rish">
                <i class="fas fa-eye"></i>
              </button>
            </div>
          </td>
        </tr>
      `;
    });

    el.tbody.innerHTML = html;
    if (el.showingCount) {
      el.showingCount.textContent = `Ko'rsatilmoqda: ${state.filteredPatients.length} ta bemor (Jami: ${state.patients.length} ta)`;
    }
  }

  function renderLoading() {
    if (!el.tbody) return;
    el.tbody.innerHTML = `
      <tr>
        <td colspan="9" class="table-loading-cell">
          <i class="fas fa-circle-notch fa-spin"></i>
          <p>Bemorlar reestri yuklanmoqda...</p>
        </td>
      </tr>
    `;
  }

  function renderError(msg) {
    if (!el.tbody) return;
    el.tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align: center; padding: 30px; color: var(--dossier-danger);">
          <i class="fas fa-exclamation-triangle" style="font-size: 24px; margin-bottom: 8px;"></i>
          <p style="font-weight: 600;">${escapeHtml(msg)}</p>
          <button type="button" class="btn-sec-download" style="margin-top: 10px;" onclick="window.FMHDossier.fetchPatients(true)">
            <i class="fas fa-sync-alt"></i> Qayta urinib ko'rish
          </button>
        </td>
      </tr>
    `;
  }

  // --- ACTIONS (DOWNLOAD & PREVIEW) ---
  function getSafeFileName(patientName, patientCode, section) {
    const secFileLabelMap = {
      'a': 'Kasallik_tarixi',
      'b': 'Status_va_korik',
      'c': 'Dorilar_varaqasi',
      'd': 'Chiqarish_epikrizi',
      'full': 'Umumiy_toliq_dossye'
    };
    const secFileLabel = secFileLabelMap[section] || 'Dossye';

    let cleanName = (patientName || '').trim()
      .replace(/['`ʻʼ]/g, '')
      .replace(/[^a-zA-Z0-9\u0400-\u04FF]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
    if (!cleanName) cleanName = patientCode ? String(patientCode).replace(/[^a-zA-Z0-9]/g, '_') : 'Bemor';

    return `${cleanName}_${secFileLabel}.pdf`;
  }

  function downloadSection(patientId, section, patientCode, patientName) {
    if (!patientId) return;
    const cleanId = encodeURIComponent(String(patientId));
    const cleanSec = encodeURIComponent(String(section));
    const url = `/api/dossiers/section-pdf?patient_id=${cleanId}&section=${cleanSec}&download=1`;

    const secNameMap = {
      'a': 'Kasallik tarixi va anamnez',
      'b': 'Psixosomatik status va ko\'rik',
      'c': 'Dorilar varaqasi',
      'd': 'Chiqarish epikrizi',
      'full': 'Umumiy to\'liq dossye'
    };
    const secName = secNameMap[section] || 'Dossye';
    const finalFileName = getSafeFileName(patientName, patientCode, section);

    if (window.FMH_Toast) {
      window.FMH_Toast(`${secName} shakllantirilmoqda va yuklab olinmoqda...`, 'info', { timeout: 3000 });
    }

    fetch(url)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.blob();
      })
      .then(function (blob) {
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = blobUrl;
        a.download = finalFileName;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
          URL.revokeObjectURL(blobUrl);
          a.remove();
        }, 2000);

        if (window.FMH_Toast) {
      window.FMH_Toast(`✅ ${finalFileName} muvaffaqiyatli yuklab olindi!`, 'success', 2500);
    }
      })
      .catch(function (err) {
        console.warn('Fetch blob download error, falling back to window.open', err);
        window.open(url, '_blank');
      });
  }

  function previewSection(patientId, section, docTitle, patientName, patientCode) {
    if (!patientId) return;
    const cleanId = encodeURIComponent(String(patientId));
    const cleanSec = encodeURIComponent(String(section));
    const previewUrl = `/api/dossiers/section-pdf?patient_id=${cleanId}&section=${cleanSec}&download=0`;
    const downloadUrl = `/api/dossiers/section-pdf?patient_id=${cleanId}&section=${cleanSec}&download=1`;
    const finalFileName = getSafeFileName(patientName, patientCode, section);

    if (el.pdfModalTitle) {
      el.pdfModalTitle.textContent = `${finalFileName} — ${docTitle || 'Dossye'}`;
    }

    if (el.btnPdfModalDownload) {
      el.btnPdfModalDownload.href = downloadUrl;
      el.btnPdfModalDownload.download = finalFileName;
    }

    if (el.pdfModalIframe) {
      el.pdfModalIframe.src = previewUrl;
    }

    if (el.pdfModal) {
      el.pdfModal.classList.add('active');
    }
  }

  function handleBtnClick(btn, e) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!btn) return;
    const action = btn.dataset.action;
    const section = btn.dataset.section;
    const pid = btn.dataset.id;
    const code = btn.dataset.code;
    const name = btn.dataset.name;

    const titleMap = {
      'a': 'Kasallik tarixi va anamnez',
      'b': 'Psixosomatik status va ko\'rik',
      'c': 'Dorilar varaqasi',
      'd': 'Chiqarish epikrizi',
      'full': 'Umumiy to\'liq dossye'
    };
    const title = `${titleMap[section] || 'Dossye'} (${name || code || pid})`;

    if (action === 'download') {
      downloadSection(pid, section, code, name);
    } else if (action === 'preview') {
      previewSection(pid, section, title, name, code);
    }
  }

  function closePdfModal() {
    if (el.pdfModal) {
      el.pdfModal.classList.remove('active');
    }
    if (el.pdfModalIframe) {
      el.pdfModalIframe.src = 'about:blank';
    }
  }

  // Utility helpers
  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeJs(str) {
    if (!str) return '';
    return String(str).replace(/'/g, "\\'");
  }

  // Global namespace export for inline HTML onclick handlers
  window.FMHDossier = {
    fetchPatients: fetchPatients,
    downloadSection: downloadSection,
    previewSection: previewSection,
    closePdfModal: closePdfModal,
    handleBtnClick: handleBtnClick
  };

})();
