'use strict';

const express = require('express');
const path = require('path');
const {
  TICKET_PRICE_EUR,
  PAYPAL_ACCOUNTS,
  buildSuggestedCausale,
  buildPayPalUrl,
  pickBalancedAccount,
  verifyGroupAgainstEmails,
} = require('./lib/paypal-parser');

const MAX_PARTICIPANTS = 10;
const WHATSAPP_NUMBER = '393348369090';

function validateParticipants(list) {
  if (!Array.isArray(list) || list.length === 0) {
    return { valid: false, message: 'Inserisci almeno un partecipante.' };
  }
  if (list.length > MAX_PARTICIPANTS) {
    return {
      valid: false,
      message: `Puoi iscrivere al massimo ${MAX_PARTICIPANTS} persone per volta.`,
    };
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const seen = new Set();
  const cleaned = [];

  for (let i = 0; i < list.length; i += 1) {
    const p = list[i] || {};
    const nome = String(p.nome || '').trim();
    const cognome = String(p.cognome || '').trim();
    const email = String(p.email || '').trim().toLowerCase();

    if (nome.length < 2 || cognome.length < 2) {
      return {
        valid: false,
        message: `Inserisci nome e cognome validi per la persona #${i + 1}.`,
      };
    }
    if (!emailRegex.test(email)) {
      return {
        valid: false,
        message: `Inserisci un indirizzo email valido per ${nome} ${cognome}.`,
      };
    }
    if (seen.has(email)) {
      return {
        valid: false,
        message: `L'email ${email} è ripetuta nella stessa iscrizione.`,
      };
    }
    seen.add(email);
    cleaned.push({ nome, cognome, email });
  }

  return { valid: true, participants: cleaned };
}

/**
 * Crea l'app Express (esportata anche per test automatici).
 */
function createApp(options = {}) {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  const appsScriptUrl = options.appsScriptUrl ?? process.env.APPS_SCRIPT_URL ?? '';
  const appsScriptSecret = options.appsScriptSecret ?? process.env.APPS_SCRIPT_SECRET ?? '';
  const mockMode = options.mockMode ?? process.env.MOCK_MODE === 'true';

  // Stato in-memory usato SOLO in MOCK_MODE (test automatici)
  const mockState = options.mockState || {
    groups: new Map(),
    confirmedEmails: new Set(),
    usedMessageIds: new Set(),
    usedTransactionIds: new Set(),
    accountCounts: { FactotumFriends: 0, AmigosParty: 0 },
    lastAssignedAccount: null,
    inbox: [],
    allowedForwarders: ['factotum@example.com', 'amigos@example.com'],
    accountEmails: {
      FactotumFriends: 'factotum@example.com',
      AmigosParty: 'amigos@example.com',
    },
  };

  // Semplice rate limit per IP (protezione anti-spam)
  const hitsByIp = new Map();
  function rateLimit(req, res, next) {
    if (mockMode) return next();
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || 'unknown';
    const now = Date.now();
    const windowMs = 60 * 1000;
    const recent = (hitsByIp.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= 40) {
      return res.status(429).json({
        ok: false,
        error: 'RATE_LIMITED',
        message: 'Troppe richieste ravvicinate. Attendi qualche secondo e riprova.',
      });
    }
    recent.push(now);
    hitsByIp.set(ip, recent);
    return next();
  }

  async function callAppsScript(payload) {
    const body = appsScriptSecret
      ? { ...payload, secret: appsScriptSecret }
      : payload;
    const resp = await fetch(appsScriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
    });
    const text = await resp.text();
    try {
      return JSON.parse(text);
    } catch (err) {
      throw new Error(`Risposta non valida dal servizio di verifica (HTTP ${resp.status}).`);
    }
  }

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      configured: Boolean(appsScriptUrl) || mockMode,
    });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      ticketPriceEur: TICKET_PRICE_EUR,
      maxParticipants: MAX_PARTICIPANTS,
      whatsappNumber: WHATSAPP_NUMBER,
      ready: Boolean(appsScriptUrl) || mockMode,
      accounts: PAYPAL_ACCOUNTS.map((a) => a.id),
    });
  });

  app.post('/api/register', rateLimit, async (req, res) => {
    const check = validateParticipants(req.body?.participants);
    if (!check.valid) {
      return res.status(400).json({
        ok: false,
        error: 'VALIDATION_ERROR',
        message: check.message,
      });
    }

    if (mockMode) {
      const already = check.participants
        .filter((p) => mockState.confirmedEmails.has(p.email))
        .map((p) => p.email);
      if (already.length > 0) {
        return res.status(409).json({
          ok: false,
          error: 'EMAIL_ALREADY_USED',
          alreadyUsedEmails: already,
          message:
            already.length === 1
              ? `Mail già utilizzata: ${already[0]}.`
              : `Mail già utilizzate: ${already.join(', ')}.`,
        });
      }

      const groupId = `GRP-${Math.floor(1000 + Math.random() * 9000)}`;
      const account = pickBalancedAccount(mockState.accountCounts, mockState.lastAssignedAccount);
      mockState.lastAssignedAccount = account.id;
      const totalEur = check.participants.length * TICKET_PRICE_EUR;
      const suggestedCausale = buildSuggestedCausale(check.participants);
      const paypalUrl = buildPayPalUrl(account.id, check.participants.length);

      return res.json({
        ok: true,
        groupId,
        participants: check.participants,
        participantCount: check.participants.length,
        totalEur,
        suggestedCausale,
        paypalAccount: account.id,
        paypalUrl,
      });
    }

    if (!appsScriptUrl) {
      return res.status(503).json({
        ok: false,
        error: 'SERVICE_NOT_CONFIGURED',
        message: 'Il sistema di iscrizione è in fase di attivazione. Riprova tra poco.',
      });
    }

    try {
      const result = await callAppsScript({
        action: 'register',
        participants: check.participants,
      });
      const statusCode = result.ok
        ? 200
        : result.error === 'EMAIL_ALREADY_USED' || result.error === 'ALREADY_CONFIRMED'
          ? 409
          : 400;
      return res.status(statusCode).json(result);
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: 'UPSTREAM_ERROR',
        message: 'Errore temporaneo di connessione. Riprova tra qualche secondo.',
      });
    }
  });

  app.post('/api/verify', rateLimit, async (req, res) => {
    const groupId = String(req.body?.groupId || '').trim();
    if (!groupId) {
      return res.status(400).json({
        ok: false,
        error: 'MISSING_GROUP_ID',
        message: 'Codice iscrizione mancante.',
      });
    }

    const check = validateParticipants(req.body?.participants);
    if (!check.valid) {
      return res.status(400).json({
        ok: false,
        error: 'VALIDATION_ERROR',
        message: check.message,
      });
    }

    const assignedAccount = String(req.body?.paypalAccount || '').trim();

    if (mockMode) {
      const existing = mockState.groups.get(groupId);
      if (existing && existing.status === 'CONFERMATO') {
        return res.json({
          ok: true,
          status: 'CONFIRMED',
          alreadyConfirmed: true,
          groupId,
          participants: existing.participants,
          totalEur: existing.totalEur,
          paypalAccount: existing.paypalAccount,
        });
      }

      const already = check.participants
        .filter((p) => mockState.confirmedEmails.has(p.email))
        .map((p) => p.email);
      if (already.length > 0) {
        return res.status(409).json({
          ok: false,
          error: 'EMAIL_ALREADY_USED',
          message:
            already.length === 1
              ? `Mail già utilizzata: ${already[0]}.`
              : `Mail già utilizzate: ${already.join(', ')}.`,
        });
      }

      const result = verifyGroupAgainstEmails(check.participants, mockState.inbox, {
        usedMessageIds: mockState.usedMessageIds,
        usedTransactionIds: mockState.usedTransactionIds,
        allowedForwarders: mockState.allowedForwarders,
        accountEmails: mockState.accountEmails,
      });

      if (result.status === 'CONFIRMED') {
        const finalAcc = result.match.accountId || assignedAccount || 'PayPal';
        const totalEur = check.participants.length * TICKET_PRICE_EUR;
        mockState.groups.set(groupId, {
          groupId,
          status: 'CONFERMATO',
          participants: check.participants,
          totalEur,
          paypalAccount: finalAcc,
        });
        mockState.accountCounts[finalAcc] =
          (mockState.accountCounts[finalAcc] || 0) + check.participants.length;
        if (result.match.messageId) mockState.usedMessageIds.add(result.match.messageId);
        if (result.match.transactionId) mockState.usedTransactionIds.add(result.match.transactionId);
        for (const p of check.participants) {
          mockState.confirmedEmails.add(p.email);
        }
        return res.json({
          ok: true,
          status: 'CONFIRMED',
          groupId,
          participants: check.participants,
          totalEur,
          paypalAccount: finalAcc,
          causale: result.match.causale,
        });
      }

      if (result.status === 'FEES_NOT_ALLOWED') {
        return res.json({
          ok: true,
          status: 'FEES_NOT_ALLOWED',
          groupId,
          details: result.details,
        });
      }

      return res.json({ ok: true, status: 'NOT_FOUND', groupId });
    }

    if (!appsScriptUrl) {
      return res.status(503).json({
        ok: false,
        error: 'SERVICE_NOT_CONFIGURED',
        message: 'Il sistema di verifica è in fase di attivazione. Riprova tra poco.',
      });
    }

    try {
      const result = await callAppsScript({
        action: 'verify',
        groupId,
        participants: check.participants,
        paypalAccount: assignedAccount,
      });
      return res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: 'UPSTREAM_ERROR',
        message: 'Errore temporaneo durante la verifica. Riprova tra qualche secondo.',
      });
    }
  });

  app.use(express.static(path.join(__dirname, 'public')));

  app.get('*', (_req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });

  return { app, mockState };
}

if (require.main === module) {
  const { app } = createApp();
  const port = Number(process.env.PORT || 8080);
  const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  app.listen(port, host, () => {
    console.log(`Server avviato su http://localhost:${port}`);
  });
}

module.exports = { createApp, validateParticipants };
