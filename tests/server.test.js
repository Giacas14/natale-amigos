'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../server');

async function startTestServer() {
  const { app, mockState } = createApp({ mockMode: true });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return { server, baseUrl, mockState };
}

test('Flusso completo API: registrazione multi-persona, rotazione, verifica fallita, Beni e Servizi e conferma', async () => {
  const { server, baseUrl, mockState } = await startTestServer();
  try {
    // 1. Validazione email obbligatoria per tutti
    const badRes = await fetch(`${baseUrl}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        participants: [
          { nome: 'Mario', cognome: 'Rossi', email: 'mario@test.it' },
          { nome: 'Giulia', cognome: 'Bianchi', email: '' },
        ],
      }),
    });
    assert.equal(badRes.status, 400);

    // 2. Registrazione valida per 2 persone (40 EUR)
    const reg1 = await (
      await fetch(`${baseUrl}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          participants: [
            { nome: 'Mario', cognome: 'Rossi', email: 'mario@test.it' },
            { nome: 'Giulia', cognome: 'Bianchi', email: 'giulia@test.it' },
          ],
        }),
      })
    ).json();

    assert.equal(reg1.ok, true);
    assert.equal(reg1.totalEur, 40);
    assert.equal(reg1.suggestedCausale, 'Mario Rossi, Giulia Bianchi');
    assert.equal(reg1.paypalUrl, 'https://www.paypal.com/paypalme/FactotumFriends/40EUR');

    // 3. Verifica prima del pagamento -> NOT_FOUND
    const ver1 = await (
      await fetch(`${baseUrl}/api/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId: reg1.groupId }),
      })
    ).json();
    assert.equal(ver1.status, 'NOT_FOUND');

    // 4. Arriva email Beni e Servizi con commissioni -> FEES_NOT_ALLOWED
    mockState.inbox.push({
      messageId: 'msg-fee-1',
      from: 'service@paypal.it',
      to: 'factotum@example.com',
      subject: 'Hai ricevuto €40,00 EUR',
      body: `
Hai ricevuto €40,00 EUR
Nota da Luigi
Mario Rossi, Giulia Bianchi
Dettagli della transazione
Importo ricevuto: €40,00 EUR
Tariffa: -€1,71 EUR
Importo netto: €38,29 EUR
`,
    });

    const verFee = await (
      await fetch(`${baseUrl}/api/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId: reg1.groupId }),
      })
    ).json();
    assert.equal(verFee.status, 'FEES_NOT_ALLOWED');

    // 5. Arriva email corretta Amici e Familiari 40 EUR -> CONFIRMED
    mockState.inbox.push({
      messageId: 'msg-ok-1',
      from: 'service@paypal.it',
      to: 'factotum@example.com',
      subject: 'Luigi ti ha inviato €40,00 EUR',
      body: `
Luigi ti ha inviato €40,00 EUR
Nota da Luigi
Mario Rossi, Giulia Bianchi
Dettagli della transazione
ID transazione: 4KK44444LL555555M
Importo ricevuto: €40,00 EUR
Tariffa: €0,00 EUR
`,
    });

    const verOk = await (
      await fetch(`${baseUrl}/api/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId: reg1.groupId }),
      })
    ).json();
    assert.equal(verOk.status, 'CONFIRMED');
    assert.equal(verOk.paypalAccount, 'FactotumFriends');

    // 6. Seconda registrazione ruota automaticamente su AmigosParty (0 vs 2 confermati)
    const reg2 = await (
      await fetch(`${baseUrl}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          participants: [{ nome: 'Luca', cognome: 'Verdi', email: 'luca@test.it' }],
        }),
      })
    ).json();
    assert.equal(reg2.ok, true);
    assert.equal(reg2.paypalAccount, 'AmigosParty');
    assert.equal(reg2.paypalUrl, 'https://www.paypal.com/paypalme/AmigosParty/20EUR');

    // 7. Re-iscrizione con email già confermata bloccata (409 - Mail già utilizzata)
    const dupRes = await fetch(`${baseUrl}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        participants: [{ nome: 'Mario', cognome: 'Rossi', email: 'mario@test.it' }],
      }),
    });
    assert.equal(dupRes.status, 409);
    const dupBody = await dupRes.json();
    assert.match(dupBody.message, /Mail già utilizzata/i);

    // 8. Re-iscrizione con email già presente come IN_ATTESA (Luca) bloccata (409 - Mail già utilizzata)
    const dupPendingRes = await fetch(`${baseUrl}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        participants: [{ nome: 'Luca', cognome: 'Verdi', email: 'luca@test.it' }],
      }),
    });
    assert.equal(dupPendingRes.status, 409);
    const dupPendingBody = await dupPendingRes.json();
    assert.match(dupPendingBody.message, /Mail già utilizzata/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
