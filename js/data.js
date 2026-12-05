/**
 * data.js — Modello dati, calendario italiano, preimpostazioni Gennaio 2027,
 * persistenza localStorage e import/export.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'turni_corsia_state_v1';

  const WEEKDAYS_IT = [
    'domenica',
    'lunedì',
    'martedì',
    'mercoledì',
    'giovedì',
    'venerdì',
    'sabato',
  ];

  const WEEKDAYS_SHORT_IT = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];

  const MONTHS_IT = [
    'Gennaio',
    'Febbraio',
    'Marzo',
    'Aprile',
    'Maggio',
    'Giugno',
    'Luglio',
    'Agosto',
    'Settembre',
    'Ottobre',
    'Novembre',
    'Dicembre',
  ];

  const DESIDERATA_OPTIONS = [
    { value: '', label: '—', title: 'Disponibile' },
    { value: 'AMBU', label: 'AMBU', title: 'Ambulatorio (non può fare corsia)' },
    { value: 'FERIE', label: 'FERIE', title: 'Ferie (non può fare corsia)' },
    { value: 'X', label: 'X', title: 'Indisponibile (non può fare corsia)' },
    { value: 'SP', label: 'SP', title: 'Solo emergenza (inserito se nessun altro è disponibile)' },
  ];

  const YEAR_ORDER = { IV: 4, III: 3, II: 2, I: 1 };

  const DEFAULT_RESIDENTS = [
    { id: 'colitta', cognome: 'Colitta', nome: 'Alessandro', anno: 'IV' },
    { id: 'bernardini', cognome: 'Bernardini', nome: 'Clara', anno: 'IV' },
    { id: 'ginanni', cognome: 'Ginanni', nome: 'Francesco', anno: 'III' },
    { id: 'ceccarelli', cognome: 'Ceccarelli', nome: 'Alice', anno: 'II' },
    { id: 'marra', cognome: 'Marra', nome: 'Angelica', anno: 'I' },
    { id: 'falchetti', cognome: 'Falchetti', nome: 'Federico', anno: 'I' },
    { id: 'capra', cognome: 'Capra', nome: 'Michela', anno: 'I' },
  ];

  // Festività nazionali italiane fisse (mese 0-based -> array di giorni)
  const ITALIAN_FIXED_HOLIDAYS = {
    0: [1, 6],       // Capodanno, Epifania
    3: [25],         // Liberazione
    4: [1],          // Festa dei Lavoratori
    5: [2],          // Festa della Repubblica
    7: [15],         // Ferragosto
    10: [1],         // Ognissanti
    11: [8, 25, 26], // Immacolata, Natale, S. Stefano
  };

  function isSenior(resident) {
    return resident && (resident.anno === 'IV' || resident.anno === 'III');
  }

  /**
   * Gli specializzandi del II anno possono coprire SIA slot senior SIA slot junior.
   */
  function canFillRole(resident, role) {
    if (!resident) return false;
    if (role === 'any') return true;
    if (role === 'senior') {
      return resident.anno === 'IV' || resident.anno === 'III' || resident.anno === 'II';
    }
    if (role === 'junior') {
      return resident.anno === 'II' || resident.anno === 'I';
    }
    return false;
  }

  function getRole(resident) {
    return isSenior(resident) ? 'senior' : 'junior';
  }

  function getDaysInMonth(year, month) {
    return new Date(year, month + 1, 0).getDate();
  }

  function getWeekday(year, month, day) {
    return new Date(year, month, day).getDay(); // 0=Dom .. 6=Sab
  }

  function getDefaultHolidays(year, month) {
    const base = ITALIAN_FIXED_HOLIDAYS[month] ? [...ITALIAN_FIXED_HOLIDAYS[month]] : [];
    return base;
  }

  function createEmptySchedule(year, month) {
    const days = getDaysInMonth(year, month);
    const schedule = {};
    for (let d = 1; d <= days; d++) {
      schedule[d] = {
        M_senior: null,
        M_junior: null,
        P_senior: null,
        P_junior: null,
        N: null,
      };
    }
    return schedule;
  }

  function createDefaultState() {
    const year = 2027;
    const month = 0; // Gennaio
    const holidays = getDefaultHolidays(year, month);
    const holidayModes = {};
    holidays.forEach((d) => {
      holidayModes[d] = 'off';
    });
    return {
      version: 1,
      year,
      month,
      holidays,
      // holidayModes[day] = 'off' (nessuno) | 'sunday' (come domenica) | 'workday' (come lavorativo)
      holidayModes,
      residents: DEFAULT_RESIDENTS.map((r) => ({ ...r })),
      // desiderata[residentId][day] = { M: '', P: '', N: '' }
      desiderata: {},
      // schedule[day] = { M_senior, M_junior, P_senior, P_junior, N }
      schedule: createEmptySchedule(year, month),
      // Set of "day:slotKey" recently changed by minimal-diff regen
      lastChangedSlots: [],
      hasGenerated: false,
    };
  }

  function getDesiderataValue(state, residentId, day, shift) {
    const rMap = state.desiderata && state.desiderata[residentId];
    if (!rMap || !rMap[day]) return '';
    return rMap[day][shift] || '';
  }

  function setDesiderataValue(state, residentId, day, shift, value) {
    if (!state.desiderata) state.desiderata = {};
    if (!state.desiderata[residentId]) state.desiderata[residentId] = {};
    if (!state.desiderata[residentId][day]) {
      state.desiderata[residentId][day] = { M: '', P: '', N: '' };
    }
    state.desiderata[residentId][day][shift] = value || '';
  }

  function isHoliday(state, day) {
    return (state.holidays || []).includes(day);
  }

  function getHolidayMode(state, day) {
    if (!isHoliday(state, day)) return null;
    const mode = state.holidayModes && state.holidayModes[day];
    if (mode === 'sunday' || mode === 'workday' || mode === 'off') return mode;
    return 'off';
  }

  function setHolidayMode(state, day, mode) {
    if (!state.holidays) state.holidays = [];
    if (!state.holidays.includes(day)) {
      state.holidays.push(day);
      state.holidays.sort((a, b) => a - b);
    }
    if (!state.holidayModes) state.holidayModes = {};
    state.holidayModes[day] = mode;
  }

  function getDayType(state, day) {
    if (isHoliday(state, day)) {
      const mode = getHolidayMode(state, day);
      if (mode === 'sunday') return 'holiday_morning';
      if (mode === 'workday') return 'weekday';
      return 'holiday';
    }
    const wd = getWeekday(state.year, state.month, day);
    if (wd === 0) return 'sunday';
    if (wd === 6) return 'saturday';
    return 'weekday';
  }

  /**
   * Restituisce gli slot richiesti per un dato giorno.
   * Ogni slot: { key, shift: 'M'|'P'|'N', role: 'senior'|'junior'|'any', required: boolean }
   */
  function getDaySlots(state, day) {
    const type = getDayType(state, day);
    if (type === 'holiday') {
      return [];
    }
    if (type === 'holiday_morning') {
      // Festivo impostato "come domenica" (es. 6 gennaio): solo turno mattutino
      return [
        { key: 'M_senior', shift: 'M', role: 'senior', required: true },
        { key: 'N', shift: 'N', role: 'any', required: false },
      ];
    }
    if (type === 'sunday') {
      // Domenica: 1 specializzando (>= II anno) su tutte le 12 ore (M + P)
      return [
        { key: 'M_senior', shift: 'M', role: 'senior', required: true },
        { key: 'P_senior', shift: 'P', role: 'senior', required: true },
        { key: 'N', shift: 'N', role: 'any', required: false },
      ];
    }
    if (type === 'saturday') {
      return [
        { key: 'M_senior', shift: 'M', role: 'senior', required: true },
        { key: 'M_junior', shift: 'M', role: 'junior', required: true },
        { key: 'P_senior', shift: 'P', role: 'senior', required: true },
        { key: 'P_junior', shift: 'P', role: 'junior', required: true },
      ];
    }
    // weekday (Lun-Ven non festivi o festivo impostato come lavorativo)
    return [
      { key: 'M_senior', shift: 'M', role: 'senior', required: true },
      { key: 'M_junior', shift: 'M', role: 'junior', required: true },
      { key: 'P_senior', shift: 'P', role: 'senior', required: true },
      { key: 'P_junior', shift: 'P', role: 'junior', required: true },
      { key: 'N', shift: 'N', role: 'any', required: false },
    ];
  }

  function isNightEligibleDay(state, day) {
    const type = getDayType(state, day);
    // Domenica sera -> Venerdì sera, esclusi sabato e festivi "off"
    return type === 'sunday' || type === 'weekday' || type === 'holiday_morning';
  }

  function sortResidents(residents) {
    return [...residents].sort((a, b) => {
      const yd = (YEAR_ORDER[b.anno] || 0) - (YEAR_ORDER[a.anno] || 0);
      if (yd !== 0) return yd;
      return a.cognome.localeCompare(b.cognome, 'it');
    });
  }

  function getResidentById(state, id) {
    return state.residents.find((r) => r.id === id) || null;
  }

  function formatResidentShort(resident) {
    if (!resident) return '';
    return resident.cognome;
  }

  function formatResidentFull(resident) {
    if (!resident) return '';
    return `${resident.cognome} ${resident.nome} (${resident.anno})`;
  }

  function ensureScheduleDays(state) {
    const days = getDaysInMonth(state.year, state.month);
    if (!state.schedule) state.schedule = {};
    for (let d = 1; d <= days; d++) {
      if (!state.schedule[d]) {
        state.schedule[d] = {
          M_senior: null,
          M_junior: null,
          P_senior: null,
          P_junior: null,
          N: null,
        };
      }
    }
    // Rimuovi eventuali giorni oltre daysInMonth
    for (const k of Object.keys(state.schedule)) {
      if (Number(k) > days) delete state.schedule[k];
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.residents)) return createDefaultState();
      ensureScheduleDays(parsed);
      return parsed;
    } catch {
      return createDefaultState();
    }
  }

  function saveState(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
  }

  function makeResidentId(cognome, nome, existingIds) {
    const base = `${cognome}_${nome}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'spec';
    let id = base;
    let i = 2;
    while (existingIds.has(id)) {
      id = `${base}_${i++}`;
    }
    return id;
  }

  global.TurniData = {
    STORAGE_KEY,
    WEEKDAYS_IT,
    WEEKDAYS_SHORT_IT,
    MONTHS_IT,
    DESIDERATA_OPTIONS,
    YEAR_ORDER,
    DEFAULT_RESIDENTS,
    isSenior,
    canFillRole,
    getRole,
    getDaysInMonth,
    getWeekday,
    getDefaultHolidays,
    createEmptySchedule,
    createDefaultState,
    getDesiderataValue,
    setDesiderataValue,
    isHoliday,
    getHolidayMode,
    setHolidayMode,
    getDayType,
    getDaySlots,
    isNightEligibleDay,
    sortResidents,
    getResidentById,
    formatResidentShort,
    formatResidentFull,
    ensureScheduleDays,
    loadState,
    saveState,
    makeResidentId,
  };
})(window);
