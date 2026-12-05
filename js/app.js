/**
 * app.js — Controller UI per Turni Corsia.
 */
(function () {
  'use strict';

  const D = window.TurniData;
  const S = window.TurniScheduler;
  const Sync = window.TurniSync;

  let state = D.loadState();
  let activeTab = 'desiderata';
  let highlightedResidentId = '';
  let desiderataViewMode = window.innerWidth <= 860 ? 'cards' : 'grid';
  let selectedMobileResidentId = '';
  let toastTimer = null;

  // DOM refs
  const $ = (id) => document.getElementById(id);

  function showToast(msg, duration = 4200) {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, duration);
  }

  function persist(opts) {
    D.saveState(state);
    if (!Sync || (opts && opts.skipCloud)) return;
    if (opts && opts.residentId) {
      Sync.pushResidentDesiderata(
        opts.residentId,
        (state.desiderata && state.desiderata[opts.residentId]) || {}
      );
    } else {
      Sync.schedulePushFullState(state);
    }
  }

  function setTab(tab) {
    activeTab = tab;
    const isDes = tab === 'desiderata';
    $('tabDesiderata').classList.toggle('active', isDes);
    $('tabDesiderata').setAttribute('aria-selected', String(isDes));
    $('panelDesiderata').classList.toggle('active', isDes);

    $('tabSchedule').classList.toggle('active', !isDes);
    $('tabSchedule').setAttribute('aria-selected', String(!isDes));
    $('panelSchedule').classList.toggle('active', !isDes);

    if (!isDes) {
      renderScheduleView();
    }
  }

  function countDesiderataEntries() {
    let c = 0;
    const days = D.getDaysInMonth(state.year, state.month);
    for (const r of state.residents) {
      for (let d = 1; d <= days; d++) {
        for (const sh of ['M', 'P', 'N']) {
          if (D.getDesiderataValue(state, r.id, d, sh)) c++;
        }
      }
    }
    return c;
  }

  function updateBadgesAndButtons() {
    const desCount = countDesiderataEntries();
    $('badgeDesiderata').textContent = `${desCount} ${desCount === 1 ? 'voce' : 'voci'}`;

    const validation = S.validateSchedule(state);
    const hasAnyShift = Object.values(validation.stats).some((st) => st.total > 0);
    $('btnRegenerateMinimal').disabled = !hasAnyShift;

    if (!hasAnyShift) {
      $('badgeSchedule').textContent = 'Vuoto';
    } else if (validation.summary.uncoveredCount > 0 || validation.summary.hardViolationCount > 0) {
      const errs = validation.summary.uncoveredCount + validation.summary.hardViolationCount;
      $('badgeSchedule').textContent = `${errs} avvisi`;
    } else {
      $('badgeSchedule').textContent = 'Pronti ✓';
    }

    $('btnClearHighlightChanges').hidden = !(state.lastChangedSlots && state.lastChangedSlots.length > 0);
    $('printTitle').textContent = `Turni di Reparto — ${D.MONTHS_IT[state.month]} ${state.year}`;
  }

  /* =========================================================================
     MONTH / YEAR CONTROLS
     ========================================================================= */
  function initMonthPicker() {
    const sel = $('monthSelect');
    sel.innerHTML = '';
    D.MONTHS_IT.forEach((name, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = name;
      sel.appendChild(opt);
    });
    sel.value = String(state.month);
    $('yearInput').value = String(state.year);

    const onMonthYearChange = () => {
      const newMonth = Number($('monthSelect').value);
      const newYear = Number($('yearInput').value);
      if (!Number.isInteger(newYear) || newYear < 2024 || newYear > 2035) return;
      if (newMonth === state.month && newYear === state.year) return;

      state.month = newMonth;
      state.year = newYear;
      state.holidays = D.getDefaultHolidays(newYear, newMonth);
      state.holidayModes = {};
      state.holidays.forEach((hd) => {
        state.holidayModes[hd] = 'off';
      });
      state.schedule = D.createEmptySchedule(newYear, newMonth);
      state.lastChangedSlots = [];
      state.hasGenerated = false;
      persist();
      renderAll();
      showToast(`Calendario impostato su ${D.MONTHS_IT[newMonth]} ${newYear}.`);
    };

    sel.addEventListener('change', onMonthYearChange);
    $('yearInput').addEventListener('change', onMonthYearChange);
  }

  /* =========================================================================
     TAB 1: DESIDERATA (VISTA GRIGLIA + VISTA SCHEDA MOBILE)
     ========================================================================= */
  function setDesiderataViewMode(mode) {
    desiderataViewMode = mode === 'cards' ? 'cards' : 'grid';
    const isCards = desiderataViewMode === 'cards';
    const viewSel = $('desiderataViewSelect');
    if (viewSel) viewSel.value = desiderataViewMode;
    $('desiderataCardsContainer').hidden = !isCards;
    $('desiderataSheetContainer').hidden = isCards;
    $('mobileResidentPickerWrap').hidden = !isCards;
    renderDesiderataCurrentView();
  }

  function renderDesiderataCurrentView() {
    if (desiderataViewMode === 'cards') {
      renderDesiderataCards();
    } else {
      renderDesiderataTable();
    }
  }

  function renderQuickFillControls() {
    const sel = $('qfResident');
    const prev = sel.value;
    sel.innerHTML = '';

    const optAll = document.createElement('option');
    optAll.value = '__ALL__';
    optAll.textContent = 'Tutti gli specializzandi';
    sel.appendChild(optAll);

    const sorted = D.sortResidents(state.residents);
    for (const r of sorted) {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = `${r.cognome} ${r.nome} (${r.anno})`;
      sel.appendChild(opt);
    }
    if (prev && [...sel.options].some((o) => o.value === prev)) {
      sel.value = prev;
    } else if (sorted.length > 0) {
      sel.value = sorted[0].id;
    }

    // Popola anche il selettore della vista Mobile
    const mobSel = $('mobileResidentSelect');
    mobSel.innerHTML = '';
    for (const r of sorted) {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = `${r.cognome} ${r.nome}`;
      mobSel.appendChild(opt);
    }
    if (
      !selectedMobileResidentId ||
      !sorted.some((r) => r.id === selectedMobileResidentId)
    ) {
      selectedMobileResidentId = sorted.length > 0 ? sorted[0].id : '';
    }
    mobSel.value = selectedMobileResidentId;

    const days = D.getDaysInMonth(state.year, state.month);
    $('qfFrom').max = String(days);
    $('qfTo').max = String(days);
    if (Number($('qfFrom').value) > days) $('qfFrom').value = '1';
    if (Number($('qfTo').value) > days) $('qfTo').value = String(days);
  }

  function renderDesiderataCards() {
    const container = $('desiderataCardsContainer');
    container.innerHTML = '';

    const r = D.getResidentById(state, selectedMobileResidentId);
    if (!r) {
      container.innerHTML = '<p class="helper-hint">Nessuno specializzando selezionato.</p>';
      return;
    }

    const days = D.getDaysInMonth(state.year, state.month);

    // Intestazione pulita fissa delle 3 colonne M / P / N
    const listWrap = document.createElement('div');
    listWrap.className = 'des-mobile-list';

    const headerRow = document.createElement('div');
    headerRow.className = 'des-mobile-head';
    headerRow.innerHTML =
      '<span>Giorno</span><span>M (8-14)</span><span>P (14-20)</span><span>N (20-8)</span>';
    listWrap.appendChild(headerRow);

    for (let d = 1; d <= days; d++) {
      const wd = D.getWeekday(state.year, state.month, d);
      const dayType = D.getDayType(state, d);
      const isHol = typeof D.isHoliday === 'function' ? D.isHoliday(state, d) : (state.holidays || []).includes(d);

      const row = document.createElement('div');
      row.className = 'des-mobile-row';
      if (dayType === 'holiday') row.classList.add('is-holiday');
      else if (dayType === 'sunday') row.classList.add('is-sunday');
      else if (dayType === 'saturday') row.classList.add('is-saturday');

      const dayCol = document.createElement('div');
      dayCol.className = 'des-mobile-day';
      dayCol.innerHTML = `<span class="des-mobile-num">${d}</span><span class="des-mobile-wd">${D.WEEKDAYS_SHORT_IT[wd]}${
        isHol ? ' (F)' : ''
      }</span>`;
      row.appendChild(dayCol);

      if (dayType === 'holiday') {
        const holSpan = document.createElement('div');
        holSpan.className = 'des-mobile-holiday-txt';
        holSpan.textContent = 'Festivo — nessun turno';
        row.appendChild(holSpan);
      } else {
        const shifts = [
          { key: 'M', label: 'Mattina' },
          { key: 'P', label: 'Pomeriggio' },
          { key: 'N', label: 'Notte' },
        ];

        for (const sh of shifts) {
          const val = D.getDesiderataValue(state, r.id, d, sh.key);
          const sel = document.createElement('select');
          sel.className = 'des-mobile-select';
          sel.dataset.val = val;
          sel.setAttribute('aria-label', `${r.cognome} ${d} ${D.MONTHS_IT[state.month]} ${sh.label}`);

          for (const optDef of D.DESIDERATA_OPTIONS) {
            const opt = document.createElement('option');
            opt.value = optDef.value;
            opt.textContent = optDef.value ? optDef.label : '—';
            sel.appendChild(opt);
          }
          sel.value = val;

          sel.addEventListener('change', () => {
            const v = sel.value;
            sel.dataset.val = v;
            D.setDesiderataValue(state, r.id, d, sh.key, v);
            persist({ residentId: r.id });
            updateBadgesAndButtons();
          });

          row.appendChild(sel);
        }
      }

      listWrap.appendChild(row);
    }

    container.appendChild(listWrap);
  }

  function renderDesiderataTable() {
    const table = $('desiderataTable');
    const days = D.getDaysInMonth(state.year, state.month);
    const residents = D.sortResidents(state.residents);

    const thead = document.createElement('thead');

    // Row 1: Giorni
    const trDays = document.createElement('tr');
    const thYear = document.createElement('th');
    thYear.rowSpan = 2;
    thYear.className = 'sticky-col-year';
    thYear.textContent = 'Anno';
    trDays.appendChild(thYear);

    const thName = document.createElement('th');
    thName.rowSpan = 2;
    thName.className = 'sticky-col-name';
    thName.textContent = 'Specializzando';
    trDays.appendChild(thName);

    for (let d = 1; d <= days; d++) {
      const wd = D.getWeekday(state.year, state.month, d);
      const dayType = D.getDayType(state, d);
      const th = document.createElement('th');
      th.colSpan = 3;
      th.className = 'day-sep-right';
      if (dayType === 'holiday') th.classList.add('day-holiday');
      else if (dayType === 'sunday') th.classList.add('day-sunday');
      else if (dayType === 'saturday') th.classList.add('day-saturday');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-header-btn';
      btn.title =
        dayType === 'holiday'
          ? 'Festivo (nessuna copertura di corsia). Clicca per togliere festivo.'
          : 'Clicca per segnare questo giorno come Festivo (nessuna copertura di corsia).';
      btn.textContent =
        dayType === 'holiday'
          ? `${D.WEEKDAYS_SHORT_IT[wd]} ${d} ★`
          : `${D.WEEKDAYS_SHORT_IT[wd]} ${d}`;
      btn.addEventListener('click', () => {
        toggleHoliday(d);
      });
      th.appendChild(btn);
      trDays.appendChild(th);
    }
    thead.appendChild(trDays);

    // Row 2: M / P / N
    const trSub = document.createElement('tr');
    for (let d = 1; d <= days; d++) {
      const dayType = D.getDayType(state, d);
      const shifts = [
        { key: 'M', label: 'M', title: 'Mattina (8-14)' },
        { key: 'P', label: 'P', title: 'Pomeriggio (14-20)' },
        { key: 'N', label: 'N', title: 'Notte (20-8)' },
      ];
      shifts.forEach((sh, idx) => {
        const th = document.createElement('th');
        th.textContent = sh.label;
        th.title = sh.title;
        if (idx === 2) th.classList.add('day-sep-right');
        if (dayType === 'holiday') th.classList.add('day-holiday');
        else if (dayType === 'sunday') th.classList.add('day-sunday');
        trSub.appendChild(th);
      });
    }
    thead.appendChild(trSub);

    // Body
    const tbody = document.createElement('tbody');
    let lastYear = null;

    for (const r of residents) {
      const tr = document.createElement('tr');

      const tdYear = document.createElement('td');
      tdYear.className = 'sticky-col-year';
      tdYear.textContent = r.anno !== lastYear ? `${r.anno}` : '';
      lastYear = r.anno;
      tr.appendChild(tdYear);

      const tdName = document.createElement('td');
      tdName.className = 'sticky-col-name';
      tdName.textContent = `${r.cognome} ${r.nome}`;
      tr.appendChild(tdName);

      for (let d = 1; d <= days; d++) {
        const dayType = D.getDayType(state, d);
        ['M', 'P', 'N'].forEach((sh, idx) => {
          const td = document.createElement('td');
          if (idx === 2) td.classList.add('day-sep-right');
          if (dayType === 'holiday') td.classList.add('cell-holiday');
          else if (dayType === 'holiday_morning' && sh === 'P') td.classList.add('cell-sunday-na');

          const wrap = document.createElement('div');
          wrap.className = 'des-cell-wrap';

          const sel = document.createElement('select');
          sel.className = 'des-select';
          sel.setAttribute('aria-label', `${r.cognome} ${d} ${D.MONTHS_IT[state.month]} ${sh}`);
          const currentVal = D.getDesiderataValue(state, r.id, d, sh);
          sel.dataset.val = currentVal;

          for (const optDef of D.DESIDERATA_OPTIONS) {
            const opt = document.createElement('option');
            opt.value = optDef.value;
            opt.textContent = optDef.label;
            sel.appendChild(opt);
          }
          sel.value = currentVal;

          sel.addEventListener('change', () => {
            const val = sel.value;
            sel.dataset.val = val;
            D.setDesiderataValue(state, r.id, d, sh, val);
            persist({ residentId: r.id });
            updateBadgesAndButtons();
          });

          wrap.appendChild(sel);
          td.appendChild(wrap);
          tr.appendChild(td);
        });
      }

      tbody.appendChild(tr);
    }

    table.innerHTML = '';
    table.appendChild(thead);
    table.appendChild(tbody);
  }

  function toggleHoliday(day) {
    const idx = state.holidays.indexOf(day);
    if (idx >= 0) {
      state.holidays.splice(idx, 1);
      showToast(`${day} ${D.MONTHS_IT[state.month]} rimosso dai festivi.`);
    } else {
      state.holidays.push(day);
      state.holidays.sort((a, b) => a - b);
      // Pulisce eventuali turni in quel giorno festivo
      if (state.schedule[day]) {
        state.schedule[day] = {
          M_senior: null,
          M_junior: null,
          P_senior: null,
          P_junior: null,
          N: null,
        };
      }
      showToast(`${day} ${D.MONTHS_IT[state.month]} impostato come Festivo (nessuna copertura di corsia).`);
    }
    persist();
    applyIncomingShareHash();
    initCloudSync();
    renderAll();
    setDesiderataViewMode(desiderataViewMode);
  }

  /* =========================================================================
     TAB 2: SCHEDULE VIEW & LIVE ALTERNATIVES DROPDOWNS
     ========================================================================= */

  /**
   * Popola dinamicamente un <select> di uno slot con le alternative raggruppate
   * in base allo stato CORRENTE di desiderata e turni.
   */
  function populateSlotSelectOptions(sel, day, slotKey, role, expanded) {
    const currentId = state.schedule[day] ? state.schedule[day][slotKey] : null;
    sel.innerHTML = '';

    // Opzione vuota
    const optEmpty = document.createElement('option');
    optEmpty.value = '';
    optEmpty.textContent = expanded ? '— Vuoto (rimuovi)' : '—';
    sel.appendChild(optEmpty);

    if (!expanded) {
      // Quando chiuso, basta l'opzione corrente (più leggibile e veloce)
      if (currentId) {
        const r = D.getResidentById(state, currentId);
        if (r) {
          const opt = document.createElement('option');
          opt.value = r.id;
          opt.textContent = `${r.cognome} (${r.anno})`;
          sel.appendChild(opt);
        }
      }
      sel.value = currentId || '';
      return;
    }

    // Quando aperto: calcola tutte le alternative in tempo reale!
    const alts = S.getAlternativesForSlot(state, day, slotKey, role);

    function appendGroup(label, items) {
      if (items.length === 0) return;
      const og = document.createElement('optgroup');
      og.label = label;
      for (const item of items) {
        const opt = document.createElement('option');
        opt.value = item.resident.id;
        const parts = [`${item.resident.cognome} (${item.resident.anno})`];
        if (slotKey === 'N') {
          parts.push(`${item.nights}N · ${item.totalShifts}t`);
        } else {
          parts.push(`${item.totalShifts} turni`);
        }
        if (item.isAdjacent && item.tier === 0 && slotKey !== 'N') {
          parts.push('vicino');
        }
        if (item.reasons.length > 0) {
          parts.push(item.reasons.join(', '));
        }
        if (item.isCurrent) {
          parts.push('[attuale]');
        }
        opt.textContent = parts.join(' · ');
        og.appendChild(opt);
      }
      sel.appendChild(og);
    }

    appendGroup('✓ Disponibili (consigliati)', alts.recommended);
    appendGroup('⚠ Disponibili con 12h oggi', alts.twelveHours);
    appendGroup('🟣 Solo emergenza (SP)', alts.sp);
    appendGroup('⛔ Non disponibili / Bloccati', alts.blocked);

    sel.value = currentId || '';
  }

  function createSlotControl(day, slotDef, validation, changedSet) {
    const currentId = state.schedule[day] ? state.schedule[day][slotDef.key] : null;
    const issues = validation.cellIssues[`${day}:${slotDef.key}`] || [];
    const isChanged = changedSet.has(`${day}:${slotDef.key}`);

    const box = document.createElement('div');
    box.className = 'slot-box';

    const sel = document.createElement('select');
    sel.className = 'slot-select';
    sel.setAttribute(
      'aria-label',
      `${day} ${D.MONTHS_IT[state.month]} ${slotDef.shift} ${slotDef.role}`
    );

    if (!currentId) sel.classList.add('is-empty');
    else if (slotDef.key === 'N') sel.classList.add('is-night-filled');

    const hasError = issues.some((i) => i.level === 'error');
    const hasWarn = issues.some((i) => i.level === 'warn');
    const hasSP = issues.some((i) => i.level === 'sp');

    if (hasError) sel.classList.add('is-error');
    else if (hasWarn) sel.classList.add('is-warn');
    else if (hasSP) sel.classList.add('is-sp');

    if (isChanged) sel.classList.add('is-changed');
    if (highlightedResidentId && currentId === highlightedResidentId) {
      sel.classList.add('is-highlighted');
    }

    populateSlotSelectOptions(sel, day, slotDef.key, slotDef.role, false);

    // Espandi le alternative dinamiche appena l'utente interagisce col menu a tendina
    const expand = () => {
      populateSlotSelectOptions(sel, day, slotDef.key, slotDef.role, true);
    };
    const collapse = () => {
      populateSlotSelectOptions(sel, day, slotDef.key, slotDef.role, false);
    };

    sel.addEventListener('pointerdown', expand);
    sel.addEventListener('focus', expand);
    sel.addEventListener('blur', collapse);

    sel.addEventListener('change', () => {
      const newVal = sel.value || null;
      const cleared = S.applyManualAssignment(state, day, slotDef.key, newVal);
      // Rimuovi il flag changed su questo slot perché modificato a mano
      state.lastChangedSlots = (state.lastChangedSlots || []).filter(
        (k) => k !== `${day}:${slotDef.key}`
      );
      persist();
      renderScheduleView();
      updateBadgesAndButtons();

      if (cleared.length > 0) {
        const res = D.getResidentById(state, newVal);
        const list = cleared
          .map((c) => `${c.day} ${D.MONTHS_IT[state.month]} (${c.slotKey.split('_')[0]} - ${c.reason})`)
          .join(', ');
        showToast(
          `Notte assegnata a ${res ? res.cognome : ''}: liberati automaticamente ${list}.`,
          6000
        );
      }
    });

    box.appendChild(sel);

    // Mostra la riga badge sotto il select solo se c'è un avviso/SP/modifica
    let badgeEl = null;
    if (hasError) {
      badgeEl = document.createElement('span');
      badgeEl.className = 'mini-badge mini-badge-err';
      badgeEl.textContent = issues.find((i) => i.level === 'error').text;
    } else if (hasWarn) {
      badgeEl = document.createElement('span');
      badgeEl.className = 'mini-badge mini-badge-warn';
      badgeEl.textContent = issues.find((i) => i.level === 'warn').text;
    } else if (hasSP) {
      badgeEl = document.createElement('span');
      badgeEl.className = 'mini-badge mini-badge-sp';
      badgeEl.textContent = 'SP';
      badgeEl.title = 'Coperto con SP (nessun altro disponibile)';
    } else if (isChanged) {
      badgeEl = document.createElement('span');
      badgeEl.className = 'mini-badge mini-badge-changed';
      badgeEl.textContent = 'Aggiornato';
    }

    if (badgeEl) {
      const meta = document.createElement('div');
      meta.className = 'slot-meta-row';
      meta.appendChild(badgeEl);
      box.appendChild(meta);
    }

    return box;
  }

  function renderHighlightSelect() {
    const sel = $('highlightResidentSelect');
    sel.innerHTML = '<option value="">— Nessuno —</option>';
    for (const r of D.sortResidents(state.residents)) {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = `${r.cognome} ${r.nome} (${r.anno})`;
      sel.appendChild(opt);
    }
    sel.value = highlightedResidentId || '';
  }

  function renderScheduleView() {
    const tbody = $('scheduleBody');
    tbody.innerHTML = '';

    const days = D.getDaysInMonth(state.year, state.month);
    const validation = S.validateSchedule(state);
    const changedSet = new Set(state.lastChangedSlots || []);

    for (let d = 1; d <= days; d++) {
      const wd = D.getWeekday(state.year, state.month, d);
      const dayType = D.getDayType(state, d);
      const isHol = D.isHoliday(state, d);
      const holMode = isHol ? D.getHolidayMode(state, d) : null;
      const tr = document.createElement('tr');
      if (dayType === 'sunday' || dayType === 'holiday_morning') tr.className = 'row-sunday';
      else if (dayType === 'holiday') tr.className = 'row-holiday';
      else if (dayType === 'saturday') tr.className = 'row-saturday';

      const tdWd = document.createElement('td');
      tdWd.className = 'day-cell-weekday';
      const wdSpan = document.createElement('span');
      wdSpan.textContent = D.WEEKDAYS_IT[wd];
      tdWd.appendChild(wdSpan);

      // Selettore modalità per i giorni festivi (es. 1 e 6 gennaio)
      if (isHol) {
        const modeSel = document.createElement('select');
        modeSel.className = 'holiday-mode-select no-print';
        modeSel.setAttribute('aria-label', `Modalità festivo ${d} ${D.MONTHS_IT[state.month]}`);
        [
          { value: 'off', label: 'Festivo (nessuno)' },
          { value: 'sunday', label: 'Come domenica (solo M)' },
          { value: 'workday', label: 'Come lavorativo (M+P)' },
        ].forEach((optDef) => {
          const o = document.createElement('option');
          o.value = optDef.value;
          o.textContent = optDef.label;
          modeSel.appendChild(o);
        });
        modeSel.value = holMode;
        modeSel.addEventListener('change', () => {
          const newMode = modeSel.value;
          D.setHolidayMode(state, d, newMode);
          // Pulisce eventuali slot non più validi in base alla nuova modalità
          if (newMode === 'off') {
            state.schedule[d] = {
              M_senior: null,
              M_junior: null,
              P_senior: null,
              P_junior: null,
              N: null,
            };
          } else if (newMode === 'sunday') {
            state.schedule[d].M_junior = null;
            state.schedule[d].P_senior = null;
            state.schedule[d].P_junior = null;
          }
          persist();
          renderAll();
          const labelMap = {
            off: 'Festivo (nessuno specializzando)',
            sunday: 'Come domenica (1 specializzando al mattino)',
            workday: 'Come giorno lavorativo (M+P con 2 specializzandi)',
          };
          showToast(`${d} ${D.MONTHS_IT[state.month]}: ${labelMap[newMode]}.`);
        });
        tdWd.appendChild(modeSel);
      }
      tr.appendChild(tdWd);

      const tdNum = document.createElement('td');
      tdNum.className = 'day-cell-num';
      tdNum.textContent = String(d);
      tr.appendChild(tdNum);

      if (dayType === 'holiday') {
        const tdHol = document.createElement('td');
        tdHol.colSpan = 3;
        tdHol.className = 'holiday-banner';
        tdHol.textContent = 'Festivo — nessuna partecipazione degli specializzandi di corsia';
        tr.appendChild(tdHol);
        tbody.appendChild(tr);
        continue;
      }

      // MATTINA (8-14)
      const tdM = document.createElement('td');
      tdM.dataset.label = 'Mattina (8-14)';
      if (dayType === 'sunday' || dayType === 'holiday_morning') {
        const wrap = document.createElement('div');
        wrap.className = 'shift-single';
        wrap.appendChild(
          createSlotControl(
            d,
            { key: 'M_senior', shift: 'M', role: 'senior', required: true },
            validation,
            changedSet
          )
        );
        tdM.appendChild(wrap);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'shift-pair';
        wrap.appendChild(
          createSlotControl(
            d,
            { key: 'M_senior', shift: 'M', role: 'senior', required: true },
            validation,
            changedSet
          )
        );
        wrap.appendChild(
          createSlotControl(
            d,
            { key: 'M_junior', shift: 'M', role: 'junior', required: true },
            validation,
            changedSet
          )
        );
        tdM.appendChild(wrap);
      }
      tr.appendChild(tdM);

      // POMERIGGIO (14-20)
      const tdP = document.createElement('td');
      tdP.dataset.label = 'Pomeriggio (14-20)';
      if (dayType === 'holiday_morning') {
        tdP.className = 'slot-na';
        tdP.textContent = '—';
      } else if (dayType === 'sunday') {
        const wrap = document.createElement('div');
        wrap.className = 'shift-single';
        wrap.appendChild(
          createSlotControl(
            d,
            { key: 'P_senior', shift: 'P', role: 'senior', required: true },
            validation,
            changedSet
          )
        );
        tdP.appendChild(wrap);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'shift-pair';
        wrap.appendChild(
          createSlotControl(
            d,
            { key: 'P_senior', shift: 'P', role: 'senior', required: true },
            validation,
            changedSet
          )
        );
        wrap.appendChild(
          createSlotControl(
            d,
            { key: 'P_junior', shift: 'P', role: 'junior', required: true },
            validation,
            changedSet
          )
        );
        tdP.appendChild(wrap);
      }
      tr.appendChild(tdP);

      // NOTTE (20-8)
      const tdN = document.createElement('td');
      tdN.dataset.label = 'Notte (20-8)';
      if (dayType === 'saturday') {
        tdN.className = 'slot-na';
        tdN.textContent = 'No notte corsia (Sab)';
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'shift-single';
        wrap.appendChild(
          createSlotControl(
            d,
            { key: 'N', shift: 'N', role: 'any', required: false },
            validation,
            changedSet
          )
        );
        tdN.appendChild(wrap);
      }
      tr.appendChild(tdN);

      tbody.appendChild(tr);
    }

    renderSidebar(validation);
    renderHighlightSelect();
  }

  function renderSidebar(validation) {
    // Tabella statistiche
    const statsBody = $('statsBody');
    statsBody.innerHTML = '';

    for (const r of D.sortResidents(state.residents)) {
      const st = validation.stats[r.id];
      const tr = document.createElement('tr');
      if (highlightedResidentId === r.id) tr.classList.add('is-highlighted-row');
      tr.title = 'Clicca per evidenziare i turni di questo specializzando';
      tr.addEventListener('click', () => {
        highlightedResidentId = highlightedResidentId === r.id ? '' : r.id;
        renderScheduleView();
      });

      const tdName = document.createElement('td');
      tdName.innerHTML = `${escapeHtml(r.cognome)} <span class="year-pill">${r.anno}</span>`;
      tr.appendChild(tdName);

      const vals = [
        st.mornings,
        st.afternoons,
        st.sundays,
        st.nights,
        st.total,
        st.twelveHourDays,
        st.spUsed,
      ];
      vals.forEach((v, i) => {
        const td = document.createElement('td');
        td.textContent = String(v);
        if (i === 4) td.style.fontWeight = '700';
        if (i === 3 && v !== 1) td.style.color = '#b45309';
        if (i === 5 && v > 0) td.style.color = '#b45309';
        if (i === 6 && v > 0) td.style.color = '#5b21b6';
        tr.appendChild(td);
      });

      statsBody.appendChild(tr);
    }

    // Lista avvisi
    const list = $('issuesList');
    list.innerHTML = '';
    const badge = $('issuesCountBadge');

    const hasAnyShift = Object.values(validation.stats).some((st) => st.total > 0);
    if (!hasAnyShift) {
      badge.className = 'status-pill status-warn';
      badge.textContent = 'Vuoto';
      const li = document.createElement('li');
      li.className = 'issue-item issue-warn';
      li.textContent = 'Premi "Crea turni" in alto per generare automaticamente il piano del mese.';
      list.appendChild(li);
      return;
    }

    if (validation.globalIssues.length === 0) {
      badge.className = 'status-pill status-ok';
      badge.textContent = 'Tutto OK';
      const li = document.createElement('li');
      li.className = 'issue-item issue-ok';
      const spInfo =
        validation.summary.spCount > 0
          ? ` (${validation.summary.spCount} turno/i coperti con SP)`
          : '';
      const h12Info =
        validation.summary.twelveHCount > 0
          ? ` (${validation.summary.twelveHCount} giornata/e da 12h)`
          : '';
      li.textContent = `Tutti i vincoli principali sono rispettati!${spInfo}${h12Info}`;
      list.appendChild(li);
    } else {
      const hasErr = validation.globalIssues.some((i) => i.level === 'error');
      badge.className = hasErr ? 'status-pill status-err' : 'status-pill status-warn';
      badge.textContent = `${validation.globalIssues.length} ${
        validation.globalIssues.length === 1 ? 'avviso' : 'avvisi'
      }`;
      for (const issue of validation.globalIssues) {
        const li = document.createElement('li');
        li.className = `issue-item ${issue.level === 'error' ? 'issue-err' : 'issue-warn'}`;
        li.textContent = issue.text;
        list.appendChild(li);
      }
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* =========================================================================
     ACTIONS: GENERATE / REGENERATE / QUICK FILL / DEMO
     ========================================================================= */
  function handleGenerate() {
    if (state.residents.length === 0) {
      showToast('Aggiungi almeno uno specializzando prima di generare i turni.');
      return;
    }
    const res = S.generateSchedule(state);
    state.schedule = res.schedule;
    state.lastChangedSlots = [];
    state.hasGenerated = true;
    persist();
    setTab('schedule');
    updateBadgesAndButtons();

    const val = S.validateSchedule(state);
    const extras = [];
    if (val.summary.spCount > 0) extras.push(`${val.summary.spCount} SP`);
    if (val.summary.twelveHCount > 0) extras.push(`${val.summary.twelveHCount} turni 12h`);
    if (val.summary.uncoveredCount > 0) extras.push(`${val.summary.uncoveredCount} scoperti`);
    const suffix = extras.length ? ` (${extras.join(', ')})` : ' — copertura completa senza conflitti!';
    showToast(`Turni generati per ${D.MONTHS_IT[state.month]} ${state.year}${suffix}`, 5000);
  }

  function handleRegenerateMinimal() {
    const res = S.regenerateMinimal(state);
    state.schedule = res.schedule;
    state.lastChangedSlots = res.changedSlots;
    state.hasGenerated = true;
    persist();
    setTab('schedule');
    updateBadgesAndButtons();

    if (res.changedCount === 0) {
      showToast('Nessuna modifica necessaria: tutti i turni esistenti rispettano già i nuovi desiderata!');
    } else {
      showToast(
        `Rigenerazione completata: ${res.changedCount} ${
          res.changedCount === 1 ? 'turno modificato' : 'turni modificati'
        }, ${res.keptCount} mantenuti invariati.`,
        5500
      );
    }
  }

  function handleQuickFill() {
    const target = $('qfResident').value;
    const days = D.getDaysInMonth(state.year, state.month);
    let from = Math.max(1, Math.min(days, Number($('qfFrom').value) || 1));
    let to = Math.max(1, Math.min(days, Number($('qfTo').value) || from));
    if (from > to) [from, to] = [to, from];

    const shiftMode = $('qfShift').value;
    const value = $('qfValue').value;
    const shifts =
      shiftMode === 'ALL' ? ['M', 'P', 'N'] : shiftMode === 'MP' ? ['M', 'P'] : [shiftMode];

    const targets =
      target === '__ALL__' ? state.residents.map((r) => r.id) : [target];

    for (const rId of targets) {
      for (let d = from; d <= to; d++) {
        for (const sh of shifts) {
          D.setDesiderataValue(state, rId, d, sh, value);
        }
      }
    }

    if (target !== '__ALL__') {
      persist({ residentId: target });
    } else {
      persist();
    }
    renderDesiderataCurrentView();
    updateBadgesAndButtons();
    showToast(`Desiderata aggiornati (${from}–${to} ${D.MONTHS_IT[state.month]}).`);
  }

  function handleLoadDemo() {
    if (
      countDesiderataEntries() > 0 &&
      !window.confirm('Sostituire i desiderata attuali con un set di esempio per Gennaio 2027?')
    ) {
      return;
    }

    state.desiderata = {};
    const setRange = (id, d1, d2, val, shifts = ['M', 'P', 'N']) => {
      if (!D.getResidentById(state, id)) return;
      for (let d = d1; d <= d2; d++) {
        for (const sh of shifts) D.setDesiderataValue(state, id, d, sh, val);
      }
    };

    // Esempio realistico per i 7 specializzandi di Gennaio 2027
    setRange('colitta', 2, 5, 'FERIE');
    setRange('colitta', 14, 14, 'AMBU', ['M']);
    setRange('colitta', 21, 21, 'AMBU', ['M']);
    setRange('colitta', 26, 27, 'SP');

    setRange('bernardini', 11, 13, 'FERIE');
    setRange('bernardini', 19, 19, 'AMBU', ['M', 'P']);
    setRange('bernardini', 28, 29, 'X');

    setRange('ginanni', 7, 9, 'X');
    setRange('ginanni', 18, 20, 'FERIE');
    setRange('ginanni', 24, 24, 'SP', ['M']);

    setRange('ceccarelli', 4, 5, 'AMBU', ['M']);
    setRange('ceccarelli', 15, 17, 'FERIE');
    setRange('ceccarelli', 25, 25, 'X');

    setRange('marra', 8, 10, 'FERIE');
    setRange('marra', 22, 22, 'AMBU', ['M', 'P']);

    setRange('falchetti', 12, 13, 'X');
    setRange('falchetti', 27, 30, 'FERIE');

    setRange('capra', 2, 4, 'X');
    setRange('capra', 16, 16, 'AMBU', ['M']);
    setRange('capra', 23, 24, 'SP');

    persist();
    renderDesiderataCurrentView();
    updateBadgesAndButtons();
    showToast('Desiderata di esempio caricati! Premi "Crea turni" per provarli.');
  }

  /* =========================================================================
     DIALOG: RESIDENTS MANAGEMENT
     ========================================================================= */
  function renderResidentsEditor() {
    const container = $('residentsEditorList');
    container.innerHTML = '';

    for (const r of D.sortResidents(state.residents)) {
      const row = document.createElement('div');
      row.className = 'res-editor-row';

      const inpCog = document.createElement('input');
      inpCog.type = 'text';
      inpCog.value = r.cognome;
      inpCog.ariaLabel = 'Cognome';
      inpCog.addEventListener('change', () => {
        r.cognome = inpCog.value.trim() || r.cognome;
        persist();
        renderAll();
      });

      const inpNom = document.createElement('input');
      inpNom.type = 'text';
      inpNom.value = r.nome;
      inpNom.ariaLabel = 'Nome';
      inpNom.addEventListener('change', () => {
        r.nome = inpNom.value.trim() || r.nome;
        persist();
        renderAll();
      });

      const selYear = document.createElement('select');
      selYear.ariaLabel = 'Anno';
      ['IV', 'III', 'II', 'I'].forEach((y) => {
        const o = document.createElement('option');
        o.value = y;
        o.textContent = `${y} Anno`;
        selYear.appendChild(o);
      });
      selYear.value = r.anno;
      selYear.addEventListener('change', () => {
        r.anno = selYear.value;
        persist();
        renderAll();
      });

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn btn-ghost btn-sm btn-danger-text';
      btnDel.textContent = 'Rimuovi';
      btnDel.addEventListener('click', () => {
        if (!window.confirm(`Rimuovere ${r.cognome} ${r.nome}?`)) return;
        state.residents = state.residents.filter((x) => x.id !== r.id);
        delete state.desiderata[r.id];
        // Rimuovi anche dallo schedule
        const days = D.getDaysInMonth(state.year, state.month);
        for (let d = 1; d <= days; d++) {
          for (const k of ['M_senior', 'M_junior', 'P_senior', 'P_junior', 'N']) {
            if (state.schedule[d] && state.schedule[d][k] === r.id) {
              state.schedule[d][k] = null;
            }
          }
        }
        persist();
        renderResidentsEditor();
        renderAll();
      });

      row.append(inpCog, inpNom, selYear, btnDel);
      container.appendChild(row);
    }
  }

  /* =========================================================================
     EXPORT / IMPORT / COPY
     ========================================================================= */
  function buildScheduleRowsForExport() {
    const days = D.getDaysInMonth(state.year, state.month);
    const rows = [
      ['Giorno', 'N°', 'Mattina (8-14)', 'Pomeriggio (14-20)', 'Notte (20-8)'],
    ];

    const nameOf = (id) => {
      if (!id) return '';
      const r = D.getResidentById(state, id);
      return r ? r.cognome : '';
    };

    for (let d = 1; d <= days; d++) {
      const wd = D.WEEKDAYS_IT[D.getWeekday(state.year, state.month, d)];
      const dayType = D.getDayType(state, d);
      const s = state.schedule[d] || {};

      if (dayType === 'holiday') {
        rows.push([wd, String(d), 'FESTIVO', 'FESTIVO', '']);
      } else if (dayType === 'holiday_morning') {
        rows.push([wd, String(d), nameOf(s.M_senior), '', nameOf(s.N)]);
      } else if (dayType === 'sunday') {
        rows.push([wd, String(d), nameOf(s.M_senior), nameOf(s.P_senior), nameOf(s.N)]);
      } else {
        const mNames = [nameOf(s.M_senior), nameOf(s.M_junior)].filter(Boolean).join(' / ');
        const pNames = [nameOf(s.P_senior), nameOf(s.P_junior)].filter(Boolean).join(' / ');
        rows.push([wd, String(d), mNames, pNames, dayType === 'saturday' ? '' : nameOf(s.N)]);
      }
    }
    return rows;
  }

  function exportCSV() {
    const rows = buildScheduleRowsForExport();
    const csv =
      '\uFEFF' +
      rows
        .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(';'))
        .join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `turni_corsia_${D.MONTHS_IT[state.month].toLowerCase()}_${state.year}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('File CSV scaricato.');
  }

  function copyTableForSheets() {
    const rows = buildScheduleRowsForExport();
    const tsv = rows.map((r) => r.join('\t')).join('\n');
    navigator.clipboard
      .writeText(tsv)
      .then(() => showToast('Tabella copiata! Puoi incollarla direttamente in Google Sheets o Excel.'))
      .catch(() => showToast('Impossibile accedere agli appunti: usa "Esporta CSV".'));
  }

  function exportJSON() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `turni_corsia_backup_${D.MONTHS_IT[state.month].toLowerCase()}_${state.year}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup JSON scaricato.');
  }

  function importJSONFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || !Array.isArray(parsed.residents)) {
          throw new Error('Formato non valido');
        }
        D.ensureScheduleDays(parsed);
        state = parsed;
        persist();
        $('monthSelect').value = String(state.month);
        $('yearInput').value = String(state.year);
        renderAll();
        $('exportDialog').close();
        showToast('Backup importato con successo!');
      } catch {
        showToast('Errore: il file selezionato non è un backup JSON valido.');
      }
    };
    reader.readAsText(file);
  }

  /* =========================================================================
     CLOUD SYNC (FIREBASE) & SHARE LINK (WHATSAPP)
     ========================================================================= */
  function updateSyncUI(info) {
    const st = info || (Sync ? Sync.getStatus() : { status: 'local', message: 'Solo locale' });
    const dot = $('syncDot');
    const lbl = $('syncLabel');
    const box = $('syncStatusBox');

    if (dot) {
      dot.className = `sync-dot dot-${st.status}`;
    }
    if (lbl) {
      lbl.textContent =
        st.status === 'connected'
          ? 'Live'
          : st.status === 'connecting'
          ? 'Connessione...'
          : 'Sync / Condividi';
    }
    if (box) {
      box.className = `sync-status-box status-${st.status}`;
      box.textContent = st.message;
    }
  }

  function renderShareResidentSelect() {
    const sel = $('shareResidentSelect');
    if (!sel) return;
    const prev = sel.value || selectedMobileResidentId;
    sel.innerHTML = '';
    for (const r of D.sortResidents(state.residents)) {
      const o = document.createElement('option');
      o.value = r.id;
      o.textContent = `${r.cognome} ${r.nome} (${r.anno})`;
      sel.appendChild(o);
    }
    if (prev && [...sel.options].some((o) => o.value === prev)) {
      sel.value = prev;
    }
  }

  function applyIncomingShareHash() {
    if (!Sync) return;
    const payload = Sync.parseShareHash();
    if (!payload) return;

    Sync.clearShareHash();

    if (payload.t === 'res' && payload.id && payload.d) {
      if (!state.desiderata) state.desiderata = {};
      state.desiderata[payload.id] = {};
      for (const [day, shifts] of Object.entries(payload.d)) {
        state.desiderata[payload.id][day] = {
          M: shifts.M || '',
          P: shifts.P || '',
          N: shifts.N || '',
        };
      }
      persist({ residentId: payload.id });
      const res = D.getResidentById(state, payload.id);
      const label = res ? `${res.cognome} ${res.nome}` : payload.id;
      showToast(`Desiderata di ${label} importati e uniti con successo!`, 6000);
    } else if (payload.t === 'all' && Array.isArray(payload.r)) {
      state.year = Number(payload.y || state.year);
      state.month = Number(payload.m ?? state.month);
      state.holidays = Array.isArray(payload.h) ? payload.h : state.holidays;
      state.residents = payload.r;
      state.desiderata = payload.d || {};
      state.schedule = payload.s || D.createEmptySchedule(state.year, state.month);
      D.ensureScheduleDays(state);
      persist();
      $('monthSelect').value = String(state.month);
      $('yearInput').value = String(state.year);
      showToast('Desiderata e turni caricati dal link condiviso!', 6000);
    }
  }

  function parseFirebaseConfigInput(rawText, roomId) {
    const trimmed = (rawText || '').trim();
    if (!trimmed) return null;

    // Supporta sia JSON puro sia l'oggetto JS copiato direttamente da Firebase Console
    let obj = null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      const cleaned = trimmed
        .replace(/const\s+\w+\s*=\s*/, '')
        .replace(/;\s*$/, '')
        .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
        .replace(/'/g, '"')
        .replace(/,\s*}/g, '}');
      obj = JSON.parse(cleaned);
    }

    if (!obj || !obj.apiKey || !obj.projectId) return null;
    return {
      apiKey: String(obj.apiKey).trim(),
      authDomain: String(obj.authDomain || `${obj.projectId}.firebaseapp.com`).trim(),
      projectId: String(obj.projectId).trim(),
      storageBucket: String(obj.storageBucket || '').trim(),
      messagingSenderId: String(obj.messagingSenderId || '').trim(),
      appId: String(obj.appId || '').trim(),
      roomId: (roomId || 'corsia-gennaio-2027').trim(),
    };
  }

  function initCloudSync() {
    if (!Sync) return;

    const syncDialog = $('syncDialog');
    attachBackdropClose(syncDialog);

    $('btnCloudSync').addEventListener('click', () => {
      const cfg = Sync.getEffectiveConfig();
      $('syncRoomId').value = cfg.roomId || 'corsia-gennaio-2027';
      if (cfg.apiKey && cfg.projectId) {
        $('syncConfigPaste').value = JSON.stringify(
          {
            apiKey: cfg.apiKey,
            authDomain: cfg.authDomain,
            projectId: cfg.projectId,
            appId: cfg.appId,
          },
          null,
          2
        );
      } else {
        $('syncConfigPaste').value = '';
      }
      renderShareResidentSelect();
      updateSyncUI();
      syncDialog.showModal();
    });

    $('btnSaveConnectSync').addEventListener('click', async () => {
      const roomId = $('syncRoomId').value.trim() || 'corsia-gennaio-2027';
      const raw = $('syncConfigPaste').value;
      let parsed = null;
      try {
        parsed = parseFirebaseConfigInput(raw, roomId);
      } catch {
        parsed = null;
      }
      if (!parsed) {
        showToast('Configurazione non valida: incolla il blocco firebaseConfig (con apiKey e projectId).', 5000);
        return;
      }
      Sync.saveLocalConfig(parsed);
      const ok = await Sync.connect(state, {
        onRemoteState: handleRemoteState,
        onStatusChange: updateSyncUI,
      });
      if (ok) {
        showToast(`Connesso in tempo reale alla stanza "${parsed.roomId}"!`);
      }
    });

    $('btnDisconnectSync').addEventListener('click', () => {
      Sync.disconnect();
      Sync.clearLocalConfig();
      updateSyncUI({ status: 'local', message: 'Disconnesso — salvataggio solo locale' });
      showToast('Sincronizzazione cloud disconnessa.');
    });

    $('btnCopyResidentLink').addEventListener('click', () => {
      const rId = $('shareResidentSelect').value;
      if (!rId) return;
      const url = Sync.buildResidentShareLink(state, rId);
      const res = D.getResidentById(state, rId);
      navigator.clipboard
        .writeText(url)
        .then(() =>
          showToast(
            `Link desiderata di ${res ? res.cognome : ''} copiato! Invialo su WhatsApp.`,
            5000
          )
        )
        .catch(() => {
          window.prompt('Copia questo link e invialo su WhatsApp:', url);
        });
    });

    $('btnCopyFullLink').addEventListener('click', () => {
      const url = Sync.buildFullShareLink(state);
      navigator.clipboard
        .writeText(url)
        .then(() => showToast('Link completo copiato negli appunti!', 4500))
        .catch(() => {
          window.prompt('Copia questo link:', url);
        });
    });

    // Connessione automatica all'avvio se già configurato (in firebase-config.js o localStorage)
    if (Sync.isConfigured()) {
      Sync.connect(state, {
        onRemoteState: handleRemoteState,
        onStatusChange: updateSyncUI,
      });
    } else {
      updateSyncUI();
    }
  }

  function handleRemoteState(remoteData, meta) {
    state = {
      ...state,
      ...remoteData,
    };
    D.ensureScheduleDays(state);
    persist({ skipCloud: true });
    $('monthSelect').value = String(state.month);
    $('yearInput').value = String(state.year);
    renderAll();
    if (!meta || !meta.initial) {
      showToast('Aggiornamento ricevuto in tempo reale da un altro dispositivo.', 2800);
    }
  }

  /* =========================================================================
     DIALOG LIGHT-DISMISS HELPER
     ========================================================================= */
  function attachBackdropClose(dialog) {
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
  }

  /* =========================================================================
     INIT & WIRE EVENTS
     ========================================================================= */
  function renderAll() {
    renderQuickFillControls();
    renderDesiderataCurrentView();
    renderScheduleView();
    updateBadgesAndButtons();
  }

  function init() {
    initMonthPicker();

    // Su mobile chiudi di default il pannello compilazione rapida per mostrare subito le schede giorno
    if (window.innerWidth <= 860) {
      $('quickFillDetails').open = false;
    }

    // Selettore modalità di visualizzazione desiderata (Mobile vs Computer)
    $('desiderataViewSelect').addEventListener('change', (e) => {
      setDesiderataViewMode(e.target.value);
    });
    $('mobileResidentSelect').addEventListener('change', (e) => {
      selectedMobileResidentId = e.target.value;
      $('qfResident').value = selectedMobileResidentId;
      renderDesiderataCards();
    });

    // Tabs
    $('tabDesiderata').addEventListener('click', () => setTab('desiderata'));
    $('tabSchedule').addEventListener('click', () => setTab('schedule'));

    // Primary buttons
    $('btnGenerate').addEventListener('click', handleGenerate);
    $('btnRegenerateMinimal').addEventListener('click', handleRegenerateMinimal);
    $('btnPrint').addEventListener('click', () => {
      setTab('schedule');
      window.print();
    });

    // Desiderata toolbar
    $('btnQuickFill').addEventListener('click', handleQuickFill);
    $('btnLoadDemo').addEventListener('click', handleLoadDemo);
    $('btnClearDesiderata').addEventListener('click', () => {
      if (!window.confirm('Svuotare tutti i desiderata inseriti?')) return;
      state.desiderata = {};
      persist();
      renderDesiderataCurrentView();
      updateBadgesAndButtons();
      showToast('Tutti i desiderata sono stati svuotati.');
    });

    // Schedule toolbar
    $('highlightResidentSelect').addEventListener('change', (e) => {
      highlightedResidentId = e.target.value;
      renderScheduleView();
    });

    $('btnClearHighlightChanges').addEventListener('click', () => {
      state.lastChangedSlots = [];
      persist();
      renderScheduleView();
      updateBadgesAndButtons();
    });

    $('btnCopyTable').addEventListener('click', copyTableForSheets);

    $('btnClearSchedule').addEventListener('click', () => {
      if (!window.confirm('Svuotare tutti i turni generati?')) return;
      state.schedule = D.createEmptySchedule(state.year, state.month);
      state.lastChangedSlots = [];
      persist();
      renderScheduleView();
      updateBadgesAndButtons();
      showToast('Turni svuotati.');
    });

    // Dialog: Residents
    const resDialog = $('residentsDialog');
    attachBackdropClose(resDialog);
    $('btnResidents').addEventListener('click', () => {
      renderResidentsEditor();
      resDialog.showModal();
    });

    $('btnAddResident').addEventListener('click', () => {
      const cognome = $('newResCognome').value.trim();
      const nome = $('newResNome').value.trim();
      const anno = $('newResAnno').value;
      if (!cognome || !nome) {
        showToast('Inserisci sia cognome che nome.');
        return;
      }
      const existing = new Set(state.residents.map((r) => r.id));
      const id = D.makeResidentId(cognome, nome, existing);
      state.residents.push({ id, cognome, nome, anno });
      $('newResCognome').value = '';
      $('newResNome').value = '';
      persist();
      renderResidentsEditor();
      renderAll();
      showToast(`${cognome} ${nome} (${anno}) aggiunto.`);
    });

    $('btnResetDefaultResidents').addEventListener('click', () => {
      if (!window.confirm('Ripristinare i 7 specializzandi predefiniti di Gennaio 2027?')) return;
      state.residents = D.DEFAULT_RESIDENTS.map((r) => ({ ...r }));
      persist();
      renderResidentsEditor();
      renderAll();
      showToast('Elenco specializzandi di Gennaio 2027 ripristinato.');
    });

    // Dialog: Export/Import
    const expDialog = $('exportDialog');
    attachBackdropClose(expDialog);
    $('btnExportImport').addEventListener('click', () => {
      $('importJsonFile').value = '';
      expDialog.showModal();
    });
    $('btnExportCSV').addEventListener('click', exportCSV);
    $('btnExportJSON').addEventListener('click', exportJSON);
    $('importJsonFile').addEventListener('change', (e) => {
      importJSONFile(e.target.files && e.target.files[0]);
    });

    applyIncomingShareHash();
    initCloudSync();
    renderAll();
    setDesiderataViewMode(desiderataViewMode);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
