'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildSuggestedCausale,
  buildPayPalUrl,
  pickBalancedAccount,
  extractCausaleOnly,
  verifyGroupAgainstEmails,
} = require('../lib/paypal-parser');

const DEFAULT_OPTS = {
  allowedForwarders: ['factotum.mail@gmail.com', 'amigos.mail@gmail.com'],
  accountEmails: {
    FactotumFriends: 'factotum.mail@gmail.com',
    AmigosParty: 'amigos.mail@gmail.com',
  },
};

test('buildSuggestedCausale e buildPayPalUrl con più persone', () => {
  const participants = [
    { nome: 'Mario', cognome: 'Rossi', email: 'mario@test.it' },
    { nome: 'Giulia', cognome: 'Bianchi', email: 'giulia@test.it' },
    { nome: 'Luca', cognome: 'Verdi', email: 'luca@test.it' },
  ];
  assert.equal(buildSuggestedCausale(participants), 'Mario Rossi, Giulia Bianchi, Luca Verdi');
  assert.equal(
    buildPayPalUrl('FactotumFriends', 3),
    'https://www.paypal.com/paypalme/FactotumFriends/60EUR'
  );
  assert.equal(
    buildPayPalUrl('AmigosParty', 2),
    'https://www.paypal.com/paypalme/AmigosParty/40EUR'
  );
});

test('pickBalancedAccount bilancia correttamente i due account PayPal', () => {
  assert.equal(pickBalancedAccount({ FactotumFriends: 10, AmigosParty: 4 }).id, 'AmigosParty');
  assert.equal(pickBalancedAccount({ FactotumFriends: 2, AmigosParty: 5 }).id, 'FactotumFriends');
  assert.equal(
    pickBalancedAccount({ FactotumFriends: 5, AmigosParty: 5 }, 'FactotumFriends').id,
    'AmigosParty'
  );
  assert.equal(
    pickBalancedAccount({ FactotumFriends: 5, AmigosParty: 5 }, 'AmigosParty').id,
    'FactotumFriends'
  );
});

test('1 persona - Amici e Familiari 20 EUR con causale valida (email diretta PayPal IT)', () => {
  const participants = [{ nome: 'Mario', cognome: 'Rossi', email: 'mario@test.it' }];
  const emails = [
    {
      messageId: 'msg-1',
      from: '"PayPal" <service@paypal.it>',
      to: 'factotum.mail@gmail.com',
      subject: 'Anna Verdi ti ha inviato €20,00 EUR',
      body: `
Anna Verdi ti ha inviato €20,00 EUR

Nota da Anna Verdi
Mario Rossi

Dettagli della transazione
ID transazione: 8AB12345CD678901E
Importo ricevuto: €20,00 EUR
Tariffa: €0,00 EUR
Totale netto: €20,00 EUR

Non rispondere a questa email. PayPal (Europe) S.à r.l. Protezione acquisti e tariffe.
`,
    },
  ];

  const res = verifyGroupAgainstEmails(participants, emails, DEFAULT_OPTS);
  assert.equal(res.status, 'CONFIRMED');
  assert.equal(res.match.accountId, 'FactotumFriends');
  assert.equal(res.match.transactionId, '8AB12345CD678901E');
  assert.equal(res.match.causale, 'Mario Rossi');
});

test('Check ESCLUSIVAMENTE sulla causale: nome solo nel mittente PayPal ma causale vuota -> NOT_FOUND', () => {
  const participants = [{ nome: 'Mario', cognome: 'Rossi', email: 'mario@test.it' }];
  const emails = [
    {
      messageId: 'msg-no-note',
      from: 'service@paypal.it',
      to: 'amigos.mail@gmail.com',
      subject: 'Mario Rossi ti ha inviato €20,00 EUR',
      body: `
Mario Rossi ti ha inviato €20,00 EUR

Dettagli della transazione
ID transazione: 9ZZ99999AA111111B
Importo ricevuto: €20,00 EUR
`,
    },
  ];

  const res = verifyGroupAgainstEmails(participants, emails, DEFAULT_OPTS);
  assert.equal(res.status, 'NOT_FOUND');
});

test('Check ESCLUSIVAMENTE sulla causale: "Nota da Mario Rossi" con altro testo NON matcha Mario Rossi', () => {
  const body = `
Mario Rossi ti ha inviato €20,00 EUR

Nota da Mario Rossi
Giulia Bianchi

Dettagli della transazione
Importo ricevuto: €20,00 EUR
`;
  assert.equal(extractCausaleOnly(body), 'Giulia Bianchi');

  const resMario = verifyGroupAgainstEmails(
    [{ nome: 'Mario', cognome: 'Rossi', email: 'm@test.it' }],
    [{ messageId: 'm1', from: 'service@paypal.it', subject: 'Mario Rossi ti ha inviato €20,00 EUR', body }],
    DEFAULT_OPTS
  );
  assert.equal(resMario.status, 'NOT_FOUND');

  const resGiulia = verifyGroupAgainstEmails(
    [{ nome: 'Giulia', cognome: 'Bianchi', email: 'g@test.it' }],
    [{ messageId: 'm1', from: 'service@paypal.it', subject: 'Mario Rossi ti ha inviato €20,00 EUR', body }],
    DEFAULT_OPTS
  );
  assert.equal(resGiulia.status, 'CONFIRMED');
});

test('Multi-persona (3 persone = 60 EUR): ordine libero, accenti, apostrofi e inoltro da account autorizzato', () => {
  const participants = [
    { nome: 'Niccolò', cognome: 'De Santis', email: 'n@test.it' },
    { nome: 'Giulia', cognome: "D'Angelo", email: 'g@test.it' },
    { nome: 'Luca', cognome: 'Rossi', email: 'l@test.it' },
  ];
  const emails = [
    {
      messageId: 'msg-group-3',
      from: 'amigos.mail@gmail.com',
      to: 'organizzatore@example.com',
      subject: 'Fwd: Hai ricevuto €60,00 EUR',
      body: `
---------- Forwarded message ---------
Da: PayPal <service@paypal.it>
Oggetto: Hai ricevuto €60,00 EUR

Chiara Neri ti ha inviato €60,00 EUR

Messaggio da Chiara Neri
rossi luca, niccolo de santis e giulia dangelo

Dettagli della transazione
ID transazione: 1AA22222BB333333C
Importo ricevuto: €60,00 EUR
`,
    },
  ];

  const res = verifyGroupAgainstEmails(participants, emails, DEFAULT_OPTS);
  assert.equal(res.status, 'CONFIRMED');
  assert.equal(res.match.accountId, 'AmigosParty');
  assert.equal(res.match.netAmount, 60);
});

test('Multi-persona: manca 1 nome nella causale -> NOT_FOUND', () => {
  const participants = [
    { nome: 'Mario', cognome: 'Rossi', email: 'm@test.it' },
    { nome: 'Giulia', cognome: 'Bianchi', email: 'g@test.it' },
  ];
  const emails = [
    {
      messageId: 'msg-missing-name',
      from: 'service@paypal.it',
      subject: 'Mario Rossi ti ha inviato €40,00 EUR',
      body: `
Mario Rossi ti ha inviato €40,00 EUR

Nota da Mario Rossi
Mario Rossi

Dettagli della transazione
Importo ricevuto: €40,00 EUR
`,
    },
  ];
  const res = verifyGroupAgainstEmails(participants, emails, DEFAULT_OPTS);
  assert.equal(res.status, 'NOT_FOUND');
});

test('Multi-persona: importo errato (20 EUR invece di 40 EUR) -> NOT_FOUND', () => {
  const participants = [
    { nome: 'Mario', cognome: 'Rossi', email: 'm@test.it' },
    { nome: 'Giulia', cognome: 'Bianchi', email: 'g@test.it' },
  ];
  const emails = [
    {
      messageId: 'msg-wrong-amount',
      from: 'service@paypal.it',
      subject: 'Mario Rossi ti ha inviato €20,00 EUR',
      body: `
Mario Rossi ti ha inviato €20,00 EUR

Nota da Mario Rossi
Mario Rossi, Giulia Bianchi

Dettagli della transazione
Importo ricevuto: €20,00 EUR
`,
    },
  ];
  const res = verifyGroupAgainstEmails(participants, emails, DEFAULT_OPTS);
  assert.equal(res.status, 'NOT_FOUND');
});

test('RIFIUTO ESPLICITO "Beni e Servizi" (tariffa PayPal detratta -> FEES_NOT_ALLOWED)', () => {
  const participants = [{ nome: 'Marco', cognome: 'Conti', email: 'marco@test.it' }];
  const emails = [
    {
      messageId: 'msg-goods-fee',
      from: 'service@paypal.it',
      to: 'factotum.mail@gmail.com',
      subject: 'Hai ricevuto un pagamento di €20,00 EUR',
      body: `
Hai ricevuto un pagamento di €20,00 EUR da Marco Conti

Nota da Marco Conti
Marco Conti

Dettagli della transazione
ID transazione: 7FF77777GG888888H
Importo ricevuto: €20,00 EUR
Tariffa: -€1,03 EUR
Importo netto: €18,97 EUR
`,
    },
  ];

  const res = verifyGroupAgainstEmails(participants, emails, DEFAULT_OPTS);
  assert.equal(res.status, 'FEES_NOT_ALLOWED');
  assert.equal(res.details.grossAmount, 20);
  assert.equal(res.details.feeAmount, 1.03);
  assert.equal(res.details.netAmount, 18.97);
});

test('Anti-riuso: Gmail MessageID o TransactionID già usati vengono ignorati', () => {
  const participants = [{ nome: 'Mario', cognome: 'Rossi', email: 'm@test.it' }];
  const emails = [
    {
      messageId: 'msg-used-1',
      from: 'service@paypal.it',
      subject: 'Hai ricevuto €20,00 EUR',
      body: `
Anna ti ha inviato €20,00 EUR
Nota: Mario Rossi
ID transazione: 5XX55555YY666666Z
Importo ricevuto: €20,00 EUR
`,
    },
  ];

  const resByMsg = verifyGroupAgainstEmails(participants, emails, {
    ...DEFAULT_OPTS,
    usedMessageIds: ['msg-used-1'],
  });
  assert.equal(resByMsg.status, 'NOT_FOUND');

  const resByTx = verifyGroupAgainstEmails(participants, emails, {
    ...DEFAULT_OPTS,
    usedTransactionIds: ['5XX55555YY666666Z'],
  });
  assert.equal(resByTx.status, 'NOT_FOUND');
});

test('Anti-spoofing: email falsa da mittente sconosciuto viene ignorata', () => {
  const participants = [{ nome: 'Furbo', cognome: 'Rossi', email: 'furbo@test.it' }];
  const emails = [
    {
      messageId: 'msg-spoof',
      from: 'furbo.attaccante@gmail.com',
      subject: 'Furbo Rossi ti ha inviato €20,00 EUR',
      body: `
Furbo Rossi ti ha inviato €20,00 EUR
Nota: Furbo Rossi
Importo ricevuto: €20,00 EUR
`,
    },
  ];

  const res = verifyGroupAgainstEmails(participants, emails, DEFAULT_OPTS);
  assert.equal(res.status, 'NOT_FOUND');
});

test('Email di pagamento INVIATO (non ricevuto) viene ignorata', () => {
  const participants = [{ nome: 'Mario', cognome: 'Rossi', email: 'm@test.it' }];
  const emails = [
    {
      messageId: 'msg-outgoing',
      from: 'service@paypal.it',
      subject: 'Hai inviato €20,00 EUR a Mario Rossi',
      body: `
Hai inviato un pagamento di €20,00 EUR a Mario Rossi
Nota: Mario Rossi
`,
    },
  ];

  const res = verifyGroupAgainstEmails(participants, emails, DEFAULT_OPTS);
  assert.equal(res.status, 'NOT_FOUND');
});

test('Email reale PayPal Italia da assistenza@paypal.it ("Hai ricevuto denaro") su 2 righe', () => {
  const participants = [{ nome: 'Mario', cognome: 'Rossi', email: 'mario@test.it' }];
  const emails = [
    {
      messageId: 'msg-real-it-1',
      from: '"assistenza@paypal.it" <assistenza@paypal.it>',
      to: 'Factotum Friends',
      subject: 'Hai ricevuto denaro',
      body: `
Ciao Factotum Friends

Mario Rossi ti ha inviato 20,00 € EUR

Dettagli transazione

Codice transazione
4AB12345CD678901E
Data transazione
17 dicembre 2026

Importo ricevuto
20,00 € EUR

Messaggio da Mario Rossi
Mario Rossi

Non vedi l'importo nel tuo saldo PayPal?
Non preoccuparti, a volte sono necessari alcuni minuti.

Vedi dettagli

Come è stata la tua esperienza con PayPal?
Lascia una recensione su Trustpilot >

Aiuto e contatti | Sicurezza | App
`,
    },
  ];

  const res = verifyGroupAgainstEmails(participants, emails, DEFAULT_OPTS);
  assert.equal(res.status, 'CONFIRMED');
  assert.equal(res.match.accountId, 'FactotumFriends');
  assert.equal(res.match.transactionId, '4AB12345CD678901E');
  assert.equal(res.match.netAmount, 20);
  assert.equal(res.match.causale, 'Mario Rossi');
});

test('Email reale PayPal Italia: tabella su singola riga con spazi/tab estrae solo la causale, mai il mittente', () => {
  const body = `
Ciao Amigos Party

Mario Rossi ti ha inviato 20,00 € EUR

Dettagli transazione
Codice transazione  9CD87654EF123456G
Importo ricevuto    20,00 € EUR
Messaggio da Mario Rossi    Giulia Bianchi
Non vedi l'importo nel tuo saldo PayPal?
Non preoccuparti, a volte sono necessari alcuni minuti.
Vedi dettagli
`;

  assert.equal(extractCausaleOnly(body), 'Giulia Bianchi');

  const email = {
    messageId: 'msg-real-it-row',
    from: '"assistenza@paypal.it" <assistenza@paypal.it>',
    to: 'Amigos Party',
    subject: 'Hai ricevuto denaro',
    body,
  };

  const resSenderOnly = verifyGroupAgainstEmails(
    [{ nome: 'Mario', cognome: 'Rossi', email: 'm@test.it' }],
    [email],
    DEFAULT_OPTS
  );
  assert.equal(resSenderOnly.status, 'NOT_FOUND');

  const resCausale = verifyGroupAgainstEmails(
    [{ nome: 'Giulia', cognome: 'Bianchi', email: 'g@test.it' }],
    [email],
    DEFAULT_OPTS
  );
  assert.equal(resCausale.status, 'CONFIRMED');
  assert.equal(resCausale.match.accountId, 'AmigosParty');
  assert.equal(resCausale.match.causale, 'Giulia Bianchi');
});

test('Email reale PayPal Italia INVIATA da assistenza@paypal.it ("Hai inviato un pagamento") viene scartata', () => {
  const participants = [{ nome: 'Mario', cognome: 'Rossi', email: 'mario@test.it' }];
  const emails = [
    {
      messageId: 'msg-real-it-out',
      from: '"assistenza@paypal.it" <assistenza@paypal.it>',
      subject: 'Hai inviato un pagamento',
      body: `
Ciao Mario Rossi
Hai inviato un pagamento di 20,00 € EUR a Factotum Friends
Messaggio a Factotum Friends
Mario Rossi
`,
    },
  ];

  const res = verifyGroupAgainstEmails(participants, emails, DEFAULT_OPTS);
  assert.equal(res.status, 'NOT_FOUND');
});
