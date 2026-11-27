const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Format Current Date
    const today = new Date();
    const formattedDate = String(today.getDate()).padStart(2, '0') + '.' + 
                          String(today.getMonth() + 1).padStart(2, '0') + '.' + 
                          today.getFullYear();

    document.querySelectorAll('[id^="doc-date-"]').forEach(el => el.innerText = formattedDate);
    document.querySelectorAll('.current-date-inline').forEach(el => el.innerText = formattedDate);
    document.querySelectorAll('[id^="doc-num-"]').forEach(el => { if (!el.innerText.trim() || el.innerText.includes('—')) el.innerText = 'FMH-' + today.getFullYear() + '/—'; });

    // Switch active template tab
    function switchTemplate(templateId, btnEl) {
      document.querySelectorAll('.template-card').forEach(card => card.classList.remove('active'));
      document.querySelectorAll('.tpl-btn').forEach(btn => btn.classList.remove('active'));

      const targetCard = document.getElementById('tpl-' + templateId);
      if (targetCard) {
        targetCard.classList.add('active');
      }

      // Set active button
      const activeBtn = btnEl || document.querySelector(`.tpl-btn[data-tpl="${templateId}"]`);
      if (activeBtn) activeBtn.classList.add('active');
    }

    // Toggle handwriting mode (shows background guide lines)
    function toggleHandwritingMode(isChecked) {
      const page = document.getElementById('printablePage');
      if (isChecked) {
        page.classList.add('handwriting-mode');
        // Clear placeholder text to make it look like a clean printed form
        document.querySelectorAll('#printablePage input, #printablePage textarea').forEach(input => {
          input.dataset.originalValue = input.value;
          input.value = '';
        });
      } else {
        page.classList.remove('handwriting-mode');
        document.querySelectorAll('#printablePage input, #printablePage textarea').forEach(input => {
          if (input.dataset.originalValue !== undefined) {
            input.value = input.dataset.originalValue;
          }
        });
      }
    }

    // Load live patient clinical data from MySQL API
    // The 'Namuna' button filled the blank from patients[0] -- whoever the
    // database happened to list first -- so the paper could carry a person
    // nobody chose. The doctor now picks the patient by name and code.
    let blankPatients = [];

    async function populateBlankPatients() {
      const sel = document.getElementById('blank-patient-select');
      if (!sel) return;
      try {
        const res = await fetch('/api/patients');
        const patients = res.ok ? await res.json() : [];
        blankPatients = Array.isArray(patients) ? patients : [];
        if (!blankPatients.length) {
          window.FMH_Toast("Bazada bemorlar mavjud emas (Baza toza). Yangi bemor qabul qilingach, uni shu yerdan tanlash mumkin.", 'info');
          return;
        }
        patients
          .slice()
          .sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')))
          .forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = `${p.full_name || '—'} (${p.patient_code || p.id})`;
            sel.appendChild(opt);
          });
      } catch (e) {
        console.warn('Could not fetch patients from API', e);
      }
    }

    async function loadSampleData(patientId) {
      if (!patientId) return;
      try {
        {
          // The list fetched for the picker; no second download per choice.
          const p = blankPatients.find(x => String(x.id) === String(patientId));
          if (p) {
            // Only what is on the patient's record. This used to fill the
            // rest of the official blank with invented findings -- blood group
            // A(II) Rh+, 175 cm / 78 kg, sugar 5.2, a diagnosis, a treatment
            // plan -- next to a real person's name, ready to print and sign.
            const pName = p.full_name || '';
            const pPhone = p.phone || '';
            const pAge = p.birth_year ? `${new Date().getFullYear() - p.birth_year} yosh` : '';
            const vit = p.latest_vitals || {};
            const bp = (vit.vital_bp_systolic && vit.vital_bp_diastolic) ? `${vit.vital_bp_systolic}/${vit.vital_bp_diastolic}` : '';
            const vitae = [
              p.medical_allergies ? `Allergik status: ${p.medical_allergies}.` : '',
              p.chronic_conditions ? `Surunkali kasalliklar: ${p.chronic_conditions}.` : ''
            ].filter(Boolean).join(' ');
            const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };

            setVal('p1-name', pName);
            setVal('p1-dob', p.birth_year ? `${p.birth_year} (${pAge})` : '');
            setVal('p1-gender', p.gender === 'male' ? 'Erkak' : (p.gender === 'female' ? 'Ayol' : ''));
            setVal('p1-phone', pPhone);
            setVal('p1-address', p.address || '');
            setVal('p1-blood', '');
            setVal('v-bp', bp);
            setVal('v-hr', vit.vital_pulse ? `${vit.vital_pulse} zarba/daq` : '');
            setVal('v-spo2', vit.vital_spo2 ? `${vit.vital_spo2} %` : '');
            setVal('v-temp', vit.vital_temp ? `${vit.vital_temp} °C` : '');
            setVal('v-weight', '');
            setVal('v-sugar', '');
            ['p1-complaints', 'p1-morbi', 'p1-status', 'p1-diagnosis', 'p1-plan', 'p2-diag']
              .forEach(id => setVal(id, ''));
            setVal('p1-vitae', vitae);
            setVal('p2-name', pName);
            setVal('p2-age', pAge);
            setVal('p2-phone', pPhone);

            window.FMH_Toast(`Bemor: ${pName} ma'lumotlari muvaffaqiyatli yuklandi!`, 'success');
            return;
          }
        }
      } catch (e) {
        console.warn('Could not fetch patients from API', e);
      }

      window.FMH_Toast("Bemor ma'lumotlarini yuklab bo'lmadi.", 'warning');
    }

    // Clear all fields
    async function clearForm() {
      if (await window.fmhConfirm({ message: "Haqiqatdan ham blankdagi barcha ma'lumotlarni tozalashni xohlaysizmi?", confirmText: 'Ha, tozalash', type: 'warning' })) {
        document.querySelectorAll('input[type="text"], textarea').forEach(el => el.value = '');
      }
    }

    // ==========================================================================
    // 88 CLINIC MEDICATIONS & FORMULARY ENGINE
    // ==========================================================================
    const blankMedsState = {
      medications: [],
      activeTarget: 'rx', // 'rx' or 'muolaja'
      activeCategory: 'all',
      searchQuery: ''
    };

    async function initBlankMedsEngine() {
      let loaded = false;
      try {
        const res = await fetch('/api/medications');
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.medications) && data.medications.length > 0) {
            blankMedsState.medications = data.medications.filter(m => m.fayz_house_list === true || m.fayz_house_num);
            if (!blankMedsState.medications.length) blankMedsState.medications = data.medications;
            loaded = true;
            console.log(`[BlankMeds] Loaded ${blankMedsState.medications.length} official clinic formulary medications from /api/medications.`);
          }
        }
      } catch (e) {
        console.warn("[BlankMeds] /api/medications unavailable, falling back to static JSON", e);
      }

      if (!loaded) {
        try {
          const res = await fetch('./data/fayz_house_meds.json');
          if (res.ok) {
            const data = await res.json();
            blankMedsState.medications = data.medications || [];
            loaded = true;
            console.log(`[BlankMeds] Loaded ${blankMedsState.medications.length} official clinic formulary medications.`);
          }
        } catch (err) {
          console.warn("[BlankMeds] Failed to fetch fayz_house_meds.json, checking PharmacologyDB / pharmacology_db.json", err);
          if (window.PharmacologyDB && window.PharmacologyDB.isLoaded) {
            blankMedsState.medications = window.PharmacologyDB.getClinicFormulary();
            loaded = true;
          } else {
            try {
              const res2 = await fetch('./data/pharmacology_db.json');
              const data2 = await res2.json();
              const all = data2.medications || [];
              blankMedsState.medications = all.filter(m => m.fayz_house_list === true);
              loaded = true;
            } catch (err2) {
              console.warn("[BlankMeds] Could not fetch pharmacology_db.json, using fallback", err2);
            }
          }
        }
      }

      // Sort by clinic list number (1..88)
      blankMedsState.medications.sort((a, b) => (a.fayz_house_num || 0) - (b.fayz_house_num || 0));

      populateBlankDatalist();
      renderBlankModalCategories();
      renderBlankModalDrugs();
    }

    function populateBlankDatalist() {
      const datalist = document.getElementById('blank-rx-medications-datalist');
      if (!datalist) return;

      const seen = new Set();
      const options = [];
      blankMedsState.medications.forEach(m => {
        const canonicalName = m.name || m.trade_name_uz || 'Dori';
        const key = canonicalName.trim().toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        const numTag = m.fayz_house_num ? `[№${m.fayz_house_num}] ` : '';
        options.push(`<option value="${canonicalName}">${numTag}${canonicalName}</option>`);
      });
      datalist.innerHTML = options.join('');
    }

    function findClinicMed(query) {
      if (!query) return null;
      let clean = query.trim().toLowerCase();
      // Remove Rp.: or № prefix
      clean = clean.replace(/^rp\.:?\s*/i, '').replace(/^№\s*\d+[\.:\s]*/i, '').trim();

      // Check number match like "№15" or "15"
      const numMatch = query.match(/№?\s*(\d+)/);
      if (numMatch) {
        const num = parseInt(numMatch[1], 10);
        const byNum = blankMedsState.medications.find(m => m.fayz_house_num === num);
        if (byNum && (clean.length < 4 || query.includes('№'))) return byNum;
      }

      if (window.FMH_MedSearch) {
        const found = window.FMH_MedSearch.findBestMatch(blankMedsState.medications, query);
        if (found) return found;
      }

      // Match exact or startsWith
      return blankMedsState.medications.find(m => 
        (m.name && m.name.toLowerCase() === clean) ||
        (m.paper_name && m.paper_name.toLowerCase() === clean) ||
        (m.trade_name && m.trade_name.toLowerCase() === clean) ||
        (m.trade_name_uz && m.trade_name_uz.toLowerCase() === clean)
      ) || blankMedsState.medications.find(m => 
        (m.name && m.name.toLowerCase().includes(clean)) ||
        (m.paper_name && m.paper_name.toLowerCase().includes(clean)) ||
        (m.trade_name && m.trade_name.toLowerCase().includes(clean))
      );
    }

    function onBlankRxDrugInput(input) {
      // Allow live typing; onchange handles completion
    }

    function onBlankRxDrugSelect(input) {
      const val = input.value;
      if (!val) return;
      const med = findClinicMed(val);
      if (!med) return;

      const tr = input.closest('tr');
      if (!tr) return;

      const inputs = tr.querySelectorAll('input');
      // inputs[0]: Rp
      // inputs[1]: D.S.
      // inputs[2]: Duration
      if (med.rp_latin) {
        const lines = med.rp_latin.split('\n');
        inputs[0].value = lines[0] || `Rp.: ${med.name}`;
        if (inputs[1] && lines[1]) {
          inputs[1].value = lines[1];
        } else if (inputs[1]) {
          inputs[1].value = `D.S.: ${med.instructions || med.default_dosage || ''}`;
        }
      } else {
        inputs[0].value = `Rp.: ${med.dosage_form || 'Tab.'} ${med.name}`;
        if (inputs[1]) inputs[1].value = `D.S.: ${med.instructions || med.default_dosage || ''}`;
      }

      if (inputs[2] && (!inputs[2].value || inputs[2].value === '')) {
        inputs[2].value = med.default_duration ? `${med.default_duration} kun` : '10 kun';
      }

      if (med.prescription_type === 'Rx_Strict_Psychotropic') {
        input.style.color = '#dc2626';
        input.title = "⚠️ Qat'iy Psixotrop dori vositasi!";
      } else {
        input.style.color = '#0f172a';
        input.title = '';
      }
    }

    function onBlankMuolajaDrugInput(input) {
      // Allow live typing
    }

    function onBlankMuolajaDrugSelect(input) {
      const val = input.value;
      if (!val) return;
      const med = findClinicMed(val);
      if (!med) return;

      const tr = input.closest('tr');
      if (!tr) return;

      const inputs = tr.querySelectorAll('input');
      // inputs[0]: Solution / Drug
      // inputs[1]: Route
      // inputs[2]: Time
      if (med.rp_latin) {
        const line1 = med.rp_latin.split('\n')[0].replace(/^Rp\.:?\s*/i, '');
        inputs[0].value = line1;
      } else {
        inputs[0].value = `${med.dosage_form || 'Sol.'} ${med.name}`;
      }

      if (inputs[1]) {
        inputs[1].value = med.default_route || 'V/I tomchilab (kapelnitsa)';
      }
      if (inputs[2] && (!inputs[2].value || inputs[2].value === '')) {
        inputs[2].value = med.default_timing ? med.default_timing.replace(/[^\d:]/g, '') || '10:00' : '10:00';
      }
    }

    // Row Operations: Retsept (Rx)
    function addBlankRxRow(med = null) {
      const tbody = document.getElementById('rx-table-body');
      if (!tbody) return;

      const rowCount = tbody.querySelectorAll('tr').length + 1;
      const tr = document.createElement('tr');

      let rpVal = '';
      let dsVal = '';
      let durVal = '';
      let colorStyle = '';

      if (med) {
        if (med.rp_latin) {
          const lines = med.rp_latin.split('\n');
          rpVal = lines[0] || `Rp.: ${med.name}`;
          dsVal = lines[1] || `D.S.: ${med.instructions || med.default_dosage || ''}`;
        } else {
          rpVal = `Rp.: ${med.name}`;
          dsVal = `D.S.: ${med.instructions || med.default_dosage || ''}`;
        }
        durVal = med.default_duration ? `${med.default_duration} kun` : '10 kun';
        if (med.prescription_type === 'Rx_Strict_Psychotropic') colorStyle = 'style="color: #dc2626;"';
      }

      tr.innerHTML = `
        <td style="text-align:center; font-weight:700;">${rowCount}</td>
        <td><input type="text" value="${rpVal}" ${colorStyle} list="blank-rx-medications-datalist" oninput="onBlankRxDrugInput(this)" onchange="onBlankRxDrugSelect(this)" placeholder="Rp: Dori nomi yoki [№] tanlang"></td>
        <td><input type="text" value="${dsVal}" placeholder="Qabul qilish tartibi (D.S.)"></td>
        <td><input type="text" value="${durVal}" placeholder="10 kun"></td>
        <td class="no-print" style="text-align:center;"><button type="button" class="btn-row-del" onclick="removeBlankRxRow(this)" title="O'chirish"><i class="fas fa-times"></i></button></td>
      `;
      tbody.appendChild(tr);
      renumberRxRows();
    }

    function removeBlankRxRow(btn) {
      const tr = btn.closest('tr');
      const tbody = document.getElementById('rx-table-body');
      if (tr && tbody) {
        tr.remove();
        if (tbody.querySelectorAll('tr').length === 0) {
          addBlankRxRow();
        } else {
          renumberRxRows();
        }
      }
    }

    function renumberRxRows() {
      const tbody = document.getElementById('rx-table-body');
      if (!tbody) return;
      tbody.querySelectorAll('tr').forEach((tr, idx) => {
        const td = tr.cells[0];
        if (td) td.innerText = idx + 1;
      });
    }

    async function clearBlankRxTable() {
      if (await window.fmhConfirm({ message: "Retsept jadvalini tozalashni tasdiqlaysizmi?", confirmText: 'Ha, tozalash', type: 'warning' })) {
        const tbody = document.getElementById('rx-table-body');
        if (tbody) {
          tbody.innerHTML = '';
          for (let i = 0; i < 4; i++) {
            addBlankRxRow();
          }
        }
      }
    }

    // Row Operations: Muolaja
    function addBlankMuolajaRow(med = null) {
      const tbody = document.getElementById('muolaja-table-body');
      if (!tbody) return;

      const rowCount = tbody.querySelectorAll('tr').length + 1;
      const tr = document.createElement('tr');

      let drugVal = '';
      let routeVal = '';
      let timeVal = '10:00';

      if (med) {
        if (med.rp_latin) {
          drugVal = med.rp_latin.split('\n')[0].replace(/^Rp\.:?\s*/i, '');
        } else {
          drugVal = `${med.dosage_form || 'Sol.'} ${med.name}`;
        }
        routeVal = med.default_route || 'V/I tomchilab (kapelnitsa)';
        if (med.default_timing) timeVal = med.default_timing.replace(/[^\d:]/g, '') || '10:00';
      }

      tr.innerHTML = `
        <td style="text-align:center; font-weight:700;">${rowCount}</td>
        <td><input type="text" value="${drugVal}" list="blank-rx-medications-datalist" oninput="onBlankMuolajaDrugInput(this)" onchange="onBlankMuolajaDrugSelect(this)" placeholder="Eritma nomi yoki [№] tanlang"></td>
        <td><input type="text" value="${routeVal}" placeholder="Yuborish yo'li"></td>
        <td><input type="text" value="${timeVal}" placeholder="10:00"></td>
        <td>_______________</td>
        <td class="no-print" style="text-align:center;"><button type="button" class="btn-row-del" onclick="removeBlankMuolajaRow(this)" title="O'chirish"><i class="fas fa-times"></i></button></td>
      `;
      tbody.appendChild(tr);
      renumberMuolajaRows();
    }

    function removeBlankMuolajaRow(btn) {
      const tr = btn.closest('tr');
      const tbody = document.getElementById('muolaja-table-body');
      if (tr && tbody) {
        tr.remove();
        if (tbody.querySelectorAll('tr').length === 0) {
          addBlankMuolajaRow();
        } else {
          renumberMuolajaRows();
        }
      }
    }

    function renumberMuolajaRows() {
      const tbody = document.getElementById('muolaja-table-body');
      if (!tbody) return;
      tbody.querySelectorAll('tr').forEach((tr, idx) => {
        const td = tr.cells[0];
        if (td) td.innerText = idx + 1;
      });
    }

    async function clearBlankMuolajaTable() {
      if (await window.fmhConfirm({ message: "Muolaja jadvalini tozalashni tasdiqlaysizmi?", confirmText: 'Ha, tozalash', type: 'warning' })) {
        const tbody = document.getElementById('muolaja-table-body');
        if (tbody) {
          tbody.innerHTML = '';
          for (let i = 0; i < 4; i++) {
            addBlankMuolajaRow();
          }
        }
      }
    }

    // Modal System
    function openBlankClinicModal(targetType = 'rx') {
      blankMedsState.activeTarget = targetType;
      const modal = document.getElementById('blank-meds-modal');
      if (!modal) return;
      modal.style.display = 'flex';
      const searchInput = document.getElementById('blank-modal-search');
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
      }
      blankMedsState.searchQuery = '';
      blankMedsState.activeCategory = 'all';
      updateModalCategoryButtons();
      renderBlankModalDrugs();
    }

    function closeBlankClinicModal() {
      const modal = document.getElementById('blank-meds-modal');
      if (modal) modal.style.display = 'none';
    }

    function renderBlankModalCategories() {
      const container = document.getElementById('blank-modal-categories');
      if (!container) return;

      const categoriesMap = new Map();
      categoriesMap.set('all', "Barchasi (88)");

      blankMedsState.medications.forEach(m => {
        const catKey = m.category || 'other';
        const catName = m.category_name_uz || (m.category_label && m.category_label.uz) || catKey;
        if (!categoriesMap.has(catKey)) {
          categoriesMap.set(catKey, catName);
        }
      });

      let html = '';
      categoriesMap.forEach((label, key) => {
        const activeClass = (key === blankMedsState.activeCategory) ? 'active' : '';
        html += `<button type="button" class="blank-cat-pill ${activeClass}" onclick="setBlankModalCategory('${key}')">${label}</button>`;
      });
      container.innerHTML = html;
    }

    function updateModalCategoryButtons() {
      document.querySelectorAll('.blank-cat-pill').forEach(btn => {
        btn.classList.remove('active');
      });
      const targetBtn = Array.from(document.querySelectorAll('.blank-cat-pill')).find(b => 
        b.getAttribute('onclick') && b.getAttribute('onclick').includes(`'${blankMedsState.activeCategory}'`)
      );
      if (targetBtn) targetBtn.classList.add('active');
    }

    function setBlankModalCategory(catKey) {
      blankMedsState.activeCategory = catKey;
      updateModalCategoryButtons();
      renderBlankModalDrugs();
    }

    function filterBlankModalMeds() {
      const searchInput = document.getElementById('blank-modal-search');
      blankMedsState.searchQuery = searchInput ? searchInput.value.trim() : '';
      renderBlankModalDrugs();
    }

    function renderBlankModalDrugs() {
      const container = document.getElementById('blank-modal-drug-list');
      if (!container) return;

      const q = blankMedsState.searchQuery;
      const cat = blankMedsState.activeCategory;

      let filtered = [];
      if (window.FMH_MedSearch) {
        filtered = window.FMH_MedSearch.search(blankMedsState.medications, q, cat);
      } else {
        filtered = blankMedsState.medications.filter(m => {
          if (cat !== 'all' && m.category !== cat) return false;
          if (!q) return true;
          const qLow = q.toLowerCase();
          const numStr = String(m.fayz_house_num || '');
          const matchNum = numStr === qLow || qLow === `№${numStr}`;
          const matchName = (m.name && m.name.toLowerCase().includes(qLow));
          const matchPaper = (m.paper_name && m.paper_name.toLowerCase().includes(qLow));
          const matchTrade = (m.trade_name && m.trade_name.toLowerCase().includes(qLow));
          const matchInn = (m.inn && m.inn.toLowerCase().includes(qLow));
          const matchLatin = (m.rp_latin && m.rp_latin.toLowerCase().includes(qLow));
          return matchNum || matchName || matchPaper || matchTrade || matchInn || matchLatin;
        });
      }

      if (filtered.length === 0) {
        container.innerHTML = `<div style="text-align:center; padding: 30px 10px; color: #64748b; font-size: 9.5pt;">
          <i class="fas fa-search" style="font-size: 24px; color: #cbd5e1; margin-bottom: 8px; display:block;"></i>
          Ushbu qidiruv bo'yicha hech qanday dori vositasi topilmadi.
          <div style="font-size: 8pt; margin-top: 4px; color: #94a3b8;">Kirill yoki Lotin alifbosida yozib ko'ring (masalan: <em>mexidol / мексидол / 18</em>)</div>
        </div>`;
        return;
      }

      let html = '';
      filtered.forEach(m => {
        const numBadge = m.fayz_house_num ? `<span class="blank-drug-num">№${m.fayz_house_num}</span>` : '';
        const psychotropicBadge = m.prescription_type === 'Rx_Strict_Psychotropic' ? '<span class="badge-psychotropic">⚠️ Psixotrop (Rx-Strict)</span>' : '';
        const latinRpFirstLine = m.rp_latin ? m.rp_latin.split('\n')[0] : `Rp.: ${m.name}`;

        const displayName = window.FMH_MedSearch ? window.FMH_MedSearch.highlightMatched(m.paper_name || m.name, q) : (m.paper_name || m.name);
        const latinDisplay = window.FMH_MedSearch ? window.FMH_MedSearch.highlightMatched(latinRpFirstLine, q) : latinRpFirstLine;

        html += `
          <div class="blank-drug-item">
            <div class="blank-drug-info">
              <div class="blank-drug-title">
                ${numBadge}
                <span>${displayName}</span>
                ${psychotropicBadge}
              </div>
              <div class="blank-drug-latin">${latinDisplay}</div>
              <div class="blank-drug-sub">
                <b>Shakli:</b> ${m.dosage_form || m.form || '—'} &bull;
                <b>Standart:</b> ${m.default_dosage || '—'} &bull;
                <b>Yo'li:</b> ${m.default_route || '—'}
              </div>
            </div>
            <button type="button" class="blank-btn-select" onclick="selectMedForBlank('${m.id || m.fayz_house_num}')">
              <i class="fas fa-plus"></i> Tanlash
            </button>
          </div>
        `;
      });

      container.innerHTML = html;
    }

    function selectMedForBlank(medIdOrNum) {
      const med = blankMedsState.medications.find(m => m.id === medIdOrNum || String(m.fayz_house_num) === String(medIdOrNum));
      if (!med) return;

      if (blankMedsState.activeTarget === 'rx') {
        // Ensure Retsept template is visible
        switchTemplateDirect('retsept');
        const tbody = document.getElementById('rx-table-body');
        let filled = false;
        if (tbody) {
          const rows = tbody.querySelectorAll('tr');
          for (let r of rows) {
            const firstInput = r.querySelector('input');
            if (firstInput && (!firstInput.value || firstInput.value.trim() === '')) {
              firstInput.value = med.name;
              onBlankRxDrugSelect(firstInput);
              filled = true;
              break;
            }
          }
        }
        if (!filled) {
          addBlankRxRow(med);
        }
      } else if (blankMedsState.activeTarget === 'muolaja') {
        // Ensure Muolaja template is visible
        switchTemplateDirect('muolaja');
        const tbody = document.getElementById('muolaja-table-body');
        let filled = false;
        if (tbody) {
          const rows = tbody.querySelectorAll('tr');
          for (let r of rows) {
            const firstInput = r.querySelector('input');
            if (firstInput && (!firstInput.value || firstInput.value.trim() === '')) {
              firstInput.value = med.name;
              onBlankMuolajaDrugSelect(firstInput);
              filled = true;
              break;
            }
          }
        }
        if (!filled) {
          addBlankMuolajaRow(med);
        }
      }

      closeBlankClinicModal();
    }

    function switchTemplateDirect(templateId) {
      document.querySelectorAll('.template-card').forEach(card => card.classList.remove('active'));
      document.querySelectorAll('.tpl-btn').forEach(btn => btn.classList.remove('active'));

      const targetCard = document.getElementById('tpl-' + templateId);
      if (targetCard) targetCard.classList.add('active');

      const targetBtn = Array.from(document.querySelectorAll('.tpl-btn')).find(b => 
        b.getAttribute('onclick') && b.getAttribute('onclick').includes(`'${templateId}'`)
      );
      if (targetBtn) targetBtn.classList.add('active');
    }

    // Initialize engine on page load
    document.addEventListener('DOMContentLoaded', () => {
      populateBlankPatients();
      initBlankMedsEngine();
      try {
        const params = new URLSearchParams(window.location.search);
        const tpl = params.get('template') || params.get('tpl');
        if (tpl) switchTemplateDirect(tpl);
      } catch (e) {}
    });
    // Fallback immediate initialization
    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      initBlankMedsEngine();
      try {
        const params = new URLSearchParams(window.location.search);
        const tpl = params.get('template') || params.get('tpl');
        if (tpl) switchTemplateDirect(tpl);
      } catch (e) {}
    }
