/**
 * ============================================================================
 * GOOGLE APPS SCRIPT — Verifica Iscrizioni Natale Amigos (PayPal via Gmail)
 * ============================================================================
 * Incolla questo codice in:
 *   Google Sheet "Iscrizioni Festa - Natale Amigos" -> Estensioni -> Apps Script
 *
 * Poi compila le 2 email qui sotto (ACCOUNT_1_EMAIL e ACCOUNT_2_EMAIL) e clicca:
 *   Distribuisci -> Nuova distribuzione -> App web
 *   - Esegui come: Me (account Google organizzatore)
 *   - Chi può accedere: Chiunque
 * ============================================================================
 */

const CONFIG = {
  SHEET_NAME: 'Iscritti',
  TICKET_PRICE_EUR: 20,
  MAX_PARTICIPANTS_PER_GROUP: 10,
  EMAIL_LOOKBACK_DAYS: 2, // Cerca email PayPal degli ultimi 2 giorni

  // Opzionale: imposta una chiave segreta se usi un proxy server (Cloud Run).
  // Lascia stringa vuota '' se il sito (es. GitHub Pages) chiama direttamente Apps Script.
  SHARED_SECRET: '',

  // Inserisci qui gli indirizzi email dei DUE account PayPal che inoltrano le notifiche
  // al tuo account Gmail (serve per la whitelist anti-spoofing e per capire
  // su quale dei due conti è arrivato il pagamento).
  ACCOUNT_1_ID: 'FactotumFriends',
  ACCOUNT_1_BASE_URL: 'https://www.paypal.com/paypalme/FactotumFriends',
  ACCOUNT_1_EMAIL: '', // <-- ES: 'email.factotum@gmail.com'

  ACCOUNT_2_ID: 'AmigosParty',
  ACCOUNT_2_BASE_URL: 'https://www.paypal.com/paypalme/AmigosParty',
  ACCOUNT_2_EMAIL: '', // <-- ES: 'email.amigos@gmail.com'
};

const OFFICIAL_PAYPAL_SENDERS = [
  'assistenza@paypal.it',
  'service@paypal.it',
  'service@paypal.com',
  'service@intl.paypal.com',
  'assistenza@intl.paypal.com',
  'paypal@mail.paypal.it',
  'paypal@mail.paypal.com',
  'paypal@paypal.it',
  'paypal@paypal.com',
];

// Indici colonne (0-based) del foglio "Iscritti":
// A: ID Gruppo | B: Stato | C: Nome | D: Cognome | E: Email | F: Persone nel Gruppo
// G: Totale Gruppo (€) | H: Account PayPal | I: Causale Rilevata
// J: ID Transazione PayPal | K: Gmail Message ID | L: Data Creazione | M: Data Conferma
const COL = {
  GROUP_ID: 0,
  STATUS: 1,
  FIRST_NAME: 2,
  LAST_NAME: 3,
  EMAIL: 4,
  GROUP_SIZE: 5,
  GROUP_TOTAL: 6,
  PAYPAL_ACCOUNT: 7,
  CAUSALE: 8,
  TX_ID: 9,
  MSG_ID: 10,
  CREATED_AT: 11,
  CONFIRMED_AT: 12,
};

function doGet() {
  return jsonResponse({
    ok: true,
    service: 'natale-amigos-verifier',
    accountsConfigured: Boolean(CONFIG.ACCOUNT_1_EMAIL || CONFIG.ACCOUNT_2_EMAIL),
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: 'BUSY',
      message: 'Sistema momentaneamente occupato, riprova tra qualche secondo.',
    });
  }

  try {
    const rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const payload = JSON.parse(rawBody);

    if (CONFIG.SHARED_SECRET && payload.secret !== CONFIG.SHARED_SECRET) {
      return jsonResponse({ ok: false, error: 'UNAUTHORIZED' });
    }

    if (payload.action === 'register') {
      return jsonResponse(handleRegister(payload));
    }

    if (payload.action === 'verify') {
      return jsonResponse(handleVerify(payload));
    }

    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION' });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: 'INTERNAL_ERROR',
      message: String(err && err.message ? err.message : err),
    });
  } finally {
    lock.releaseLock();
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function getIscrittiSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    throw new Error('Foglio "' + CONFIG.SHEET_NAME + '" non trovato.');
  }
  return sheet;
}

function validateParticipants(list) {
  if (!Array.isArray(list) || list.length === 0) {
    return { valid: false, message: 'Inserisci almeno un partecipante.' };
  }
  if (list.length > CONFIG.MAX_PARTICIPANTS_PER_GROUP) {
    return {
      valid: false,
      message: 'Puoi iscrivere al massimo ' + CONFIG.MAX_PARTICIPANTS_PER_GROUP + ' persone alla volta.',
    };
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const seenEmails = {};
  const cleaned = [];

  for (var i = 0; i < list.length; i++) {
    var p = list[i] || {};
    var nome = String(p.nome || '').trim();
    var cognome = String(p.cognome || '').trim();
    var email = String(p.email || '').trim().toLowerCase();

    if (nome.length < 2 || cognome.length < 2) {
      return {
        valid: false,
        message: 'Inserisci nome e cognome validi per la persona #' + (i + 1) + '.',
      };
    }
    if (!emailRegex.test(email)) {
      return {
        valid: false,
        message: 'Inserisci un indirizzo email valido per ' + nome + ' ' + cognome + '.',
      };
    }
    if (seenEmails[email]) {
      return {
        valid: false,
        message: 'L\'email ' + email + ' è inserita più volte nella stessa iscrizione.',
      };
    }
    seenEmails[email] = true;
    cleaned.push({ nome: nome, cognome: cognome, email: email });
  }

  return { valid: true, participants: cleaned };
}

function generateUniqueGroupId(existingGroupIds) {
  for (var attempt = 0; attempt < 50; attempt++) {
    var num = Math.floor(1000 + Math.random() * 9000);
    var id = 'GRP-' + num;
    if (!existingGroupIds[id]) return id;
  }
  return 'GRP-' + String(Date.now()).slice(-6);
}

function pickBalancedAccount(rows) {
  var counts = {};
  counts[CONFIG.ACCOUNT_1_ID] = 0;
  counts[CONFIG.ACCOUNT_2_ID] = 0;

  for (var i = 1; i < rows.length; i++) {
    var status = String(rows[i][COL.STATUS] || '').trim().toUpperCase();
    var acc = String(rows[i][COL.PAYPAL_ACCOUNT] || '');
    if (status === 'CONFERMATO' && (acc === CONFIG.ACCOUNT_1_ID || acc === CONFIG.ACCOUNT_2_ID)) {
      counts[acc] += 1;
    }
  }

  var props = PropertiesService.getScriptProperties();
  var lastAssigned = props.getProperty('LAST_ASSIGNED_ACCOUNT') || '';
  var chosen;

  if (counts[CONFIG.ACCOUNT_1_ID] < counts[CONFIG.ACCOUNT_2_ID]) {
    chosen = { id: CONFIG.ACCOUNT_1_ID, baseUrl: CONFIG.ACCOUNT_1_BASE_URL };
  } else if (counts[CONFIG.ACCOUNT_2_ID] < counts[CONFIG.ACCOUNT_1_ID]) {
    chosen = { id: CONFIG.ACCOUNT_2_ID, baseUrl: CONFIG.ACCOUNT_2_BASE_URL };
  } else if (lastAssigned === CONFIG.ACCOUNT_1_ID) {
    chosen = { id: CONFIG.ACCOUNT_2_ID, baseUrl: CONFIG.ACCOUNT_2_BASE_URL };
  } else {
    chosen = { id: CONFIG.ACCOUNT_1_ID, baseUrl: CONFIG.ACCOUNT_1_BASE_URL };
  }

  props.setProperty('LAST_ASSIGNED_ACCOUNT', chosen.id);
  return chosen;
}

function buildSuggestedCausale(participants) {
  return participants
    .map(function (p) {
      return p.nome + ' ' + p.cognome;
    })
    .join(', ');
}

function formatDateRome(date) {
  return Utilities.formatDate(date, 'Europe/Rome', 'dd/MM/yyyy HH:mm:ss');
}

function handleRegister(payload) {
  var check = validateParticipants(payload.participants);
  if (!check.valid) {
    return { ok: false, error: 'VALIDATION_ERROR', message: check.message };
  }

  var participants = check.participants;
  var sheet = getIscrittiSheet();
  var rows = sheet.getDataRange().getValues();

  var existingGroupIds = {};
  var registeredEmails = {};

  for (var i = 1; i < rows.length; i++) {
    var gid = String(rows[i][COL.GROUP_ID] || '').trim();
    var em = String(rows[i][COL.EMAIL] || '').trim().toLowerCase();
    if (gid) existingGroupIds[gid] = true;
    if (em) registeredEmails[em] = true;
  }

  // Blocca se una delle email è già registrata nel foglio Iscritti
  var alreadyUsed = [];
  for (var j = 0; j < participants.length; j++) {
    if (registeredEmails[participants[j].email]) {
      alreadyUsed.push(participants[j].email);
    }
  }
  if (alreadyUsed.length > 0) {
    return {
      ok: false,
      error: 'EMAIL_ALREADY_USED',
      alreadyUsedEmails: alreadyUsed,
      message:
        alreadyUsed.length === 1
          ? 'Mail già utilizzata: ' + alreadyUsed[0] + '.'
          : 'Mail già utilizzate: ' + alreadyUsed.join(', ') + '.',
    };
  }

  // NON scrive nulla sul foglio: la scrittura avviene solo a pagamento confermato!
  var groupId = generateUniqueGroupId(existingGroupIds);
  var totalEur = participants.length * CONFIG.TICKET_PRICE_EUR;
  var chosenAccount = pickBalancedAccount(rows);
  var paypalUrl = chosenAccount.baseUrl.replace(/\/+$/, '') + '/' + totalEur + 'EUR';
  var causale = buildSuggestedCausale(participants);

  return {
    ok: true,
    groupId: groupId,
    participants: participants,
    participantCount: participants.length,
    totalEur: totalEur,
    suggestedCausale: causale,
    paypalAccount: chosenAccount.id,
    paypalUrl: paypalUrl,
  };
}

function handleVerify(payload) {
  var groupId = String(payload.groupId || '').trim();
  if (!groupId) {
    return { ok: false, error: 'MISSING_GROUP_ID', message: 'Codice iscrizione mancante.' };
  }

  var check = validateParticipants(payload.participants);
  if (!check.valid) {
    return { ok: false, error: 'VALIDATION_ERROR', message: check.message };
  }

  var participants = check.participants;
  var assignedAccount = String(payload.paypalAccount || '').trim();
  var sheet = getIscrittiSheet();
  var rows = sheet.getDataRange().getValues();

  var usedMessageIds = {};
  var usedTransactionIds = {};
  var existingByEmail = {};
  var sameGroupConfirmedCount = 0;

  for (var i = 1; i < rows.length; i++) {
    var rowGid = String(rows[i][COL.GROUP_ID] || '').trim();
    var rowStatus = String(rows[i][COL.STATUS] || '').trim().toUpperCase();
    var rowEmail = String(rows[i][COL.EMAIL] || '').trim().toLowerCase();
    var rowMsgId = String(rows[i][COL.MSG_ID] || '').trim();
    var rowTxId = String(rows[i][COL.TX_ID] || '').trim().toUpperCase();

    if (rowStatus === 'CONFERMATO') {
      if (rowMsgId) usedMessageIds[rowMsgId] = true;
      if (rowTxId) usedTransactionIds[rowTxId] = true;
    }
    if (rowEmail) {
      existingByEmail[rowEmail] = rowGid;
    }
    if (rowGid === groupId && rowStatus === 'CONFERMATO') {
      sameGroupConfirmedCount += 1;
    }
  }

  // Idempotenza: se questo gruppo è già stato confermato, ritorna subito CONFIRMED
  if (sameGroupConfirmedCount === participants.length) {
    return {
      ok: true,
      status: 'CONFIRMED',
      alreadyConfirmed: true,
      groupId: groupId,
      participants: participants,
      totalEur: participants.length * CONFIG.TICKET_PRICE_EUR,
    };
  }

  // Evita duplicati se una delle email è stata confermata nel frattempo con altro gruppo
  var alreadyUsed = [];
  for (var j = 0; j < participants.length; j++) {
    var existingGid = existingByEmail[participants[j].email];
    if (existingGid && existingGid !== groupId) {
      alreadyUsed.push(participants[j].email);
    }
  }
  if (alreadyUsed.length > 0) {
    return {
      ok: false,
      error: 'EMAIL_ALREADY_USED',
      message:
        alreadyUsed.length === 1
          ? 'Mail già utilizzata: ' + alreadyUsed[0] + '.'
          : 'Mail già utilizzate: ' + alreadyUsed.join(', ') + '.',
    };
  }

  var candidateEmails = fetchRecentPayPalEmails();
  var allowedForwarders = [CONFIG.ACCOUNT_1_EMAIL, CONFIG.ACCOUNT_2_EMAIL].filter(Boolean);
  var accountEmails = {};
  accountEmails[CONFIG.ACCOUNT_1_ID] = CONFIG.ACCOUNT_1_EMAIL;
  accountEmails[CONFIG.ACCOUNT_2_ID] = CONFIG.ACCOUNT_2_EMAIL;

  var result = verifyGroupAgainstEmails(participants, candidateEmails, {
    usedMessageIds: usedMessageIds,
    usedTransactionIds: usedTransactionIds,
    allowedForwarders: allowedForwarders,
    accountEmails: accountEmails,
  });

  if (result.status === 'CONFIRMED') {
    var match = result.match;
    var nowStr = formatDateRome(new Date());
    var finalAccount = match.accountId || assignedAccount || 'PayPal';
    var totalEur = participants.length * CONFIG.TICKET_PRICE_EUR;

    var confirmedRows = participants.map(function (p) {
      return [
        groupId,
        'Confermato',
        p.nome,
        p.cognome,
        p.email,
        participants.length,
        totalEur,
        finalAccount,
        match.causale,
        match.transactionId,
        match.messageId,
        nowStr,
        nowStr,
      ];
    });

    var startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, confirmedRows.length, 13).setValues(confirmedRows);
    SpreadsheetApp.flush();

    return {
      ok: true,
      status: 'CONFIRMED',
      groupId: groupId,
      participants: participants,
      totalEur: totalEur,
      paypalAccount: finalAccount,
      causale: match.causale,
    };
  }

  if (result.status === 'FEES_NOT_ALLOWED') {
    return {
      ok: true,
      status: 'FEES_NOT_ALLOWED',
      groupId: groupId,
      details: result.details,
    };
  }

  return {
    ok: true,
    status: 'NOT_FOUND',
    groupId: groupId,
  };
}

function fetchRecentPayPalEmails() {
  var queryParts = ['from:paypal.it', 'from:paypal.com'];
  if (CONFIG.ACCOUNT_1_EMAIL) queryParts.push('from:' + CONFIG.ACCOUNT_1_EMAIL);
  if (CONFIG.ACCOUNT_2_EMAIL) queryParts.push('from:' + CONFIG.ACCOUNT_2_EMAIL);

  var query =
    '(' + queryParts.join(' OR ') + ') newer_than:' + CONFIG.EMAIL_LOOKBACK_DAYS + 'd';
  var threads = GmailApp.search(query, 0, 50);
  var emails = [];

  for (var t = 0; t < threads.length; t++) {
    var messages = threads[t].getMessages();
    for (var m = 0; m < messages.length; m++) {
      var msg = messages[m];
      var plain = msg.getPlainBody();
      var htmlPlain = htmlToPlainText(msg.getBody());
      if (!plain || !plain.trim()) {
        plain = htmlPlain;
      } else if (
        !extractCausaleOnly(stripEmailFooter(plain)) &&
        extractCausaleOnly(stripEmailFooter(htmlPlain))
      ) {
        plain = htmlPlain;
      }
      emails.push({
        messageId: msg.getId(),
        from: msg.getFrom(),
        to: msg.getTo(),
        deliveredTo: safeGetHeader(msg, 'Delivered-To') + ' ' + safeGetHeader(msg, 'X-Forwarded-For'),
        subject: msg.getSubject(),
        body: plain,
        date: msg.getDate(),
      });
    }
  }

  // Ordina dalla più recente alla più vecchia
  emails.sort(function (a, b) {
    return b.date.getTime() - a.date.getTime();
  });

  return emails;
}

function safeGetHeader(msg, name) {
  try {
    return msg.getHeader(name) || '';
  } catch (e) {
    return '';
  }
}

function htmlToPlainText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|td|th|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&euro;/gi, '€')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&agrave;/gi, 'à')
    .replace(/&egrave;/gi, 'è')
    .replace(/&eacute;/gi, 'é')
    .replace(/&igrave;/gi, 'ì')
    .replace(/&ograve;/gi, 'ò')
    .replace(/&ugrave;/gi, 'ù')
    .replace(/&#(\d+);/g, function (_, dec) {
      return String.fromCharCode(parseInt(dec, 10));
    })
    .replace(/&#x([0-9a-f]+);/gi, function (_, hex) {
      return String.fromCharCode(parseInt(hex, 16));
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ======================== PARSER PAYPAL (IDENTICO A lib/paypal-parser.js) ======================== */

function extractEmailAddress(headerValue) {
  if (!headerValue) return '';
  var str = String(headerValue).trim();
  var angleMatch = str.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  if (angleMatch) return angleMatch[1].toLowerCase();
  var plainMatch = str.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  return plainMatch ? plainMatch[1].toLowerCase() : '';
}

function normalizeText(input) {
  if (!input) return '';
  return String(input)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`\-_]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCompact(input) {
  return normalizeText(input).replace(/\s+/g, '');
}

function tokenizeName(str) {
  var norm = normalizeText(str);
  return norm ? norm.split(' ').filter(Boolean) : [];
}

function stripEmailFooter(body) {
  if (!body) return '';
  var text = String(body).replace(/\r\n/g, '\n');
  var footerMarkers = [
    /^\s*non rispondere a questa email/im,
    /^\s*please do not reply to this email/im,
    /^\s*paypal \(europe\)/im,
    /^\s*copyright\s*©/im,
    /^\s*aiuto e contatti(?:\s*\||$)/im,
    /^\s*help\s*(?:&|and)\s*contact(?:\s*\||$)/im,
    /^\s*questo messaggio [eè] stato inviato/im,
  ];
  var cutIndex = text.length;
  for (var i = 0; i < footerMarkers.length; i++) {
    var match = text.match(footerMarkers[i]);
    if (match && match.index < cutIndex) {
      cutIndex = match.index;
    }
  }
  return text.slice(0, cutIndex).trim();
}

function isTrustedPayPalEmail(email, allowedForwarders) {
  var fromAddr = extractEmailAddress(email.from);
  var cleanForwarders = (allowedForwarders || [])
    .map(function (e) {
      return extractEmailAddress(e);
    })
    .filter(Boolean);

  if (OFFICIAL_PAYPAL_SENDERS.indexOf(fromAddr) !== -1) {
    return true;
  }

  if (cleanForwarders.indexOf(fromAddr) !== -1) {
    var fullText = ((email.subject || '') + '\n' + (email.body || '')).toLowerCase();
    if (
      fullText.indexOf('assistenza@paypal.it') !== -1 ||
      fullText.indexOf('service@paypal.it') !== -1 ||
      fullText.indexOf('service@paypal.com') !== -1 ||
      fullText.indexOf('paypal') !== -1
    ) {
      return true;
    }
  }

  return false;
}

function isIncomingPaymentEmail(subject, bodyNoFooter) {
  var combined = (subject || '') + '\n' + (bodyNoFooter || '');
  var outgoingOrOtherPatterns = [
    /\bhai inviato\s+(?:un pagamento|denaro|€|\d)/i,
    /\byou sent\s+(?:a payment|money|€|\d)/i,
    /\brichiesta di denaro\b/i,
    /\bti ha richiesto\b/i,
    /\brequested money\b/i,
    /\bhai inviato una richiesta\b/i,
    /\b(?:hai ricevuto un rimborso|rimborso completato|rimborso inviato|ti ha rimborsato|hai emesso un rimborso)\b/i,
    /\b(?:refund received|refunded you|issued a refund|payment refunded)\b/i,
    /\bpagamento annullato\b/i,
    /\bpayment cancelled\b/i,
  ];
  for (var i = 0; i < outgoingOrOtherPatterns.length; i++) {
    if (outgoingOrOtherPatterns[i].test(combined)) return false;
  }

  var incomingPatterns = [
    /\bti ha inviato\b/i,
    /\bhai ricevuto denaro\b/i,
    /\bhai ricevuto un pagamento\b/i,
    /\bhai ricevuto\s+(?:€|eur|\d)/i,
    /\bpagamento ricevuto\b/i,
    /\bdenaro ricevuto\b/i,
    /\bsent you\b/i,
    /\byou(?:'ve| have)? received\b/i,
    /\byou(?:'ve)? got money\b/i,
    /\bpayment received\b/i,
    /\bamount received\b/i,
    /\bimporto ricevuto\b/i,
  ];
  for (var j = 0; j < incomingPatterns.length; j++) {
    if (incomingPatterns[j].test(combined)) return true;
  }
  return false;
}

function parseEuroAmountString(raw) {
  if (!raw) return null;
  var cleaned = String(raw).trim().replace(/\s+/g, '');
  if (/^\d{1,3}(\.\d{3})*(,\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})*(\.\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  }
  var value = parseFloat(cleaned);
  return isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function extractLabeledEurAmount(text, labelRegex) {
  var pattern = new RegExp(
    '(?:' +
      labelRegex.source +
      ')\\s*[:\\-]?\\s*(?:[\\n\\r]+\\s*)?([+-]?\\s*(?:(?:€|EUR)\\s*\\d+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?\\s*(?:€|EUR)))',
    'i'
  );
  var match = text.match(pattern);
  if (!match) return null;
  var token = match[1];
  var isNegative = token.trim().charAt(0) === '-';
  var numMatch = token.match(/\d+(?:[.,]\d{1,2})?/);
  if (!numMatch) return null;
  var val = parseEuroAmountString(numMatch[0]);
  if (val === null) return null;
  return isNegative ? -val : val;
}

function extractHeadlineEurAmount(subject, bodyNoFooter) {
  var combined = (subject || '') + '\n' + (bodyNoFooter || '');
  var patterns = [
    /(?:ti ha inviato|hai ricevuto|sent you|received)\s+(?:un pagamento di\s+|a payment of\s+)?(?:€|EUR)\s*(\d+(?:[.,]\d{1,2})?)(?:\s*EUR)?/i,
    /(?:ti ha inviato|hai ricevuto|sent you|received)\s+(?:un pagamento di\s+|a payment of\s+)?(\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR)/i,
  ];
  for (var i = 0; i < patterns.length; i++) {
    var m = combined.match(patterns[i]);
    if (m) return parseEuroAmountString(m[1]);
  }
  return null;
}

function extractTransactionId(text) {
  var m = text.match(
    /(?:ID\s+transazione|Codice\s+transazione|Transaction\s+ID|Numero\s+transazione)\s*[:#]?\s*(?:[\n\r]+\s*)?([A-Z0-9]{10,25})/i
  );
  return m ? m[1].toUpperCase() : '';
}

function extractCausaleOnly(bodyNoFooter) {
  if (!bodyNoFooter) return '';
  var text = String(bodyNoFooter).replace(/\r\n/g, '\n');

  var stopLineRegex =
    /^(?:dettagli della transazione|dettagli del pagamento|dettagli transazione|transaction details|payment details|id\s+transazione|codice\s+transazione|transaction\s+id|importo\s+ricevuto|importo\s+inviato|importo\s+netto|amount\s+received|totale|total|tariffa|commissione|fee|data\s+transazione|date|inviato\s+da|sent\s+by|mittente|visualizza|vedi\s+dettagli|view\s+details|accedi|vai\s+al\s+tuo\s+conto|gestisci|ricevi\s+denaro|denaro\s+ricevuto|indirizzo\s+di\s+spedizione|shipping\s+address|non\s+vedi|non\s+preoccuparti|don't\s+see|come\s+[eè]\s+stata|lascia\s+una\s+recensione|aiuto\s+e\s+contatti|-{3,}|_{3,})/i;

  var headerWithSenderRegex =
    /^[ \t]*(?:nota\s+(?:da|di)|messaggio\s+(?:da|di)|note\s+from|message\s+from)\b[^\n]*$/im;
  var directLabelRegex = /^[ \t]*(?:nota|messaggio|causale|note|message)\s*:\s*(.*)$/im;

  var startIdx = -1;
  var firstLineValue = '';

  var senderMatch = text.match(headerWithSenderRegex);
  var labelMatch = text.match(directLabelRegex);

  if (senderMatch && (!labelMatch || senderMatch.index <= labelMatch.index)) {
    startIdx = senderMatch.index + senderMatch[0].length;
    var colonIdx = senderMatch[0].indexOf(':');
    if (colonIdx !== -1) {
      firstLineValue = senderMatch[0].slice(colonIdx + 1).trim();
    } else {
      // Gestisce layout tabella PayPal su singola riga: "Messaggio da X\tCausale" o "Messaggio da X   Causale"
      var tabOrGapMatch = senderMatch[0].match(/(?:\t|[ ]{2,})(\S.*)$/);
      if (tabOrGapMatch) {
        firstLineValue = tabOrGapMatch[1].trim();
      }
    }
  } else if (labelMatch) {
    startIdx = labelMatch.index + labelMatch[0].length;
    firstLineValue = (labelMatch[1] || '').trim();
  }

  if (startIdx === -1) return '';

  var collected = [];
  if (firstLineValue) collected.push(firstLineValue);

  var remainingLines = text.slice(startIdx).split('\n');
  for (var i = 0; i < remainingLines.length; i++) {
    var line = remainingLines[i].trim();
    if (!line) {
      if (collected.length > 0) break;
      continue;
    }
    if (stopLineRegex.test(line)) break;
    collected.push(line.replace(/^[“"«]+|[”"»]+$/g, '').trim());
    if (collected.length >= 4) break;
  }

  return collected
    .join(' ')
    .replace(/^[“"«]+|[”"»]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectPayPalAccount(email, accountEmails) {
  var haystack = [
    email.to || '',
    email.from || '',
    email.deliveredTo || '',
    email.subject || '',
    email.body || '',
  ]
    .join('\n')
    .toLowerCase();

  var email1 = extractEmailAddress(accountEmails[CONFIG.ACCOUNT_1_ID]);
  var email2 = extractEmailAddress(accountEmails[CONFIG.ACCOUNT_2_ID]);

  if (email1 && haystack.indexOf(email1) !== -1) return CONFIG.ACCOUNT_1_ID;
  if (email2 && haystack.indexOf(email2) !== -1) return CONFIG.ACCOUNT_2_ID;
  if (haystack.indexOf('factotumfriends') !== -1 || haystack.indexOf('factotum friends') !== -1) {
    return CONFIG.ACCOUNT_1_ID;
  }
  if (haystack.indexOf('amigosparty') !== -1 || haystack.indexOf('amigos party') !== -1) {
    return CONFIG.ACCOUNT_2_ID;
  }
  return '';
}

function participantMatchesCausale(participant, causaleText) {
  var normCausale = normalizeText(causaleText);
  if (!normCausale) return false;
  var causaleTokens = normCausale.split(' ');
  var causaleCompact = normalizeCompact(causaleText);

  var firstTokens = tokenizeName(participant.nome);
  var lastTokens = tokenizeName(participant.cognome);
  if (firstTokens.length === 0 || lastTokens.length === 0) return false;

  function hasTokenOrCompact(tokens) {
    var allPresent = tokens.every(function (tok) {
      return causaleTokens.indexOf(tok) !== -1;
    });
    if (allPresent) return true;
    if (tokens.length > 1) {
      var joined = tokens.join('');
      if (causaleTokens.indexOf(joined) !== -1) return true;
      if (causaleCompact.indexOf(joined) !== -1 && joined.length >= 5) return true;
    }
    return false;
  }

  return hasTokenOrCompact(firstTokens) && hasTokenOrCompact(lastTokens);
}

function allParticipantsMatchCausale(participants, causaleText) {
  if (!Array.isArray(participants) || participants.length === 0) return false;
  if (!causaleText || !causaleText.trim()) return false;

  for (var i = 0; i < participants.length; i++) {
    if (!participantMatchesCausale(participants[i], causaleText)) {
      return false;
    }
  }

  var countsByFullName = {};
  for (var j = 0; j < participants.length; j++) {
    var key = normalizeText(participants[j].nome) + '|' + normalizeText(participants[j].cognome);
    countsByFullName[key] = (countsByFullName[key] || 0) + 1;
  }

  var normCausale = normalizeText(causaleText);
  for (var k in countsByFullName) {
    if (countsByFullName[k] > 1) {
      var parts = k.split('|');
      var regex = new RegExp(
        '(?:\\b' + parts[0] + '\\s+' + parts[1] + '\\b|\\b' + parts[1] + '\\s+' + parts[0] + '\\b)',
        'g'
      );
      var matches = normCausale.match(regex) || [];
      if (matches.length < countsByFullName[k]) return false;
    }
  }

  return true;
}

function parsePayPalEmail(email, options) {
  if (!isTrustedPayPalEmail(email, options.allowedForwarders || [])) {
    return { valid: false, reason: 'UNTRUSTED_SENDER' };
  }

  var bodyNoFooter = stripEmailFooter(email.body || '');

  if (!isIncomingPaymentEmail(email.subject || '', bodyNoFooter)) {
    return { valid: false, reason: 'NOT_INCOMING_PAYMENT' };
  }

  var headlineAmount = extractHeadlineEurAmount(email.subject || '', bodyNoFooter);
  var grossLabeled = extractLabeledEurAmount(
    bodyNoFooter,
    /(?:importo\s+ricevuto|importo\s+inviato|importo\s+totale|totale\s+pagamento|amount\s+received|gross\s+amount|importo)/
  );
  var netLabeled = extractLabeledEurAmount(
    bodyNoFooter,
    /(?:importo\s+netto|totale\s+netto|net\s+amount|importo\s+accreditato|totale\s+accreditato)/
  );
  var feeLabeled = extractLabeledEurAmount(
    bodyNoFooter,
    /(?:tariffa\s+paypal|tariffa|commissione|commissioni|paypal\s+fee|fee)/
  );

  var grossAmount = grossLabeled !== null ? Math.abs(grossLabeled) : headlineAmount;
  var feeAmount = feeLabeled !== null ? Math.abs(feeLabeled) : 0;

  var netAmount = netLabeled !== null ? Math.abs(netLabeled) : null;
  if (netAmount === null && grossAmount !== null) {
    netAmount = Math.round((grossAmount - feeAmount) * 100) / 100;
  }

  var goodsIndicators = [
    /\bprotezione\s+acquisti\b/i,
    /\bprotezione\s+venditori\b/i,
    /\bindi?rizzo\s+di\s+spedizione\b/i,
    /\bspedisci\s+a\b/i,
    /\bbeni\s+e\s+servizi\b/i,
    /\bgoods\s+and\s+services\b/i,
    /\bshipping\s+address\b/i,
    /\bseller\s+protection\b/i,
  ];
  var hasGoodsIndicator = goodsIndicators.some(function (pat) {
    return pat.test(bodyNoFooter);
  });
  var hasFee =
    feeAmount > 0.001 ||
    (grossAmount !== null && netAmount !== null && netAmount < grossAmount - 0.001);
  var isGoodsAndServices = hasFee || hasGoodsIndicator;

  var causale = extractCausaleOnly(bodyNoFooter);
  var transactionId = extractTransactionId(bodyNoFooter);
  var accountId = detectPayPalAccount(email, options.accountEmails || {});

  if (grossAmount === null && netAmount === null) {
    return { valid: false, reason: 'NO_EUR_AMOUNT' };
  }

  return {
    valid: true,
    messageId: String(email.messageId || ''),
    date: email.date || null,
    grossAmount: grossAmount,
    feeAmount: feeAmount,
    netAmount: netAmount,
    isGoodsAndServices: isGoodsAndServices,
    causale: causale,
    transactionId: transactionId,
    accountId: accountId,
  };
}

function verifyGroupAgainstEmails(participants, emails, options) {
  var expectedAmount = participants.length * CONFIG.TICKET_PRICE_EUR;
  var usedMessageIds = options.usedMessageIds || {};
  var usedTransactionIds = options.usedTransactionIds || {};
  var feesRejection = null;

  for (var i = 0; i < emails.length; i++) {
    var rawEmail = emails[i];
    var msgId = String(rawEmail.messageId || '');
    if (msgId && usedMessageIds[msgId]) continue;

    var parsed = parsePayPalEmail(rawEmail, options);
    if (!parsed.valid) continue;

    if (parsed.transactionId && usedTransactionIds[parsed.transactionId]) {
      continue;
    }

    if (!allParticipantsMatchCausale(participants, parsed.causale)) {
      continue;
    }

    var grossMatches =
      parsed.grossAmount !== null && Math.abs(parsed.grossAmount - expectedAmount) < 0.005;
    var netMatches =
      parsed.netAmount !== null && Math.abs(parsed.netAmount - expectedAmount) < 0.005;

    if (parsed.isGoodsAndServices) {
      if (
        grossMatches ||
        (parsed.netAmount !== null &&
          parsed.netAmount < expectedAmount &&
          parsed.netAmount >= expectedAmount * 0.85)
      ) {
        feesRejection = {
          grossAmount: parsed.grossAmount,
          netAmount: parsed.netAmount,
          feeAmount: parsed.feeAmount,
          causale: parsed.causale,
          accountId: parsed.accountId,
        };
      }
      continue;
    }

    if (netMatches) {
      return { status: 'CONFIRMED', match: parsed };
    }
  }

  if (feesRejection) {
    return { status: 'FEES_NOT_ALLOWED', details: feesRejection };
  }

  return { status: 'NOT_FOUND' };
}

/**
 * Funzione di diagnostica manuale: eseguila dall'editor Apps Script
 * (seleziona "debugUltimaEmailPayPal" -> Esegui) dopo aver inoltrato una vera mail PayPal
 * per verificare cosa estrae il parser (importo, tariffa, causale, account).
 */
function debugUltimaEmailPayPal() {
  var emails = fetchRecentPayPalEmails();
  Logger.log('Email PayPal trovate negli ultimi ' + CONFIG.EMAIL_LOOKBACK_DAYS + ' giorni: ' + emails.length);
  var allowedForwarders = [CONFIG.ACCOUNT_1_EMAIL, CONFIG.ACCOUNT_2_EMAIL].filter(Boolean);
  var accountEmails = {};
  accountEmails[CONFIG.ACCOUNT_1_ID] = CONFIG.ACCOUNT_1_EMAIL;
  accountEmails[CONFIG.ACCOUNT_2_ID] = CONFIG.ACCOUNT_2_EMAIL;

  for (var i = 0; i < Math.min(emails.length, 5); i++) {
    var parsed = parsePayPalEmail(emails[i], {
      allowedForwarders: allowedForwarders,
      accountEmails: accountEmails,
    });
    Logger.log('--- Email #' + (i + 1) + ' ---');
    Logger.log('From: ' + emails[i].from);
    Logger.log('Subject: ' + emails[i].subject);
    Logger.log('Parsed: ' + JSON.stringify(parsed));
  }
}
