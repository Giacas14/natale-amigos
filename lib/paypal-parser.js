'use strict';

/**
 * Motore di parsing e verifica email PayPal per iscrizioni multi-persona.
 * Requisiti rigorosi:
 * 1. Mittente ufficiale PayPal o inoltro da uno dei due indirizzi autorizzati.
 * 2. Solo pagamenti RICEVUTI (mai inviati, richieste o rimborsi).
 * 3. Solo "Amici e Familiari": rifiuta esplicitamente "Beni e Servizi" (commissioni > 0).
 * 4. Importo netto esatto pari a 20,00 EUR * N partecipanti.
 * 5. Verifica ESCLUSIVAMENTE sulla sezione Causale/Nota (mai sul nome del mittente PayPal).
 */

const TICKET_PRICE_EUR = 20;

const PAYPAL_ACCOUNTS = [
  {
    id: 'FactotumFriends',
    label: 'FactotumFriends',
    baseUrl: 'https://www.paypal.com/paypalme/FactotumFriends',
  },
  {
    id: 'AmigosParty',
    label: 'AmigosParty',
    baseUrl: 'https://www.paypal.com/paypalme/AmigosParty',
  },
];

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

function extractEmailAddress(headerValue) {
  if (!headerValue) return '';
  const str = String(headerValue).trim();
  const angleMatch = str.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  if (angleMatch) return angleMatch[1].toLowerCase();
  const plainMatch = str.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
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
  const norm = normalizeText(str);
  return norm ? norm.split(' ').filter(Boolean) : [];
}

function buildSuggestedCausale(participants) {
  return participants
    .map((p) => `${String(p.nome || '').trim()} ${String(p.cognome || '').trim()}`.trim())
    .filter(Boolean)
    .join(', ');
}

function buildPayPalUrl(accountId, participantCount) {
  const account = PAYPAL_ACCOUNTS.find((a) => a.id === accountId) || PAYPAL_ACCOUNTS[0];
  const total = participantCount * TICKET_PRICE_EUR;
  const cleanBase = account.baseUrl.replace(/\/+$/, '');
  return `${cleanBase}/${total}EUR`;
}

function pickBalancedAccount(countsByAccount = {}, lastAssignedId = null) {
  const count1 = Number(countsByAccount.FactotumFriends || 0);
  const count2 = Number(countsByAccount.AmigosParty || 0);
  if (count1 < count2) return PAYPAL_ACCOUNTS[0];
  if (count2 < count1) return PAYPAL_ACCOUNTS[1];
  // In caso di parità, alterna rispetto all'ultimo assegnato
  if (lastAssignedId === PAYPAL_ACCOUNTS[0].id) return PAYPAL_ACCOUNTS[1];
  return PAYPAL_ACCOUNTS[0];
}

function stripEmailFooter(body) {
  if (!body) return '';
  const text = String(body).replace(/\r\n/g, '\n');
  const footerMarkers = [
    /^\s*non rispondere a questa email/im,
    /^\s*please do not reply to this email/im,
    /^\s*paypal \(europe\)/im,
    /^\s*copyright\s*©/im,
    /^\s*aiuto e contatti(?:\s*\||$)/im,
    /^\s*help\s*(?:&|and)\s*contact(?:\s*\||$)/im,
    /^\s*questo messaggio [eè] stato inviato/im,
  ];
  let cutIndex = text.length;
  for (const marker of footerMarkers) {
    const match = text.match(marker);
    if (match && match.index < cutIndex) {
      cutIndex = match.index;
    }
  }
  return text.slice(0, cutIndex).trim();
}

function isTrustedPayPalEmail(email, allowedForwarders = []) {
  const fromAddr = extractEmailAddress(email.from);
  const cleanForwarders = (allowedForwarders || [])
    .map((e) => extractEmailAddress(e))
    .filter(Boolean);

  if (OFFICIAL_PAYPAL_SENDERS.includes(fromAddr)) {
    return true;
  }

  if (cleanForwarders.includes(fromAddr)) {
    const fullText = `${email.subject || ''}\n${email.body || ''}`.toLowerCase();
    // Verifica che il contenuto inoltrato provenga effettivamente da PayPal
    if (
      fullText.includes('assistenza@paypal.it') ||
      fullText.includes('service@paypal.it') ||
      fullText.includes('service@paypal.com') ||
      fullText.includes('paypal')
    ) {
      return true;
    }
  }

  return false;
}

function isIncomingPaymentEmail(subject, bodyNoFooter) {
  const combined = `${subject || ''}\n${bodyNoFooter || ''}`;

  // Rifiuta esplicitamente email di invio, richieste di denaro o rimborsi
  const outgoingOrOtherPatterns = [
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
  for (const pat of outgoingOrOtherPatterns) {
    if (pat.test(combined)) return false;
  }

  const incomingPatterns = [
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
  return incomingPatterns.some((pat) => pat.test(combined));
}

function parseEuroAmountString(raw) {
  if (!raw) return null;
  let cleaned = String(raw).trim().replace(/\s+/g, '');
  // Gestisce formato italiano "1.200,50" o "20,00" e formato inglese "1,200.50" o "20.00"
  if (/^\d{1,3}(\.\d{3})*(,\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})*(\.\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  }
  const value = Number.parseFloat(cleaned);
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function extractLabeledEurAmount(text, labelRegex) {
  // Cerca etichetta seguita entro breve distanza da un importo in EUR
  const pattern = new RegExp(
    `(?:${labelRegex.source})\\s*[:\\-]?\\s*(?:[\\n\\r]+\\s*)?([+-]?\\s*(?:(?:€|EUR)\\s*\\d+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?\\s*(?:€|EUR)))`,
    'i'
  );
  const match = text.match(pattern);
  if (!match) return null;
  const token = match[1];
  const isNegative = token.trim().startsWith('-');
  const numMatch = token.match(/\d+(?:[.,]\d{1,2})?/);
  if (!numMatch) return null;
  const val = parseEuroAmountString(numMatch[0]);
  if (val === null) return null;
  return isNegative ? -val : val;
}

function extractHeadlineEurAmount(subject, bodyNoFooter) {
  const combined = `${subject || ''}\n${bodyNoFooter || ''}`;
  const patterns = [
    /(?:ti ha inviato|hai ricevuto|sent you|received)\s+(?:un pagamento di\s+|a payment of\s+)?(?:€|EUR)\s*(\d+(?:[.,]\d{1,2})?)(?:\s*EUR)?/i,
    /(?:ti ha inviato|hai ricevuto|sent you|received)\s+(?:un pagamento di\s+|a payment of\s+)?(\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR)/i,
  ];
  for (const pat of patterns) {
    const m = combined.match(pat);
    if (m) return parseEuroAmountString(m[1]);
  }
  return null;
}

function extractTransactionId(text) {
  const patterns = [
    /(?:ID\s+transazione|Codice\s+transazione|Transaction\s+ID|Numero\s+transazione)\s*[:#]?\s*(?:[\n\r]+\s*)?([A-Z0-9]{10,25})/i,
  ];
  for (const pat of patterns) {
    const m = text.match(pat);
    if (m) return m[1].toUpperCase();
  }
  return '';
}

function extractCausaleOnly(bodyNoFooter) {
  if (!bodyNoFooter) return '';
  const text = String(bodyNoFooter).replace(/\r\n/g, '\n');

  // Stop markers tipici che chiudono il blocco Nota/Messaggio nelle mail PayPal
  const stopLineRegex =
    /^(?:dettagli della transazione|dettagli del pagamento|dettagli transazione|transaction details|payment details|id\s+transazione|codice\s+transazione|transaction\s+id|importo\s+ricevuto|importo\s+inviato|importo\s+netto|amount\s+received|totale|total|tariffa|commissione|fee|data\s+transazione|date|inviato\s+da|sent\s+by|mittente|visualizza|vedi\s+dettagli|view\s+details|accedi|vai\s+al\s+tuo\s+conto|gestisci|ricevi\s+denaro|denaro\s+ricevuto|indirizzo\s+di\s+spedizione|shipping\s+address|non\s+vedi|non\s+preoccuparti|don't\s+see|come\s+[eè]\s+stata|lascia\s+una\s+recensione|aiuto\s+e\s+contatti|-{3,}|_{3,})/i;

  // Caso 1: "Nota da Mario Rossi\n<testo causale>" oppure "Messaggio da ...\n<testo>"
  // IMPORTANTE: consumiamo l'intera riga "Nota da <Mittente>" così il nome del mittente
  // NON finisce MAI dentro la causale estratta!
  const headerWithSenderRegex =
    /^[ \t]*(?:nota\s+(?:da|di)|messaggio\s+(?:da|di)|note\s+from|message\s+from)\b[^\n]*$/im;

  // Caso 2: "Nota: <testo>" oppure "Causale: <testo>" (senza nome mittente sull'etichetta)
  const directLabelRegex =
    /^[ \t]*(?:nota|messaggio|causale|note|message)\s*:\s*(.*)$/im;

  let startIdx = -1;
  let firstLineValue = '';

  const senderMatch = text.match(headerWithSenderRegex);
  const labelMatch = text.match(directLabelRegex);

  if (senderMatch && (!labelMatch || senderMatch.index <= labelMatch.index)) {
    startIdx = senderMatch.index + senderMatch[0].length;
    // Se dopo "Nota da Mario Rossi:" c'è del testo sulla stessa riga DOPO i due punti
    const colonIdx = senderMatch[0].indexOf(':');
    if (colonIdx !== -1) {
      firstLineValue = senderMatch[0].slice(colonIdx + 1).trim();
    } else {
      // Gestisce layout tabella PayPal su singola riga: "Messaggio da X\tCausale" o "Messaggio da X   Causale"
      const tabOrGapMatch = senderMatch[0].match(/(?:\t|[ ]{2,})(\S.*)$/);
      if (tabOrGapMatch) {
        firstLineValue = tabOrGapMatch[1].trim();
      }
    }
  } else if (labelMatch) {
    startIdx = labelMatch.index + labelMatch[0].length;
    firstLineValue = (labelMatch[1] || '').trim();
  }

  if (startIdx === -1) return '';

  const collected = [];
  if (firstLineValue) {
    collected.push(firstLineValue);
  }

  const remainingLines = text.slice(startIdx).split('\n');
  for (const rawLine of remainingLines) {
    const line = rawLine.trim();
    if (!line) {
      // Se abbiamo già raccolto la causale, la prima riga vuota chiude il blocco nota
      if (collected.length > 0) break;
      continue;
    }
    if (stopLineRegex.test(line)) break;
    // Ignora eventuali citazioni vuote o simboli decorativi
    collected.push(line.replace(/^[“"«]+|[”"»]+$/g, '').trim());
    // Una causale realistica (anche 10 persone) occupa al massimo 4 righe
    if (collected.length >= 4) break;
  }

  return collected
    .join(' ')
    .replace(/^[“"«]+|[”"»]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectPayPalAccount(email, accountEmails = {}) {
  const haystack = [
    email.to || '',
    email.from || '',
    email.deliveredTo || '',
    email.subject || '',
    email.body || '',
  ]
    .join('\n')
    .toLowerCase();

  const email1 = extractEmailAddress(accountEmails.FactotumFriends);
  const email2 = extractEmailAddress(accountEmails.AmigosParty);

  if (email1 && haystack.includes(email1)) return 'FactotumFriends';
  if (email2 && haystack.includes(email2)) return 'AmigosParty';
  if (haystack.includes('factotumfriends') || haystack.includes('factotum friends')) {
    return 'FactotumFriends';
  }
  if (haystack.includes('amigosparty') || haystack.includes('amigos party')) {
    return 'AmigosParty';
  }
  return '';
}

function participantMatchesCausale(participant, causaleText) {
  const normCausale = normalizeText(causaleText);
  if (!normCausale) return false;
  const causaleTokens = normCausale.split(' ');
  const causaleCompact = normalizeCompact(causaleText);

  const firstTokens = tokenizeName(participant.nome);
  const lastTokens = tokenizeName(participant.cognome);
  if (firstTokens.length === 0 || lastTokens.length === 0) return false;

  const hasTokenOrCompact = (tokens) => {
    // 1. Ogni parola presente come parola intera nella causale
    const allTokensPresent = tokens.every((tok) => causaleTokens.includes(tok));
    if (allTokensPresent) return true;
    // 2. Gestione cognomi/nomi con apostrofo o composti scritti uniti (es. "D'Angelo" -> "dangelo")
    if (tokens.length > 1) {
      const joined = tokens.join('');
      if (causaleTokens.includes(joined)) return true;
      // Gestione spazio mancante solo per cognomi con particella (es. "de santis" -> "desantis")
      if (causaleCompact.includes(joined) && joined.length >= 5) return true;
    }
    return false;
  };

  return hasTokenOrCompact(firstTokens) && hasTokenOrCompact(lastTokens);
}

function allParticipantsMatchCausale(participants, causaleText) {
  if (!Array.isArray(participants) || participants.length === 0) return false;
  if (!causaleText || !causaleText.trim()) return false;

  // Controlla che OGNI partecipante sia presente con Nome + Cognome nella causale
  for (const p of participants) {
    if (!participantMatchesCausale(p, causaleText)) {
      return false;
    }
  }

  // Gestione edge case: 2 partecipanti con stesso identico nome e cognome nel gruppo
  const countsByFullName = new Map();
  for (const p of participants) {
    const key = `${normalizeText(p.nome)}|${normalizeText(p.cognome)}`;
    countsByFullName.set(key, (countsByFullName.get(key) || 0) + 1);
  }
  const normCausale = normalizeText(causaleText);
  for (const [key, requiredCount] of countsByFullName.entries()) {
    if (requiredCount > 1) {
      const [first, last] = key.split('|');
      const regex = new RegExp(
        `(?:\\b${first}\\s+${last}\\b|\\b${last}\\s+${first}\\b)`,
        'g'
      );
      const matches = normCausale.match(regex) || [];
      if (matches.length < requiredCount) return false;
    }
  }

  return true;
}

/**
 * Analizza una singola email PayPal.
 */
function parsePayPalEmail(email, options = {}) {
  const allowedForwarders = options.allowedForwarders || [];
  const accountEmails = options.accountEmails || {};

  if (!isTrustedPayPalEmail(email, allowedForwarders)) {
    return { valid: false, reason: 'UNTRUSTED_SENDER' };
  }

  const bodyNoFooter = stripEmailFooter(email.body || '');

  if (!isIncomingPaymentEmail(email.subject || '', bodyNoFooter)) {
    return { valid: false, reason: 'NOT_INCOMING_PAYMENT' };
  }

  const headlineAmount = extractHeadlineEurAmount(email.subject || '', bodyNoFooter);
  const grossLabeled = extractLabeledEurAmount(
    bodyNoFooter,
    /(?:importo\s+ricevuto|importo\s+inviato|importo\s+totale|totale\s+pagamento|amount\s+received|gross\s+amount|importo)/
  );
  const netLabeled = extractLabeledEurAmount(
    bodyNoFooter,
    /(?:importo\s+netto|totale\s+netto|net\s+amount|importo\s+accreditato|totale\s+accreditato)/
  );
  const feeLabeled = extractLabeledEurAmount(
    bodyNoFooter,
    /(?:tariffa\s+paypal|tariffa|commissione|commissioni|paypal\s+fee|fee)/
  );

  const grossAmount = grossLabeled !== null ? Math.abs(grossLabeled) : headlineAmount;
  const feeAmount = feeLabeled !== null ? Math.abs(feeLabeled) : 0;

  let netAmount = netLabeled !== null ? Math.abs(netLabeled) : null;
  if (netAmount === null && grossAmount !== null) {
    netAmount = Math.round((grossAmount - feeAmount) * 100) / 100;
  }

  // Rilevazione Beni e Servizi: commissione > 0, netto < lordo, o indicatori spedizione/protezione acquisti
  const goodsIndicators = [
    /\bprotezione\s+acquisti\b/i,
    /\bprotezione\s+venditori\b/i,
    /\bindi?rizzo\s+di\s+spedizione\b/i,
    /\bspedisci\s+a\b/i,
    /\bbeni\s+e\s+servizi\b/i,
    /\bgoods\s+and\s+services\b/i,
    /\bshipping\s+address\b/i,
    /\bseller\s+protection\b/i,
  ];
  const hasGoodsIndicator = goodsIndicators.some((pat) => pat.test(bodyNoFooter));
  const hasFee = feeAmount > 0.001 || (grossAmount !== null && netAmount !== null && netAmount < grossAmount - 0.001);
  const isGoodsAndServices = hasFee || hasGoodsIndicator;

  const causale = extractCausaleOnly(bodyNoFooter);
  const transactionId = extractTransactionId(bodyNoFooter);
  const accountId = detectPayPalAccount(email, accountEmails);

  if (grossAmount === null && netAmount === null) {
    return { valid: false, reason: 'NO_EUR_AMOUNT' };
  }

  return {
    valid: true,
    messageId: String(email.messageId || ''),
    date: email.date || null,
    grossAmount,
    feeAmount,
    netAmount,
    isGoodsAndServices,
    causale,
    transactionId,
    accountId,
  };
}

/**
 * Valuta un elenco di email candidate per un gruppo di partecipanti.
 * Ritorna:
 * - { status: 'CONFIRMED', match }
 * - { status: 'FEES_NOT_ALLOWED', details }  (causale ok, ma inviato come Beni e Servizi / commissioni)
 * - { status: 'NOT_FOUND' }
 */
function verifyGroupAgainstEmails(participants, emails, options = {}) {
  const expectedAmount = participants.length * TICKET_PRICE_EUR;
  const usedMessageIds = new Set(Array.from(options.usedMessageIds || []));
  const usedTransactionIds = new Set(
    Array.from(options.usedTransactionIds || []).map((id) => String(id).toUpperCase())
  );

  let feesRejection = null;

  for (const rawEmail of emails || []) {
    const msgId = String(rawEmail.messageId || '');
    if (msgId && usedMessageIds.has(msgId)) continue;

    const parsed = parsePayPalEmail(rawEmail, options);
    if (!parsed.valid) continue;

    if (parsed.transactionId && usedTransactionIds.has(parsed.transactionId)) {
      continue;
    }

    // Check RIGOROSO: solo sulla causale/nota!
    if (!allParticipantsMatchCausale(participants, parsed.causale)) {
      continue;
    }

    // Causale trovata! Ora verifichiamo se è Beni e Servizi (rifiuto esplicito!)
    const grossMatches =
      parsed.grossAmount !== null && Math.abs(parsed.grossAmount - expectedAmount) < 0.005;
    const netMatches =
      parsed.netAmount !== null && Math.abs(parsed.netAmount - expectedAmount) < 0.005;

    if (parsed.isGoodsAndServices) {
      if (grossMatches || (parsed.netAmount !== null && parsed.netAmount < expectedAmount && parsed.netAmount >= expectedAmount * 0.85)) {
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
      return {
        status: 'CONFIRMED',
        match: parsed,
      };
    }
  }

  if (feesRejection) {
    return {
      status: 'FEES_NOT_ALLOWED',
      details: feesRejection,
    };
  }

  return { status: 'NOT_FOUND' };
}

module.exports = {
  TICKET_PRICE_EUR,
  PAYPAL_ACCOUNTS,
  OFFICIAL_PAYPAL_SENDERS,
  extractEmailAddress,
  normalizeText,
  buildSuggestedCausale,
  buildPayPalUrl,
  pickBalancedAccount,
  stripEmailFooter,
  isTrustedPayPalEmail,
  isIncomingPaymentEmail,
  parseEuroAmountString,
  extractCausaleOnly,
  extractTransactionId,
  participantMatchesCausale,
  allParticipantsMatchCausale,
  parsePayPalEmail,
  verifyGroupAgainstEmails,
};
