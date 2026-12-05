/**
 * scheduler.js — Motore di generazione turni, rigenerazione a modifiche minime,
 * calcolo alternative dinamiche per ogni tendina e validazione completa.
 */
(function (global) {
  'use strict';

  const D = global.TurniData;
  const HARD_BLOCK_CODES = new Set(['AMBU', 'FERIE', 'X']);

  function cloneSchedule(schedule) {
    const out = {};
    for (const k of Object.keys(schedule)) {
      out[k] = { ...schedule[k] };
    }
    return out;
  }

  /**
   * Restituisce una mappa residentId -> Set di giorni in cui fa la notte.
   */
  function getNightDaysByResident(schedule, daysInMonth) {
    const map = new Map();
    for (let d = 1; d <= daysInMonth; d++) {
      const rId = schedule[d] && schedule[d].N;
      if (rId) {
        if (!map.has(rId)) map.set(rId, new Set());
        map.get(rId).add(d);
      }
    }
    return map;
  }

  /**
   * Controlla se residentId è bloccato per monto/smonto notte su (day, shift).
   * Notte del giorno D (20-8):
   *  - blocca M e P del giorno D (monto)
   *  - blocca M, P e N del giorno D+1 (smonto)
   */
  function getNightBlockReason(schedule, residentId, day, shift) {
    if (!residentId) return null;
    // Monto notte: ha notte lo stesso giorno D
    if ((shift === 'M' || shift === 'P') && schedule[day] && schedule[day].N === residentId) {
      return 'Monto notte';
    }
    // Smonto notte: ha fatto notte il giorno D-1
    if (day > 1 && schedule[day - 1] && schedule[day - 1].N === residentId) {
      return 'Smonto notte';
    }
    return null;
  }

  /**
   * Controlla se residentId lavora già nell'altra fascia diurna dello stesso giorno (12h).
   */
  function hasOtherDaytimeShift(schedule, residentId, day, shift, excludeSlotKey) {
    if (!residentId || (shift !== 'M' && shift !== 'P')) return false;
    const row = schedule[day];
    if (!row) return false;
    const otherKeys = shift === 'M' ? ['P_senior', 'P_junior'] : ['M_senior', 'M_junior'];
    for (const k of otherKeys) {
      if (k !== excludeSlotKey && row[k] === residentId) return true;
    }
    return false;
  }

  /**
   * Controlla se residentId è già assegnato in un altro slot della stessa fascia (M o P).
   */
  function hasSameShiftSlot(schedule, residentId, day, shift, excludeSlotKey) {
    if (!residentId || (shift !== 'M' && shift !== 'P')) return false;
    const row = schedule[day];
    if (!row) return false;
    const sameKeys = shift === 'M' ? ['M_senior', 'M_junior'] : ['P_senior', 'P_junior'];
    for (const k of sameKeys) {
      if (k !== excludeSlotKey && row[k] === residentId) return true;
    }
    return false;
  }

  /**
   * Controlla se residentId ha un qualsiasi turno (M, P o N) in un dato giorno.
   */
  function worksOnDay(schedule, residentId, day) {
    const row = schedule[day];
    if (!row) return false;
    return (
      row.M_senior === residentId ||
      row.M_junior === residentId ||
      row.P_senior === residentId ||
      row.P_junior === residentId ||
      row.N === residentId
    );
  }

  /**
   * Calcola la lunghezza della serie di giorni consecutivi lavorati includendo `day`.
   */
  function streakLengthIfAssigned(schedule, residentId, day, daysInMonth) {
    let left = 0;
    for (let d = day - 1; d >= 1; d--) {
      if (worksOnDay(schedule, residentId, d)) left++;
      else break;
    }
    let right = 0;
    for (let d = day + 1; d <= daysInMonth; d++) {
      if (worksOnDay(schedule, residentId, d)) right++;
      else break;
    }
    return { left, right, total: left + 1 + right };
  }

  /**
   * Conta i turni per ogni specializzando nello schedule corrente.
   */
  function computeStats(state, scheduleOverride) {
    const schedule = scheduleOverride || state.schedule;
    const days = D.getDaysInMonth(state.year, state.month);
    const stats = {};

    for (const r of state.residents) {
      stats[r.id] = {
        resident: r,
        mornings: 0,
        afternoons: 0,
        nights: 0,
        sundays: 0,
        sundayDays: new Set(),
        saturdays: 0,
        saturdayDays: new Set(),
        total: 0,
        daytimeTotal: 0,
        twelveHourDays: 0,
        spUsed: 0,
        adjacentPairs: 0,
        workDays: new Set(),
      };
    }

    for (let d = 1; d <= days; d++) {
      const row = schedule[d];
      if (!row) continue;
      const dayType = D.getDayType(state, d);
      const dayAssignments = new Map(); // rId -> Set of shifts

      const entries = [
        ['M_senior', 'M'],
        ['M_junior', 'M'],
        ['P_senior', 'P'],
        ['P_junior', 'P'],
        ['N', 'N'],
      ];

      for (const [slotKey, shift] of entries) {
        const rId = row[slotKey];
        if (!rId || !stats[rId]) continue;
        const st = stats[rId];
        st.total++;
        st.workDays.add(d);
        if (!dayAssignments.has(rId)) dayAssignments.set(rId, new Set());
        dayAssignments.get(rId).add(shift);

        if (shift === 'M') {
          st.mornings++;
          st.daytimeTotal++;
          if (dayType === 'sunday' || dayType === 'holiday_morning') st.sundayDays.add(d);
          if (dayType === 'saturday') st.saturdayDays.add(d);
        } else if (shift === 'P') {
          st.afternoons++;
          st.daytimeTotal++;
          if (dayType === 'sunday') st.sundayDays.add(d);
          if (dayType === 'saturday') st.saturdayDays.add(d);
        } else if (shift === 'N') {
          st.nights++;
        }

        const des = D.getDesiderataValue(state, rId, d, shift);
        if (des === 'SP') st.spUsed++;
      }

      for (const [rId, shifts] of dayAssignments.entries()) {
        if (shifts.has('M') && shifts.has('P') && dayType !== 'saturday' && dayType !== 'sunday') {
          stats[rId].twelveHourDays++;
        }
      }
    }

    for (const r of state.residents) {
      const st = stats[r.id];
      st.sundays = st.sundayDays.size;
      st.saturdays = st.saturdayDays.size;
      let adj = 0;
      for (const d of st.workDays) {
        if (st.workDays.has(d + 1)) adj++;
      }
      st.adjacentPairs = adj;
    }

    return stats;
  }

  /**
   * Valuta un candidato per un determinato slot (day, slotKey, role).
   * Ritorna: { resident, tier, reasons, isSP, is12h, isBlocked, isAdjacent }
   * Tiers:
   *   0 = Ideale (disponibile, ruolo corretto, no monto/smonto, no 12h)
   *   1 = 12h diurne (disponibile, ruolo corretto, no monto/smonto, già in turno oggi)
   *   2 = SP (marcato SP, ruolo corretto, no monto/smonto, no 12h)
   *   3 = SP + 12h
   *   4 = Bloccato / non valido (mostrato con motivazione nel dropdown manuale)
   */
  function evaluateCandidate(state, schedule, resident, day, slotKey, role) {
    const shift = slotKey === 'N' ? 'N' : slotKey.startsWith('M') ? 'M' : 'P';
    const reasons = [];
    let isBlocked = false;

    // 1. Ruolo interno (IV/III/II possono coprire senior; II/I possono coprire junior)
    if (!D.canFillRole(resident, role)) {
      isBlocked = true;
      reasons.push('Altra fascia');
    }

    // 2. Desiderata
    const des = D.getDesiderataValue(state, resident.id, day, shift);
    const isSP = des === 'SP';
    if (HARD_BLOCK_CODES.has(des)) {
      isBlocked = true;
      reasons.push(des);
    }

    // 3. Monto / smonto notte
    const nightBlock = getNightBlockReason(schedule, resident.id, day, shift);
    if (nightBlock) {
      isBlocked = true;
      reasons.push(nightBlock);
    }

    // Se stiamo valutando di mettere qualcuno in NOTTE il giorno `day`:
    if (shift === 'N') {
      // Controlla se ha già un turno diurno quel giorno (monto) o giorno successivo (smonto)
      const rowToday = schedule[day];
      const rowNext = schedule[day + 1];
      if (
        rowToday &&
        (rowToday.M_senior === resident.id ||
          rowToday.M_junior === resident.id ||
          rowToday.P_senior === resident.id ||
          rowToday.P_junior === resident.id)
      ) {
        reasons.push('Ha turno diurno oggi (verrà liberato)');
      }
      if (
        rowNext &&
        (rowNext.M_senior === resident.id ||
          rowNext.M_junior === resident.id ||
          rowNext.P_senior === resident.id ||
          rowNext.P_junior === resident.id ||
          rowNext.N === resident.id)
      ) {
        reasons.push('Ha turno domani (verrà liberato)');
      }
    }

    // 4. Già nello stesso turno (es. M_senior e M_junior)
    if (hasSameShiftSlot(schedule, resident.id, day, shift, slotKey)) {
      isBlocked = true;
      reasons.push('Già in questo turno');
    }

    // 5. 12h consecutive diurne (Lun-Ven = da evitare; Sabato e Domenica = desiderate 12h!)
    const dayType = D.getDayType(state, day);
    const is12h = hasOtherDaytimeShift(schedule, resident.id, day, shift, slotKey);
    const isSaturdayPair = is12h && (dayType === 'saturday' || dayType === 'sunday');
    const isUnwanted12h = is12h && !isSaturdayPair;
    if (isUnwanted12h) {
      reasons.push('12h oggi');
    } else if (is12h && dayType === 'saturday') {
      reasons.push('sabato 12h');
    } else if (is12h && dayType === 'sunday') {
      reasons.push('domenica 12h');
    }

    if (isSP) {
      reasons.push('SP');
    }

    // Adiacenza (giorni ravvicinati)
    const days = D.getDaysInMonth(state.year, state.month);
    const hasPrev = day > 1 && worksOnDay(schedule, resident.id, day - 1);
    const hasNext = day < days && worksOnDay(schedule, resident.id, day + 1);
    const isAdjacent = hasPrev || hasNext;

    let tier = 0;
    if (isBlocked) tier = 4;
    else if (!isSP && !isUnwanted12h) tier = 0;
    else if (!isSP && isUnwanted12h) tier = 1;
    else if (isSP && !isUnwanted12h) tier = 2;
    else tier = 3;

    return {
      resident,
      tier,
      reasons,
      isSP,
      is12h: isUnwanted12h,
      isSaturdayPair,
      isBlocked,
      isAdjacent,
    };
  }

  /**
   * Restituisce le alternative raggruppate e ordinate per il dropdown di un singolo slot.
   */
  function getAlternativesForSlot(state, day, slotKey, role) {
    const schedule = state.schedule;
    const stats = computeStats(state, schedule);
    const currentId = schedule[day] ? schedule[day][slotKey] : null;
    const sortedResidents = D.sortResidents(state.residents);

    const evaluated = sortedResidents.map((r) => {
      // Valuta come se lo slot corrente fosse vuoto per questo residente
      const tempSchedule = cloneSchedule(schedule);
      if (tempSchedule[day][slotKey] === r.id) {
        tempSchedule[day][slotKey] = null;
      }
      const ev = evaluateCandidate(state, tempSchedule, r, day, slotKey, role);
      const st = stats[r.id];
      const count = st ? st.total : 0;
      const nights = st ? st.nights : 0;
      return {
        ...ev,
        isCurrent: r.id === currentId,
        totalShifts: count,
        nights,
      };
    });

    // Ordina dentro ciascun tier:
    // Per le notti: prima chi ha 0 notti, poi meno turni totali
    // Per diurni: prima meno turni totali, poi adiacenza (ravvicinati)
    evaluated.sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (slotKey === 'N') {
        if (a.nights !== b.nights) return a.nights - b.nights;
        return a.totalShifts - b.totalShifts;
      }
      const scoreA =
        a.totalShifts * 1.4 - (a.isAdjacent ? 0.8 : 0) - (a.isSaturdayPair ? 5 : 0);
      const scoreB =
        b.totalShifts * 1.4 - (b.isAdjacent ? 0.8 : 0) - (b.isSaturdayPair ? 5 : 0);
      if (Math.abs(scoreA - scoreB) > 0.01) return scoreA - scoreB;
      return a.resident.cognome.localeCompare(b.resident.cognome, 'it');
    });

    return {
      recommended: evaluated.filter((e) => e.tier === 0),
      twelveHours: evaluated.filter((e) => e.tier === 1),
      sp: evaluated.filter((e) => e.tier === 2 || e.tier === 3),
      blocked: evaluated.filter((e) => e.tier === 4),
      all: evaluated,
    };
  }

  /**
   * Calcola quanti specializzandi di un certo ruolo sono disponibili (non bloccati)
   * per i turni diurni di un giorno `d` dato un set di notti già piazzate.
   */
  function countAvailableRoleForDay(state, schedule, day, role) {
    if (day < 1 || day > D.getDaysInMonth(state.year, state.month)) return 99;
    const dayType = D.getDayType(state, day);
    if (dayType === 'holiday') return 99;
    if ((dayType === 'sunday' || dayType === 'holiday_morning') && role === 'junior') return 99;

    let countM = 0;
    let countP = 0;
    for (const r of state.residents) {
      if (!D.canFillRole(r, role)) continue;
      if (!getNightBlockReason(schedule, r.id, day, 'M')) {
        const desM = D.getDesiderataValue(state, r.id, day, 'M');
        if (!HARD_BLOCK_CODES.has(desM) && desM !== 'SP') countM++;
      }
      if (dayType !== 'holiday_morning' && !getNightBlockReason(schedule, r.id, day, 'P')) {
        const desP = D.getDesiderataValue(state, r.id, day, 'P');
        if (!HARD_BLOCK_CODES.has(desP) && desP !== 'SP') countP++;
      }
    }
    return dayType === 'holiday_morning' ? countM : Math.min(countM, countP);
  }

  /**
   * Piazza le notti (1 per specializzando, su giorni eleggibili Dom-Ven non festivi).
   * Se `lockedNights` (Map residentId -> day) è passato, mantiene quelle notti fisse.
   */
  function assignNights(state, schedule, lockedNights, existingScheduleForMinDiff) {
    const days = D.getDaysInMonth(state.year, state.month);
    const eligibleDays = [];
    for (let d = 1; d <= days; d++) {
      if (D.isNightEligibleDay(state, d)) eligibleDays.push(d);
    }

    const usedNightDays = new Set();
    const assignedResidents = new Set();

    // Applica eventuali notti già bloccate/conservate
    if (lockedNights) {
      for (const [rId, d] of lockedNights.entries()) {
        schedule[d].N = rId;
        usedNightDays.add(d);
        assignedResidents.add(rId);
      }
    }

    // Specializzandi ancora senza notte
    const remaining = state.residents.filter((r) => !assignedResidents.has(r.id));

    // Ordina per MRV: chi ha meno serate disponibili (senza X/AMBU/FERIE/SP) sceglie prima
    remaining.sort((a, b) => {
      const availA = eligibleDays.filter((d) => {
        const des = D.getDesiderataValue(state, a.id, d, 'N');
        return !HARD_BLOCK_CODES.has(des) && des !== 'SP';
      }).length;
      const availB = eligibleDays.filter((d) => {
        const des = D.getDesiderataValue(state, b.id, d, 'N');
        return !HARD_BLOCK_CODES.has(des) && des !== 'SP';
      }).length;
      if (availA !== availB) return availA - availB;
      // I Grandi sono meno numerosi (3), piazzarli prima evita sovrapposizioni critiche
      return (D.isSenior(b) ? 1 : 0) - (D.isSenior(a) ? 1 : 0);
    });

    for (const r of remaining) {
      const role = D.getRole(r);
      let bestDay = null;
      let bestScore = Infinity;

      for (const d of eligibleDays) {
        if (usedNightDays.has(d)) continue;
        const desN = D.getDesiderataValue(state, r.id, d, 'N');
        if (HARD_BLOCK_CODES.has(desN)) continue;

        let score = 0;

        // 1. Evita SP se esiste almeno un giorno non-SP
        if (desN === 'SP') score += 10000;

        // 2. Evita di sovrapporre il monto/smonto di due persone che condividono una fascia
        for (const usedD of usedNightDays) {
          const otherId = schedule[usedD].N;
          const other = D.getResidentById(state, otherId);
          const sharesRole =
            other &&
            ((D.canFillRole(r, 'senior') && D.canFillRole(other, 'senior')) ||
              (D.canFillRole(r, 'junior') && D.canFillRole(other, 'junior')));
          if (sharesRole) {
            const dist = Math.abs(usedD - d);
            if (dist === 1) score += 2500; // monto/smonto sovrapposto!
            else if (dist === 2) score += 400; // molto vicino
          } else {
            const dist = Math.abs(usedD - d);
            if (dist === 1) score += 40;
          }
        }

        // 3. Simula l'impatto sulla copertura diurna di d e d+1 per le fasce che r può coprire
        schedule[d].N = r.id;
        const rolesForR = ['senior', 'junior'].filter((rl) => D.canFillRole(r, rl));
        let availD = 99;
        let availNext = 99;
        for (const rl of rolesForR) {
          availD = Math.min(availD, countAvailableRoleForDay(state, schedule, d, rl));
          availNext = Math.min(availNext, countAvailableRoleForDay(state, schedule, d + 1, rl));
        }
        schedule[d].N = null;

        if (availD === 0) score += 5000;
        else if (availD === 1) score += 1200;
        if (availNext === 0) score += 5000;
        else if (availNext === 1) score += 1200;

        // 4. Se stiamo facendo minimal-diff, penalizza i giorni in cui r aveva già turni diurni su d o d+1
        if (existingScheduleForMinDiff) {
          if (worksOnDay(existingScheduleForMinDiff, r.id, d)) score += 300;
          if (d < days && worksOnDay(existingScheduleForMinDiff, r.id, d + 1)) score += 300;
        }

        // 5. Leggera preferenza a distribuire le notti uniformemente nel mese
        const targetPos = ((assignedResidents.size + 0.5) / Math.max(1, state.residents.length)) * days;
        score += Math.abs(d - targetPos) * 0.8;

        // Piccolo tie-breaker deterministico
        score += (d * 0.01);

        if (score < bestScore) {
          bestScore = score;
          bestDay = d;
        }
      }

      if (bestDay !== null) {
        schedule[bestDay].N = r.id;
        usedNightDays.add(bestDay);
        assignedResidents.add(r.id);
      }
    }
  }

  /**
   * Calcola il punteggio (più basso = migliore) per assegnare `resident` allo slot `(day, slotKey, role)`.
   */
  function scoreDaytimeCandidate(state, schedule, stats, resident, day, slotKey, role, avgByRole) {
    const ev = evaluateCandidate(state, schedule, resident, day, slotKey, role);
    if (ev.isBlocked) return Infinity;

    const days = D.getDaysInMonth(state.year, state.month);
    const st = stats[resident.id];
    const avg = avgByRole[role] || 12;

    // Penalità enormi per i tier peggiori (rispetta rigorosamente gerarchia: Ideale < 12h < SP < SP+12h)
    let score = 0;
    if (ev.tier === 1) score += 50000; // 12h consecutive solo se necessario
    if (ev.tier === 2) score += 100000; // SP solo se nessun disponibile
    if (ev.tier === 3) score += 150000; // SP + 12h

    // 1. Equità del numero di turni (soft ma importante)
    const diffFromAvg = st.daytimeTotal - avg;
    score += diffFromAvg * 28;
    if (diffFromAvg > 0) {
      score += diffFromAvg * diffFromAvg * 14;
    }

    // 2. Logica Weekend (Sabato 12h, Domenica 12h, abbinamento Sab+Dom e riposo Ven o Lun)
    const dayType = D.getDayType(state, day);
    const shift = slotKey.startsWith('M') ? 'M' : 'P';

    if (dayType === 'holiday_morning') {
      score += st.sundays * 35;
    } else if (dayType === 'sunday') {
      const otherShift = shift === 'M' ? 'P' : 'M';
      const pairKey = shift === 'M' ? 'P_senior' : 'M_senior';
      const pairAssigned = schedule[day] ? schedule[day][pairKey] : null;

      if (pairAssigned === resident.id) {
        // Stesso specializzando su tutte le 12h della domenica
        score -= 4800;
      } else if (pairAssigned && pairAssigned !== resident.id) {
        score += 1500;
        score += st.sundays * 50;
      } else {
        // Preferisci chi è disponibile per entrambe le metà della domenica
        const otherDes = D.getDesiderataValue(state, resident.id, day, otherShift);
        const otherBlocked =
          HARD_BLOCK_CODES.has(otherDes) ||
          Boolean(getNightBlockReason(schedule, resident.id, day, otherShift));
        if (!otherBlocked && otherDes !== 'SP') score -= 1600;
        score += st.sundays * 50;
      }

      // Abbinamento weekend: premia fortemente chi copre anche il sabato precedente!
      if (day > 1 && D.getDayType(state, day - 1) === 'saturday') {
        const satRow = schedule[day - 1];
        if (satRow && (satRow.M_senior === resident.id || satRow.P_senior === resident.id)) {
          score -= 2600;
          // Se fa sia sabato che domenica, controlla se ha già occupato sia venerdì che lunedì
          const worksFri = day - 2 >= 1 && worksOnDay(schedule, resident.id, day - 2);
          const worksMon = day + 1 <= days && worksOnDay(schedule, resident.id, day + 1);
          if (worksFri && worksMon) score += 1800;
        }
      }
    } else if (dayType === 'saturday') {
      const otherShift = shift === 'M' ? 'P' : 'M';
      const alreadyOnOtherShift = hasOtherDaytimeShift(schedule, resident.id, day, shift, slotKey);
      const pairKey = (shift === 'M' ? 'P_' : 'M_') + role;
      const pairAssigned = schedule[day] ? schedule[day][pairKey] : null;

      if (alreadyOnOtherShift) {
        // Forte incentivo a completare le 12h di sabato con la stessa persona
        score -= 4500;
      } else if (pairAssigned && pairAssigned !== resident.id) {
        // Evita di spezzare il sabato tra due persone se possibile
        score += 1200;
        score += st.saturdays * 65;
      } else {
        // Nessuna delle due metà del sabato è ancora assegnata:
        // preferisci chi è disponibile per ENTRAMBE le fasce (M e P)
        const otherDes = D.getDesiderataValue(state, resident.id, day, otherShift);
        const otherBlocked =
          HARD_BLOCK_CODES.has(otherDes) ||
          Boolean(getNightBlockReason(schedule, resident.id, day, otherShift));
        if (!otherBlocked && otherDes !== 'SP') {
          score -= 1800;
        }
        score += st.saturdays * 65;
      }

      // Se è uno slot senior di sabato e domani è domenica, premia chi può/sta coprendo anche la domenica!
      if (role === 'senior' && day < days && D.getDayType(state, day + 1) === 'sunday') {
        const sunRow = schedule[day + 1];
        if (sunRow && (sunRow.M_senior === resident.id || sunRow.P_senior === resident.id)) {
          score -= 2600;
        } else {
          const sunM = D.getDesiderataValue(state, resident.id, day + 1, 'M');
          const sunP = D.getDesiderataValue(state, resident.id, day + 1, 'P');
          const sunOk =
            !HARD_BLOCK_CODES.has(sunM) &&
            sunM !== 'SP' &&
            !HARD_BLOCK_CODES.has(sunP) &&
            sunP !== 'SP' &&
            !getNightBlockReason(schedule, resident.id, day + 1, 'M') &&
            !getNightBlockReason(schedule, resident.id, day + 1, 'P');
          if (sunOk) score -= 900;
        }
      }
    } else if (dayType === 'weekday') {
      // Rispetta il riposo di venerdì o lunedì per chi fa l'intero weekend (Sab + Dom)
      // Caso A: oggi è venerdì (d+1 sabato, d+2 domenica)
      if (
        day + 2 <= days &&
        D.getDayType(state, day + 1) === 'saturday' &&
        D.getDayType(state, day + 2) === 'sunday'
      ) {
        const doesWeekend =
          worksOnDay(schedule, resident.id, day + 1) && worksOnDay(schedule, resident.id, day + 2);
        const worksMon = day + 3 <= days && worksOnDay(schedule, resident.id, day + 3);
        if (doesWeekend && worksMon) score += 4500;
        else if (doesWeekend) score += 220;
      }
      // Caso B: oggi è lunedì (d-2 sabato, d-1 domenica)
      if (
        day - 2 >= 1 &&
        D.getDayType(state, day - 2) === 'saturday' &&
        D.getDayType(state, day - 1) === 'sunday'
      ) {
        const doesWeekend =
          worksOnDay(schedule, resident.id, day - 2) && worksOnDay(schedule, resident.id, day - 1);
        const worksFri = day - 3 >= 1 && worksOnDay(schedule, resident.id, day - 3);
        if (doesWeekend && worksFri) score += 4500;
        else if (doesWeekend) score += 220;
      }
    }

    // 3. Equità tra mattine e pomeriggi
    if (shift === 'M') {
      score += (st.mornings - st.afternoons) * 4;
    } else {
      score += (st.afternoons - st.mornings) * 4;
    }

    // 4. Ravvicinamento dei turni della singola persona (clustering!)
    const streak = streakLengthIfAssigned(schedule, resident.id, day, days);
    const hasPrev = streak.left > 0;
    const hasNext = streak.right > 0;

    if (hasPrev || hasNext) {
      // Bonus forte per giorni consecutivi fino a 4-5 giorni
      if (streak.total <= 4) {
        score -= 36;
      } else if (streak.total === 5) {
        score -= 12;
      } else {
        // Evita strisce troppo lunghe (>5 giorni di fila)
        score += (streak.total - 5) * 45;
      }

      // Bonus leggero per mantenere la stessa fascia oraria nei giorni vicini (es. M->M o P->P)
      // ed evitare P giorno D-1 seguito da M giorno D (riposo ridotto)
      if (hasPrev && schedule[day - 1]) {
        const prevRow = schedule[day - 1];
        const prevHadP = prevRow.P_senior === resident.id || prevRow.P_junior === resident.id;
        const prevHadM = prevRow.M_senior === resident.id || prevRow.M_junior === resident.id;
        if (shift === 'M' && prevHadP) score += 14;
        if (shift === 'M' && prevHadM) score -= 8;
        if (shift === 'P' && prevHadP) score -= 8;
      }
      if (hasNext && schedule[day + 1]) {
        const nextRow = schedule[day + 1];
        const nextHasM = nextRow.M_senior === resident.id || nextRow.M_junior === resident.id;
        const nextHasP = nextRow.P_senior === resident.id || nextRow.P_junior === resident.id;
        if (shift === 'P' && nextHasM) score += 14;
        if (shift === 'M' && nextHasM) score -= 8;
        if (shift === 'P' && nextHasP) score -= 8;
      }
    } else {
      // Giorno isolato: penalità leggera (se non è vicino a un giorno già bloccato)
      score += 10;
    }

    return score;
  }

  /**
   * Calcola il punteggio globale dello schedule per la fase di ottimizzazione locale.
   */
  function evaluateGlobalSchedule(state, schedule) {
    const days = D.getDaysInMonth(state.year, state.month);
    const stats = computeStats(state, schedule);
    let penalty = 0;

    // 1. Slot scoperti, SP, 12h
    for (let d = 1; d <= days; d++) {
      const slots = D.getDaySlots(state, d);
      for (const s of slots) {
        if (!s.required) continue;
        const rId = schedule[d][s.key];
        if (!rId) {
          penalty += 1000000;
        } else {
          const des = D.getDesiderataValue(state, rId, d, s.shift);
          if (des === 'SP') penalty += 50000;
          if (HARD_BLOCK_CODES.has(des)) penalty += 500000;
        }
      }
      // Controlla che di sabato gli stessi 2 specializzandi coprano sia M che P (12h)
      const dt = D.getDayType(state, d);
      if (dt === 'saturday') {
        const row = schedule[d];
        const mSet = new Set([row.M_senior, row.M_junior].filter(Boolean));
        const pSet = new Set([row.P_senior, row.P_junior].filter(Boolean));
        if (mSet.size > 0 && pSet.size > 0) {
          for (const id of mSet) {
            if (!pSet.has(id)) penalty += 18000;
          }
        }
        // Abbinamento weekend Sab+Dom (stesso senior) + riposo Ven o Lun
        if (d < days && D.getDayType(state, d + 1) === 'sunday') {
          const sunRow = schedule[d + 1];
          const satSenior = row.M_senior;
          const sunSenior = sunRow && sunRow.M_senior;
          if (satSenior && sunSenior) {
            if (satSenior === sunSenior) {
              penalty -= 2400; // premia weekend completo
              const worksFri = d > 1 && worksOnDay(schedule, satSenior, d - 1);
              const worksMon = d + 2 <= days && worksOnDay(schedule, satSenior, d + 2);
              if (worksFri && worksMon) {
                // Se copre Sab+Dom deve avere almeno venerdì o lunedì di riposo (incluse notti)
                penalty += 6500;
              }
            } else {
              penalty += 1200;
            }
          }
        }
      } else if (dt === 'sunday') {
        // Controlla che di domenica lo stesso specializzando copra tutte le 12h (M + P)
        const row = schedule[d];
        if (row.M_senior && row.P_senior && row.M_senior !== row.P_senior) {
          penalty += 18000;
        }
      }
    }

    // 2. Penalità per 12h (Lun-Ven), equità globale tra tutti gli specializzandi e ravvicinamento
    const allStats = [];
    const seniorEligibleStats = [];
    for (const r of state.residents) {
      const st = stats[r.id];
      penalty += st.twelveHourDays * 20000;
      penalty -= st.adjacentPairs * 35; // premia giorni consecutivi
      allStats.push(st);
      if (D.canFillRole(r, 'senior')) seniorEligibleStats.push(st);

      // Penalizza strisce > 5 giorni
      let run = 0;
      for (let d = 1; d <= days; d++) {
        if (st.workDays.has(d)) {
          run++;
          if (run > 5) penalty += 60 * (run - 5);
        } else {
          run = 0;
        }
      }
    }

    if (allStats.length > 1) {
      const avgAll = allStats.reduce((a, b) => a + b.daytimeTotal, 0) / allStats.length;
      for (const st of allStats) {
        const diff = st.daytimeTotal - avgAll;
        penalty += diff * diff * 55;
      }
      const avgSat = allStats.reduce((a, b) => a + b.saturdays, 0) / allStats.length;
      for (const st of allStats) {
        const diff = st.saturdays - avgSat;
        penalty += diff * diff * 70;
      }
    }

    if (seniorEligibleStats.length > 1) {
      const avgSun =
        seniorEligibleStats.reduce((a, b) => a + b.sundays, 0) / seniorEligibleStats.length;
      for (const st of seniorEligibleStats) {
        const diff = st.sundays - avgSun;
        penalty += diff * diff * 40;
      }
    }

    return penalty;
  }

  /**
   * Riempie una lista di slot diurni aperti usando MRV (slot più vincolati prima).
   */
  function fillOpenDaytimeSlots(state, schedule, openSlots) {
    const seniors = state.residents.filter((r) => D.canFillRole(r, 'senior'));
    const juniors = state.residents.filter((r) => D.canFillRole(r, 'junior'));
    const days = D.getDaysInMonth(state.year, state.month);

    // Calcola media globale attesa per specializzando
    let totalDaytimeSlots = 0;
    for (let d = 1; d <= days; d++) {
      for (const s of D.getDaySlots(state, d)) {
        if (s.required) totalDaytimeSlots++;
      }
    }
    const overallAvg = state.residents.length ? totalDaytimeSlots / state.residents.length : 0;
    const avgByRole = {
      senior: overallAvg,
      junior: overallAvg,
    };

    const remaining = [...openSlots];

    while (remaining.length > 0) {
      const stats = computeStats(state, schedule);

      // Scegli lo slot più vincolato (minor numero di candidati Tier 0, poi Tier <= 1, poi cronologico)
      let bestIdx = 0;
      let bestConstraintKey = null;

      for (let i = 0; i < remaining.length; i++) {
        const slot = remaining[i];
        const pool = slot.role === 'senior' ? seniors : juniors;
        let t0 = 0;
        let t1 = 0;
        let tAny = 0;
        for (const r of pool) {
          const ev = evaluateCandidate(state, schedule, r, slot.day, slot.key, slot.role);
          if (ev.tier === 0) t0++;
          if (ev.tier <= 1) t1++;
          if (ev.tier <= 3) tAny++;
        }
        const key = [t0, t1, tAny, slot.day, slot.shift === 'M' ? 0 : 1];
        if (
          !bestConstraintKey ||
          key[0] < bestConstraintKey[0] ||
          (key[0] === bestConstraintKey[0] && key[1] < bestConstraintKey[1]) ||
          (key[0] === bestConstraintKey[0] && key[1] === bestConstraintKey[1] && key[2] < bestConstraintKey[2]) ||
          (key[0] === bestConstraintKey[0] &&
            key[1] === bestConstraintKey[1] &&
            key[2] === bestConstraintKey[2] &&
            (key[3] < bestConstraintKey[3] || (key[3] === bestConstraintKey[3] && key[4] < bestConstraintKey[4])))
        ) {
          bestConstraintKey = key;
          bestIdx = i;
        }
      }

      const slot = remaining.splice(bestIdx, 1)[0];
      const pool = slot.role === 'senior' ? seniors : juniors;

      let bestResident = null;
      let bestScore = Infinity;

      for (const r of pool) {
        const sc = scoreDaytimeCandidate(state, schedule, stats, r, slot.day, slot.key, slot.role, avgByRole);
        if (sc < bestScore) {
          bestScore = sc;
          bestResident = r;
        }
      }

      if (bestResident && bestScore < Infinity) {
        schedule[slot.day][slot.key] = bestResident.id;
      } else {
        schedule[slot.day][slot.key] = null;
      }
    }
  }

  /**
   * Ottimizzazione locale: prova riassegnazioni singole e scambi tra coppie dello stesso ruolo
   * per migliorare equità, eliminare eventuali 12h/SP residui e massimizzare il ravvicinamento.
   */
  function localSearchOptimize(state, schedule, mutableSlots) {
    if (mutableSlots.length === 0) return;

    const seniors = state.residents.filter((r) => D.canFillRole(r, 'senior'));
    const juniors = state.residents.filter((r) => D.canFillRole(r, 'junior'));
    let currentScore = evaluateGlobalSchedule(state, schedule);

    for (let pass = 0; pass < 3; pass++) {
      let improved = false;

      // 1. Singole riassegnazioni
      for (const slot of mutableSlots) {
        const oldId = schedule[slot.day][slot.key];
        const pool = slot.role === 'senior' ? seniors : juniors;
        let bestId = oldId;
        let bestSc = currentScore;

        for (const r of pool) {
          if (r.id === oldId) continue;
          schedule[slot.day][slot.key] = null;
          const ev = evaluateCandidate(state, schedule, r, slot.day, slot.key, slot.role);
          if (ev.isBlocked) {
            schedule[slot.day][slot.key] = oldId;
            continue;
          }
          schedule[slot.day][slot.key] = r.id;
          const sc = evaluateGlobalSchedule(state, schedule);
          if (sc < bestSc - 0.5) {
            bestSc = sc;
            bestId = r.id;
          }
          schedule[slot.day][slot.key] = oldId;
        }

        if (bestId !== oldId) {
          schedule[slot.day][slot.key] = bestId;
          currentScore = bestSc;
          improved = true;
        }
      }

      // 2. Scambi di coppie nello stesso ruolo (molto efficace per clustering ed equità)
      for (let i = 0; i < mutableSlots.length; i++) {
        const s1 = mutableSlots[i];
        const id1 = schedule[s1.day][s1.key];
        if (!id1) continue;

        for (let j = i + 1; j < mutableSlots.length; j++) {
          const s2 = mutableSlots[j];
          const id2 = schedule[s2.day][s2.key];
          if (!id2 || id2 === id1) continue;

          const r1 = D.getResidentById(state, id1);
          const r2 = D.getResidentById(state, id2);
          if (!r1 || !r2) continue;
          if (!D.canFillRole(r2, s1.role) || !D.canFillRole(r1, s2.role)) continue;

          // Prova swap id1 <-> id2
          schedule[s1.day][s1.key] = null;
          schedule[s2.day][s2.key] = null;

          const ev1 = evaluateCandidate(state, schedule, r2, s1.day, s1.key, s1.role);
          const ev2 = evaluateCandidate(state, schedule, r1, s2.day, s2.key, s2.role);

          if (!ev1.isBlocked && !ev2.isBlocked) {
            schedule[s1.day][s1.key] = id2;
            schedule[s2.day][s2.key] = id1;
            const sc = evaluateGlobalSchedule(state, schedule);
            if (sc < currentScore - 0.5) {
              currentScore = sc;
              improved = true;
              break;
            }
          }

          // Ripristina
          schedule[s1.day][s1.key] = id1;
          schedule[s2.day][s2.key] = id2;
        }
      }

      if (!improved) break;
    }
  }

  /**
   * Generazione completa da zero ("Crea turni").
   */
  function generateSchedule(state) {
    const days = D.getDaysInMonth(state.year, state.month);
    const schedule = D.createEmptySchedule(state.year, state.month);

    // 1. Piazza le notti (1 a testa, Dom-Ven non festivi)
    assignNights(state, schedule, null, null);

    // 2. Raccogli tutti gli slot diurni richiesti
    const openSlots = [];
    for (let d = 1; d <= days; d++) {
      for (const s of D.getDaySlots(state, d)) {
        if (s.required) {
          openSlots.push({ day: d, key: s.key, shift: s.shift, role: s.role });
        }
      }
    }

    // 3. Riempi con MRV + Equità + Ravvicinamento
    fillOpenDaytimeSlots(state, schedule, openSlots);

    // 4. Raffinamento locale
    localSearchOptimize(state, schedule, openSlots);

    const changedSlots = [];
    for (let d = 1; d <= days; d++) {
      for (const k of ['M_senior', 'M_junior', 'P_senior', 'P_junior', 'N']) {
        if (schedule[d][k]) changedSlots.push(`${d}:${k}`);
      }
    }

    return {
      schedule,
      changedSlots,
      changedCount: changedSlots.length,
      keptCount: 0,
    };
  }

  /**
   * Rigenerazione con modifiche minime ("Rigenera con modifiche minime").
   * Mantiene intatti tutti i turni ancora validi rispetto ai nuovi desiderata,
   * spostando/ricalcolando SOLO i turni divenuti incompatibili o scoperti.
   */
  function regenerateMinimal(state) {
    const days = D.getDaysInMonth(state.year, state.month);
    const oldSchedule = state.schedule || D.createEmptySchedule(state.year, state.month);
    const newSchedule = D.createEmptySchedule(state.year, state.month);

    const validResidentIds = new Set(state.residents.map((r) => r.id));

    // 1. Mantieni le notti esistenti ancora valide (1 per residente)
    const lockedNights = new Map(); // residentId -> day
    for (let d = 1; d <= days; d++) {
      if (!D.isNightEligibleDay(state, d)) continue;
      const rId = oldSchedule[d] && oldSchedule[d].N;
      if (!rId || !validResidentIds.has(rId)) continue;
      if (lockedNights.has(rId)) continue; // massimo 1 notte a testa

      const desN = D.getDesiderataValue(state, rId, d, 'N');
      if (HARD_BLOCK_CODES.has(desN)) continue;

      // Se è diventato SP, controlla se esiste un altro giorno eleggibile non-SP per questo residente
      if (desN === 'SP') {
        let hasBetter = false;
        for (let d2 = 1; d2 <= days; d2++) {
          if (D.isNightEligibleDay(state, d2) && D.getDesiderataValue(state, rId, d2, 'N') === '') {
            hasBetter = true;
            break;
          }
        }
        if (hasBetter) continue;
      }

      lockedNights.set(rId, d);
    }

    // Piazza le notti (tenendo fisse le lockedNights e minimizzando impatto sugli altri giorni)
    assignNights(state, newSchedule, lockedNights, oldSchedule);

    // 2. Verifica quali turni diurni esistenti possono essere mantenuti intatti
    const openSlots = [];
    let keptCount = 0;

    for (let d = 1; d <= days; d++) {
      const slots = D.getDaySlots(state, d);
      for (const s of slots) {
        if (!s.required) continue;
        const oldId = oldSchedule[d] && oldSchedule[d][s.key];
        const resident = oldId ? D.getResidentById(state, oldId) : null;

        let canKeep = false;
        if (resident) {
          const ev = evaluateCandidate(state, newSchedule, resident, d, s.key, s.role);
          if (!ev.isBlocked) {
            if (!ev.isSP) {
              canKeep = true;
            } else {
              // Se il vecchio assegnatario ora ha SP, verifica se esiste qualcuno libero (Tier 0)
              const pool = state.residents.filter((r) => D.canFillRole(r, s.role));
              const hasFree = pool.some(
                (r) => evaluateCandidate(state, newSchedule, r, d, s.key, s.role).tier === 0
              );
              canKeep = !hasFree;
            }
          }
        }

        if (canKeep) {
          newSchedule[d][s.key] = oldId;
          keptCount++;
        } else {
          newSchedule[d][s.key] = null;
          openSlots.push({ day: d, key: s.key, shift: s.shift, role: s.role });
        }
      }
    }

    // 3. Riempi SOLO gli slot aperti (senza toccare quelli conservati!)
    fillOpenDaytimeSlots(state, newSchedule, openSlots);

    // 4. Calcola diff esatto rispetto a oldSchedule
    const changedSlots = [];
    for (let d = 1; d <= days; d++) {
      for (const k of ['M_senior', 'M_junior', 'P_senior', 'P_junior', 'N']) {
        const before = (oldSchedule[d] && oldSchedule[d][k]) || null;
        const after = (newSchedule[d] && newSchedule[d][k]) || null;
        if (before !== after) {
          changedSlots.push(`${d}:${k}`);
        }
      }
    }

    return {
      schedule: newSchedule,
      changedSlots,
      changedCount: changedSlots.length,
      keptCount,
    };
  }

  /**
   * Valida l'intero schedule e restituisce un elenco di avvisi ed errori (per cella e globali).
   */
  function validateSchedule(state, scheduleOverride) {
    const schedule = scheduleOverride || state.schedule;
    const days = D.getDaysInMonth(state.year, state.month);
    const cellIssues = {}; // "day:slotKey" -> [{ level: 'error'|'warn'|'info', text }]
    const globalIssues = [];

    function addCellIssue(day, slotKey, level, text) {
      const k = `${day}:${slotKey}`;
      if (!cellIssues[k]) cellIssues[k] = [];
      cellIssues[k].push({ level, text });
    }

    let uncoveredCount = 0;
    let spCount = 0;
    let twelveHCount = 0;
    let hardViolationCount = 0;

    for (let d = 1; d <= days; d++) {
      const slots = D.getDaySlots(state, d);
      const dayType = D.getDayType(state, d);

      // Controlla notte su giorno non eleggibile (es. sabato o festivo inserito a mano)
      if (schedule[d] && schedule[d].N && !D.isNightEligibleDay(state, d)) {
        const r = D.getResidentById(state, schedule[d].N);
        const msg =
          dayType === 'saturday'
            ? 'Notte di sabato (dovrebbe essere Dom–Ven)'
            : 'Notte in giorno festivo';
        addCellIssue(d, 'N', 'warn', msg);
        globalIssues.push({
          level: 'warn',
          text: `${d} ${D.MONTHS_IT[state.month]}: ${r ? r.cognome : '?'} — ${msg}`,
        });
      }

      for (const s of slots) {
        const rId = schedule[d] ? schedule[d][s.key] : null;
        if (!rId) {
          if (s.required) {
            uncoveredCount++;
            addCellIssue(d, s.key, 'error', 'Turno scoperto');
          }
          continue;
        }

        const r = D.getResidentById(state, rId);
        if (!r) continue;

        // Valuta su copia senza lo slot stesso
        const temp = cloneSchedule(schedule);
        temp[d][s.key] = null;
        const ev = evaluateCandidate(state, temp, r, d, s.key, s.role);

        if (ev.isBlocked) {
          hardViolationCount++;
          const txt = ev.reasons.filter((x) => !x.includes('verrà liberato')).join(', ');
          addCellIssue(d, s.key, 'error', txt || 'Conflitto');
          globalIssues.push({
            level: 'error',
            text: `${d} ${D.MONTHS_IT[state.month]} (${s.shift}): ${r.cognome} — ${txt}`,
          });
        } else {
          if (ev.isSP) {
            spCount++;
            addCellIssue(d, s.key, 'sp', 'Coperto con SP');
          }
          if (ev.is12h) {
            twelveHCount++;
            addCellIssue(d, s.key, 'warn', '12h');
          }
        }
      }
    }

    // Controlla che tutti abbiano 1 notte al mese
    const stats = computeStats(state, schedule);
    for (const r of state.residents) {
      const n = stats[r.id].nights;
      if (n === 0) {
        globalIssues.push({
          level: 'warn',
          text: `${r.cognome} (${r.anno}) ha 0 notti assegnate nel mese (attesa: 1)`,
        });
      } else if (n > 1) {
        globalIssues.push({
          level: 'warn',
          text: `${r.cognome} (${r.anno}) ha ${n} notti assegnate nel mese (attesa: 1)`,
        });
      }
    }

    if (uncoveredCount > 0) {
      globalIssues.unshift({
        level: 'error',
        text: `${uncoveredCount} ${uncoveredCount === 1 ? 'turno scoperto' : 'turni scoperti'}`,
      });
    }

    return {
      cellIssues,
      globalIssues,
      stats,
      summary: {
        uncoveredCount,
        spCount,
        twelveHCount: Math.round(twelveHCount / 2), // ogni coppia M+P conta 1 giorno 12h
        hardViolationCount,
      },
    };
  }

  /**
   * Applica una modifica manuale a uno slot.
   * Se si assegna una NOTTE il giorno D, libera automaticamente eventuali turni
   * di monto (M/P giorno D) e smonto (M/P/N giorno D+1) dello stesso specializzando.
   * Ritorna la lista degli slot liberati automaticamente.
   */
  function applyManualAssignment(state, day, slotKey, newResidentId) {
    const days = D.getDaysInMonth(state.year, state.month);
    state.schedule[day][slotKey] = newResidentId || null;
    const cleared = [];

    if (slotKey === 'N' && newResidentId) {
      // Monto notte: giorno D, M e P
      for (const k of ['M_senior', 'M_junior', 'P_senior', 'P_junior']) {
        if (state.schedule[day][k] === newResidentId) {
          state.schedule[day][k] = null;
          cleared.push({ day, slotKey: k, reason: 'monto notte' });
        }
      }
      // Smonto notte: giorno D+1, M, P e N
      if (day < days && state.schedule[day + 1]) {
        for (const k of ['M_senior', 'M_junior', 'P_senior', 'P_junior', 'N']) {
          if (state.schedule[day + 1][k] === newResidentId) {
            state.schedule[day + 1][k] = null;
            cleared.push({ day: day + 1, slotKey: k, reason: 'smonto notte' });
          }
        }
      }
    }

    return cleared;
  }

  global.TurniScheduler = {
    generateSchedule,
    regenerateMinimal,
    getAlternativesForSlot,
    validateSchedule,
    computeStats,
    applyManualAssignment,
    evaluateCandidate,
  };
})(window);
