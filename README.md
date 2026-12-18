# Natale con gli Amigos — Sistema Iscrizioni & Verifica PayPal

Web app a costo **0 €** per gestire le iscrizioni multi-persona (1–10 partecipanti, **20 € - 2 drink** a persona, capienza massima 100 posti) con rotazione automatica tra due account PayPal, verifica automatica dei pagamenti tramite email Gmail e salvataggio su Google Sheet **solo a pagamento confermato**.

---

## Link e servizi principali

- **Sito live (Netlify):** https://nataleamigos.netlify.app/
- **Backend & Database:** Google Apps Script (`apps-script/Code.gs`) collegato al Google Sheet *Iscrizioni Festa - Natale Amigos* e alla casella Gmail dell'organizzatore.
- **Assistenza WhatsApp:** configurata in `public/config.js` e `public/app.js` (`+39 331 650 5619`).

---

## Struttura del repository e dei branch

Il repository usa due branch distinti:

- **`feat/phase1-registration-app`** *(branch principale di sviluppo)*: contiene l'intero progetto:
  - `public/` — frontend statico (`index.html`, `styles.css`, `app.js`, `config.js`, `assets/`)
  - `apps-script/Code.gs` — codice Google Apps Script (con `ACCOUNT_1_EMAIL` e `ACCOUNT_2_EMAIL` lasciati vuoti per sicurezza)
  - `lib/paypal-parser.js` — motore di parsing PayPal condiviso per i test Node
  - `server.js` — server Express locale opzionale per test con mock
  - `tests/` — test automatici (`parser.test.js`, `server.test.js`)
- **`gh-pages`** *(branch di deploy Netlify)*: contiene i soli file statici di `public/` alla root del repository. Ogni push su `gh-pages` aggiorna automaticamente https://nataleamigos.netlify.app/.

---

## Come funziona la verifica pagamenti

1. **Raccolta dati (Step 1):** l'utente inserisce Nome, Cognome ed Email di tutti i partecipanti. Il backend verifica che nessuna email sia già presente nel foglio `Iscritti` (senza scrivere ancora alcuna riga) e sceglie in modo bilanciato uno dei due account PayPal (`FactotumFriends` o `AmigosParty`).
2. **Pagamento PayPal (Step 2):** l'utente paga `20 € × N` su PayPal come **Amici e Familiari**, inserendo nella **causale** i nomi e cognomi dei partecipanti.
3. **Verifica automatica via Gmail:** al click su *Ho pagato — Verifica iscrizione*, Apps Script cerca le email PayPal degli ultimi 2 giorni (`EMAIL_LOOKBACK_DAYS: 2`) e applica questi controlli rigorosi:
   - **Mittente attendibile:** accetta email ufficiali PayPal (incluso `assistenza@paypal.it` e `service@paypal.it`) oppure email inoltrate dai due indirizzi configurati in `CONFIG`.
   - **Solo pagamenti ricevuti:** accetta notifiche come *Hai ricevuto denaro* / *ti ha inviato* e scarta invii (*Hai inviato un pagamento*), richieste o rimborsi.
   - **Niente "Beni e Servizi":** rifiuta esplicitamente qualsiasi pagamento con commissioni (`fee > 0`) o indicatori di protezione acquisti/spedizione.
   - **Controllo esclusivo sulla causale:** verifica che Nome e Cognome di ogni partecipante compaiano nella sezione *Messaggio/Nota* (mai dal nome del mittente PayPal).
   - **Importo netto esatto:** deve corrispondere esattamente a `20 € × numero partecipanti`.
   - **Anti-duplicati:** controlla `Gmail Message ID` e `ID Transazione PayPal` già registrati.
4. **Salvataggio su Google Sheet:** solo quando la verifica è `CONFIRMED`, le righe vengono scritte nel foglio `Iscritti` con stato **`Confermato`** (con iniziale maiuscola, come richiesto dalla convalida dati della colonna B).

---

## Come modificare e pubblicare aggiornamenti

### 1. Aggiornare il sito web (Frontend)
1. Modifica i file dentro `public/` sul branch `feat/phase1-registration-app`.
2. Se cambi `app.js` o `styles.css`, aggiorna il parametro di cache-busting (es. `?v=13`) in `public/index.html`.
3. Esegui i test:
   ```bash
   npm test
   ```
4. Copia i file di `public/` nella root del branch `gh-pages` e fai push:
   ```bash
   git push origin gh-pages
   ```
   Netlify pubblicherà automaticamente la nuova versione in pochi secondi.

### 2. Aggiornare la logica backend (Google Apps Script)
1. Apri il Google Sheet **Iscrizioni Festa - Natale Amigos** → **Estensioni → Apps Script**.
2. Quando aggiorni il codice da `apps-script/Code.gs`, **non sovrascrivere** le due email reali impostate in `CONFIG` (`ACCOUNT_1_EMAIL` e `ACCOUNT_2_EMAIL`), che su GitHub sono lasciate vuote per privacy.
3. Assicurati che lo stato scritto nella colonna B resti `'Confermato'` (altrimenti la convalida dati del foglio blocca il salvataggio).
4. Salva (`Ctrl+S`) e aggiorna la distribuzione esistente senza cambiare l'URL:
   - **Distribuisci → Gestisci distribuzioni → ✏️ (Modifica) → Versione: Nuova versione → Distribuisci**.
5. La Web App deve continuare a girare con **Esegui come: Me** (l'account Gmail che riceve le notifiche PayPal).

---

## Sviluppo e test in locale

Requisiti: Node.js >= 20.

```bash
npm install
npm test      # Esegue tutti i test unitari e di integrazione
npm start     # Avvia il server locale su http://localhost:3000
```
