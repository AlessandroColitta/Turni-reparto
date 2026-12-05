# Turni Corsia — Gestione Desiderata e Turni Specializzandi

Strumento web statico (zero dipendenze, pronto per **GitHub Pages** o uso locale) per raccogliere i desiderata (`AMBU`, `FERIE`, `X`, `SP`) e generare automaticamente i turni di reparto (Mattina 8-14, Pomeriggio 14-20, Notte 20-8) per gli specializzandi di corsia.

## Funzionalità principali
- **Griglia Desiderata stile Google Sheets**: menu a tendina per ogni cella (`—` disponibile, `AMBU`, `FERIE`, `X`, `SP`), compilazione rapida per intervalli di date e click sull'intestazione del giorno per attivare/disattivare i festivi.
- **Generazione automatica ("Crea turni")**:
  - 1 notte al mese per ciascuno specializzando, posizionata tra domenica sera e venerdì sera (escluso sabato e festivi).
  - Monto e smonto notte automatici (la notte del giorno D blocca M+P del giorno D e M+P+N del giorno D+1).
  - Copertura feriale e sabato: 1 Grande (III/IV anno) + 1 Piccolo (I/II anno) sia Mattina che Pomeriggio.
  - Domenica: 1 Grande al Mattino.
  - Festivi (es. 1 e 6 gennaio): nessuna copertura di corsia.
  - Uso di `SP` solo in assenza di altri disponibili; 12h consecutive diurne evitate salvo necessità.
  - Distribuzione equa e ravvicinamento dei turni della singola persona.
- **Modifica manuale con alternative intelligenti**: ogni nome nei turni è un menu a tendina che, una volta aperto, mostra in tempo reale le alternative raggruppate (Disponibili consigliati, Disponibili con 12h, SP, Bloccati con motivazione).
- **Rigenerazione con modifiche minime**: dopo aver modificato i desiderata, aggiorna solo i turni divenuti incompatibili lasciando intatti gli altri ed evidenziando cosa è cambiato.
- **Esportazione**: copia rapida per Google Sheets, download CSV per Excel, Stampa/PDF e backup/condivisione JSON.

## Pubblicazione su GitHub Pages
1. Crea un repository su GitHub (es. `turni-corsia`) e carica tutti i file di questa cartella (`index.html`, `styles.css`, `assets/`, `js/`).
2. Vai su **Settings → Pages**.
3. In **Build and deployment → Source**, seleziona **Deploy from a branch**, scegli il branch `main` e la cartella `/ (root)`, poi clicca **Save**.
4. Dopo qualche secondo la pagina sarà online su `https://<tuo-username>.github.io/turni-corsia/`.

## Sincronizzazione live tra dispositivi (Firebase · gratis)
Di default i dati vengono salvati localmente sul dispositivo (e puoi comunque condividere/unire i desiderata via WhatsApp con il tasto **Sync / Condividi → Copia link desiderata**).

Per avere la **sincronizzazione automatica in tempo reale** tra tutti i telefoni/PC dei colleghi (stile Google Sheets):
1. Vai su [console.firebase.google.com](https://console.firebase.google.com) e crea un progetto gratuito (es. `turni-corsia`).
2. In **Build → Authentication → Sign-in method**, attiva **Anonymous**.
3. In **Build → Firestore Database**, crea il database (Standard, regione `europe-west1`), poi nella scheda **Rules** incolla il contenuto di `firestore.rules` e clicca **Publish**.
4. In **Impostazioni progetto → Le tue app → Web (`</>`)**, copia `firebaseConfig` e incolla i valori in `js/firebase-config.js`, poi fai push su GitHub Pages. Da quel momento tutti i colleghi saranno sincronizzati in tempo reale senza dover configurare nulla sul proprio dispositivo.
