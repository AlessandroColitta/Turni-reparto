/**
 * firebase-config.js — Configurazione Firebase per la sincronizzazione live multi-dispositivo.
 *
 * COME ATTIVARE LA SINCRONIZZAZIONE LIVE (GRATIS, 2 MINUTI):
 * 1. Vai su https://console.firebase.google.com e crea un progetto (es. "turni-corsia").
 * 2. Nel menu a sinistra:
 *    - Build -> Authentication -> Get started -> attiva "Anonymous" (Anonimo).
 *    - Build -> Firestore Database -> Create database (Standard, regione europe-west1).
 *    - In Firestore -> Rules, incolla il contenuto del file `firestore.rules` e clicca Publish.
 * 3. Vai su Impostazioni progetto (ingranaggio) -> Le tue app -> Web (</>) -> registra l'app
 *    e copia i valori qui sotto.
 * 4. Fai push su GitHub Pages: da quel momento tutti i colleghi che aprono il link
 *    vedranno i desiderata e i turni sincronizzati in tempo reale!
 */
window.TURNI_FIREBASE_CONFIG = {
  // Incolla qui la configurazione del tuo progetto Firebase:
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',

  // Nome della "stanza" condivisa del reparto (puoi cambiarlo ogni mese o lasciarlo fisso)
  roomId: 'corsia-gennaio-2027',
};
