/**
 * sync.js — Sincronizzazione live multi-dispositivo (Firebase Cloud Firestore)
 * + condivisione/unione rapida via Link URL (WhatsApp) come riserva a zero configurazione.
 */
(function (global) {
  'use strict';

  const CLOUD_CFG_STORAGE_KEY = 'turni_corsia_firebase_cfg_v1';
  const CLIENT_ID =
    'c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  const FIREBASE_CDN_VERSION = '11.6.1';

  let db = null;
  let docRef = null;
  let unsubSnapshot = null;
  let fsModule = null;
  let status = 'local'; // 'local' | 'connecting' | 'connected' | 'error'
  let statusMessage = 'Solo locale (questo dispositivo)';
  let onRemoteStateCallback = null;
  let onStatusChangeCallback = null;
  let pushTimer = null;

  function setStatus(newStatus, msg) {
    status = newStatus;
    statusMessage = msg;
    if (onStatusChangeCallback) {
      onStatusChangeCallback({ status, message: msg });
    }
  }

  function getStatus() {
    return { status, message: statusMessage };
  }

  /**
   * Restituisce la configurazione Firebase attiva (priorità: file firebase-config.js,
   * poi eventuale config salvata in localStorage tramite il modale UI).
   */
  function getEffectiveConfig() {
    const fileCfg = global.TURNI_FIREBASE_CONFIG || {};
    let storedCfg = {};
    try {
      const raw = localStorage.getItem(CLOUD_CFG_STORAGE_KEY);
      if (raw) storedCfg = JSON.parse(raw);
    } catch {
      storedCfg = {};
    }

    // Parametro URL ?room=... ha priorità sul roomId
    const urlRoom = new URLSearchParams(window.location.search).get('room');

    const hasFileKeys = Boolean(fileCfg.apiKey && fileCfg.projectId);
    const base = hasFileKeys ? fileCfg : storedCfg;

    return {
      apiKey: (base.apiKey || '').trim(),
      authDomain: (base.authDomain || '').trim(),
      projectId: (base.projectId || '').trim(),
      storageBucket: (base.storageBucket || '').trim(),
      messagingSenderId: (base.messagingSenderId || '').trim(),
      appId: (base.appId || '').trim(),
      roomId: (urlRoom || base.roomId || fileCfg.roomId || 'corsia-gennaio-2027')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '-'),
      source: hasFileKeys ? 'file' : storedCfg.apiKey ? 'local' : 'none',
    };
  }

  function saveLocalConfig(cfg) {
    try {
      localStorage.setItem(CLOUD_CFG_STORAGE_KEY, JSON.stringify(cfg));
    } catch {
      // ignore
    }
  }

  function clearLocalConfig() {
    try {
      localStorage.removeItem(CLOUD_CFG_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  function isConfigured(cfg) {
    const c = cfg || getEffectiveConfig();
    return Boolean(c.apiKey && c.projectId && c.roomId);
  }

  /**
   * Connette a Cloud Firestore (usando Firebase JS SDK v11 via ESM CDN — zero build step).
   */
  async function connect(localState, callbacks) {
    if (callbacks) {
      onRemoteStateCallback = callbacks.onRemoteState || onRemoteStateCallback;
      onStatusChangeCallback = callbacks.onStatusChange || onStatusChangeCallback;
    }

    disconnect();

    const cfg = getEffectiveConfig();
    if (!isConfigured(cfg)) {
      setStatus('local', 'Solo locale (configura Firebase per sync live)');
      return false;
    }

    setStatus('connecting', `Connessione a ${cfg.projectId}...`);

    try {
      const [appMod, authMod, firestoreMod] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_CDN_VERSION}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_CDN_VERSION}/firebase-auth.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_CDN_VERSION}/firebase-firestore.js`),
      ]);

      fsModule = firestoreMod;

      const existingApps = appMod.getApps();
      const appName = `turni_${cfg.projectId}`;
      let app = existingApps.find((a) => a.name === appName);
      if (!app) {
        app = appMod.initializeApp(
          {
            apiKey: cfg.apiKey,
            authDomain: cfg.authDomain || `${cfg.projectId}.firebaseapp.com`,
            projectId: cfg.projectId,
            storageBucket: cfg.storageBucket || undefined,
            messagingSenderId: cfg.messagingSenderId || undefined,
            appId: cfg.appId || undefined,
          },
          appName
        );
      }

      const auth = authMod.getAuth(app);
      await authMod.signInAnonymously(auth);

      db = firestoreMod.getFirestore(app);
      docRef = firestoreMod.doc(db, 'turni_rooms', cfg.roomId);

      // Prima lettura: se il documento non esiste ancora, inizializzalo con lo stato locale
      const initialSnap = await firestoreMod.getDoc(docRef);
      if (!initialSnap.exists() && localState) {
        await pushFullStateNow(localState);
      } else if (initialSnap.exists() && onRemoteStateCallback) {
        const data = initialSnap.data();
        if (data && Array.isArray(data.residents)) {
          onRemoteStateCallback(data, { initial: true });
        }
      }

      // Ascolta aggiornamenti in tempo reale da tutti i dispositivi
      unsubSnapshot = firestoreMod.onSnapshot(
        docRef,
        (snap) => {
          if (!snap.exists()) return;
          const data = snap.data();
          if (!data || !Array.isArray(data.residents)) return;
          if (data.updatedBy === CLIENT_ID) return; // ignora l'eco delle proprie scritture
          if (onRemoteStateCallback) {
            onRemoteStateCallback(data, { initial: false });
          }
        },
        (err) => {
          console.error('Firestore snapshot error:', err);
          setStatus('error', `Errore sync: ${err.code || err.message}`);
        }
      );

      setStatus('connected', `Live · stanza "${cfg.roomId}"`);
      return true;
    } catch (err) {
      console.error('Firebase connect error:', err);
      setStatus('error', `Connessione fallita: ${err.code || err.message}`);
      return false;
    }
  }

  function disconnect() {
    if (unsubSnapshot) {
      try {
        unsubSnapshot();
      } catch {
        // ignore
      }
      unsubSnapshot = null;
    }
    db = null;
    docRef = null;
  }

  function sanitizeForFirestore(state) {
    return {
      version: Number(state.version || 1),
      year: Number(state.year),
      month: Number(state.month),
      holidays: Array.isArray(state.holidays) ? state.holidays.map(Number) : [],
      holidayModes: state.holidayModes || {},
      residents: Array.isArray(state.residents)
        ? state.residents.map((r) => ({
            id: String(r.id),
            cognome: String(r.cognome),
            nome: String(r.nome),
            anno: String(r.anno),
          }))
        : [],
      desiderata: state.desiderata || {},
      schedule: state.schedule || {},
      hasGenerated: Boolean(state.hasGenerated),
      lastChangedSlots: Array.isArray(state.lastChangedSlots)
        ? state.lastChangedSlots.slice(0, 200)
        : [],
      updatedAt: Date.now(),
      updatedBy: CLIENT_ID,
    };
  }

  async function pushFullStateNow(state) {
    if (!docRef || !fsModule) return;
    try {
      await fsModule.setDoc(docRef, sanitizeForFirestore(state));
    } catch (err) {
      console.error('Firestore setDoc error:', err);
      setStatus('error', `Errore salvataggio cloud: ${err.code || err.message}`);
    }
  }

  /**
   * Salvataggio debounced dello stato completo (usato dopo generazione turni, cambio mese, ecc.).
   */
  function schedulePushFullState(state) {
    if (!docRef || !fsModule) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushFullStateNow(state);
    }, 300);
  }

  /**
   * Aggiornamento granulare per singolo specializzando (usa merge così due colleghi
   * che compilano i propri desiderata nello stesso momento NON si sovrascrivono!).
   */
  async function pushResidentDesiderata(residentId, residentDesiderataMap) {
    if (!docRef || !fsModule || !residentId) return;
    try {
      await fsModule.setDoc(
        docRef,
        {
          desiderata: {
            [residentId]: residentDesiderataMap || {},
          },
          updatedAt: Date.now(),
          updatedBy: CLIENT_ID,
        },
        { merge: true }
      );
    } catch (err) {
      console.error('Firestore merge resident desiderata error:', err);
      setStatus('error', `Errore salvataggio cloud: ${err.code || err.message}`);
    }
  }

  /* =========================================================================
     CONDIVISIONE RAPIDA VIA LINK URL (ZERO CONFIGURAZIONE / WHATSAPP)
     ========================================================================= */
  function toBase64Url(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(str) {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  /**
   * Compatta i desiderata di un singolo specializzando (solo celle non vuote) in un URL condivisibile.
   */
  function buildResidentShareLink(state, residentId) {
    const rMap = (state.desiderata && state.desiderata[residentId]) || {};
    const compact = {};
    for (const [day, shifts] of Object.entries(rMap)) {
      if (!shifts) continue;
      const entry = {};
      if (shifts.M) entry.M = shifts.M;
      if (shifts.P) entry.P = shifts.P;
      if (shifts.N) entry.N = shifts.N;
      if (Object.keys(entry).length > 0) compact[day] = entry;
    }

    const payload = {
      t: 'res',
      y: state.year,
      m: state.month,
      id: residentId,
      d: compact,
    };
    const base = window.location.origin + window.location.pathname + window.location.search;
    return `${base}#share=${toBase64Url(payload)}`;
  }

  /**
   * Compatta l'intero stato (tutti i desiderata + turni + festivi) in un URL condivisibile.
   */
  function buildFullShareLink(state) {
    const compactDes = {};
    for (const [rId, rMap] of Object.entries(state.desiderata || {})) {
      const daysObj = {};
      for (const [day, shifts] of Object.entries(rMap || {})) {
        if (!shifts) continue;
        const e = {};
        if (shifts.M) e.M = shifts.M;
        if (shifts.P) e.P = shifts.P;
        if (shifts.N) e.N = shifts.N;
        if (Object.keys(e).length > 0) daysObj[day] = e;
      }
      if (Object.keys(daysObj).length > 0) compactDes[rId] = daysObj;
    }

    const payload = {
      t: 'all',
      y: state.year,
      m: state.month,
      h: state.holidays || [],
      r: state.residents || [],
      d: compactDes,
      s: state.schedule || {},
    };
    const base = window.location.origin + window.location.pathname + window.location.search;
    return `${base}#share=${toBase64Url(payload)}`;
  }

  /**
   * Legge e decodifica eventuale `#share=...` presente nell'URL.
   */
  function parseShareHash() {
    const hash = window.location.hash || '';
    if (!hash.startsWith('#share=')) return null;
    try {
      const encoded = hash.slice('#share='.length);
      return fromBase64Url(encoded);
    } catch {
      return null;
    }
  }

  function clearShareHash() {
    if (window.location.hash) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }

  global.TurniSync = {
    getEffectiveConfig,
    saveLocalConfig,
    clearLocalConfig,
    isConfigured,
    getStatus,
    connect,
    disconnect,
    pushFullStateNow,
    schedulePushFullState,
    pushResidentDesiderata,
    buildResidentShareLink,
    buildFullShareLink,
    parseShareHash,
    clearShareHash,
  };
})(window);
