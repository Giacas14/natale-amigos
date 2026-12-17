(function () {
  'use strict';

  const STORAGE_KEY = 'natale_amigos_registration_v1';
  const cfg = Object.assign(
    {
      appsScriptUrl: '',
      ticketPriceEur: 20,
      maxParticipants: 10,
      whatsappNumber: '393348369090',
    },
    window.APP_CONFIG || {}
  );

  // Stato locale dell'iscrizione
  let state = {
    step: 1,
    participants: [{ nome: '', cognome: '', email: '' }],
    registration: null, // { groupId, totalEur, suggestedCausale, paypalAccount, paypalUrl, participants }
  };

  // Elementi DOM
  const el = {
    stepper1: document.getElementById('stepper-1'),
    stepper2: document.getElementById('stepper-2'),
    stepper3: document.getElementById('stepper-3'),
    view1: document.getElementById('view-step-1'),
    view2: document.getElementById('view-step-2'),
    view3: document.getElementById('view-step-3'),
    form: document.getElementById('registration-form'),
    participantsList: document.getElementById('participants-list'),
    addParticipantBtn: document.getElementById('add-participant-btn'),
    summaryCount: document.getElementById('summary-count'),
    summaryTotal: document.getElementById('summary-total'),
    step1Error: document.getElementById('step1-error'),
    continueBtn: document.getElementById('continue-btn'),

    groupBadge: document.getElementById('group-badge'),
    payCount: document.getElementById('pay-count'),
    payTotal: document.getElementById('pay-total'),
    payParticipantsList: document.getElementById('pay-participants-list'),
    causaleText: document.getElementById('causale-text'),
    copyCausaleBtn: document.getElementById('copy-causale-btn'),
    warnTotal: document.getElementById('warn-total'),
    paypalLinkBtn: document.getElementById('paypal-link-btn'),
    paypalBtnAmount: document.getElementById('paypal-btn-amount'),
    verifyBtn: document.getElementById('verify-btn'),
    verifyProgress: document.getElementById('verify-progress'),
    verifyProgressText: document.getElementById('verify-progress-text'),
    errorFees: document.getElementById('error-fees'),
    errorFeesDetail: document.getElementById('error-fees-detail'),
    whatsappFeesBtn: document.getElementById('whatsapp-fees-btn'),
    errorNotFound: document.getElementById('error-not-found'),
    errExpectedTotal: document.getElementById('err-expected-total'),
    retryVerifyBtn: document.getElementById('retry-verify-btn'),
    whatsappHelpBtn: document.getElementById('whatsapp-help-btn'),
    backToStep1Btn: document.getElementById('back-to-step1-btn'),

    confirmedTotal: document.getElementById('confirmed-total'),
    confirmedGroupId: document.getElementById('confirmed-group-id'),
    confirmedCount: document.getElementById('confirmed-count'),
    confirmedList: document.getElementById('confirmed-list'),
    newRegistrationBtn: document.getElementById('new-registration-btn'),
  };

  function formatEur(amount) {
    return `${Number(amount).toFixed(2).replace('.', ',')} €`;
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // Ignora errori storage (es. navigazione privata restrittiva)
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.participants) && parsed.participants.length > 0) {
        state = parsed;
      }
    } catch (_) {
      // Stato corrotto ignorato
    }
  }

  function clearState() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (_) {
      // Ignora
    }
  }

  async function apiCall(action, body) {
    if (cfg.appsScriptUrl) {
      // Chiamata diretta CORS-simple a Google Apps Script (es. da GitHub Pages)
      const resp = await fetch(cfg.appsScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action }, body)),
      });
      return resp.json();
    }

    const endpoint = action === 'register' ? '/api/register' : '/api/verify';
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return resp.json();
  }

  function buildWhatsAppUrl(reason) {
    const reg = state.registration;
    if (!reg) return `https://wa.me/${cfg.whatsappNumber}`;
    const names = reg.participants.map((p) => `${p.nome} ${p.cognome} (${p.email})`).join(', ');
    let text;
    if (reason === 'FEES_NOT_ALLOWED') {
      text = `Ciao! Ho inviato ${formatEur(reg.totalEur)} su PayPal (${reg.paypalAccount}) per la festa ma ho selezionato "Beni e Servizi" per errore. Codice: ${reg.groupId}. Partecipanti: ${names}`;
    } else {
      text = `Ciao! Ho pagato ${formatEur(reg.totalEur)} su PayPal (${reg.paypalAccount}) per la festa ma il sistema non ha trovato il pagamento. Codice: ${reg.groupId}. Causale: "${reg.suggestedCausale}". Partecipanti: ${names}`;
    }
    return `https://wa.me/${cfg.whatsappNumber}?text=${encodeURIComponent(text)}`;
  }

  function renderParticipants() {
    el.participantsList.innerHTML = '';

    state.participants.forEach((p, idx) => {
      const card = document.createElement('div');
      card.className = 'participant-card';

      const header = document.createElement('div');
      header.className = 'participant-header';

      const title = document.createElement('span');
      title.className = 'participant-title';
      title.textContent = `Persona ${idx + 1}`;
      header.appendChild(title);

      if (state.participants.length > 1) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'remove-btn';
        rmBtn.textContent = 'Rimuovi';
        rmBtn.addEventListener('click', () => {
          state.participants.splice(idx, 1);
          saveState();
          renderParticipants();
          updateSummary();
        });
        header.appendChild(rmBtn);
      }

      card.appendChild(header);

      const grid = document.createElement('div');
      grid.className = 'field-grid';

      grid.appendChild(createInputField(`nome-${idx}`, 'Nome', 'text', p.nome, 'Es. Mario', (v) => {
        state.participants[idx].nome = v;
        saveState();
      }));
      grid.appendChild(createInputField(`cognome-${idx}`, 'Cognome', 'text', p.cognome, 'Es. Rossi', (v) => {
        state.participants[idx].cognome = v;
        saveState();
      }));
      card.appendChild(grid);

      card.appendChild(createInputField(`email-${idx}`, 'Email', 'email', p.email, 'mario.rossi@email.it', (v) => {
        state.participants[idx].email = v;
        saveState();
      }));

      el.participantsList.appendChild(card);
    });

    el.addParticipantBtn.disabled = state.participants.length >= cfg.maxParticipants;
    updateSummary();
  }

  function createInputField(id, labelText, type, value, placeholder, onChange) {
    const wrapper = document.createElement('div');
    wrapper.className = 'field';

    const label = document.createElement('label');
    label.setAttribute('for', id);
    label.textContent = labelText;

    const input = document.createElement('input');
    input.id = id;
    input.type = type;
    input.required = true;
    input.placeholder = placeholder;
    input.value = value || '';
    input.autocomplete = type === 'email' ? 'email' : 'off';
    input.addEventListener('input', (e) => onChange(e.target.value));

    wrapper.appendChild(label);
    wrapper.appendChild(input);
    return wrapper;
  }

  function updateSummary() {
    const n = state.participants.length;
    el.summaryCount.textContent = n === 1 ? '1 persona' : `${n} persone`;
    el.summaryTotal.textContent = `${n * cfg.ticketPriceEur} €`;
  }

  function showStep(stepNumber) {
    state.step = stepNumber;
    saveState();

    el.view1.classList.toggle('hidden', stepNumber !== 1);
    el.view2.classList.toggle('hidden', stepNumber !== 2);
    el.view3.classList.toggle('hidden', stepNumber !== 3);

    [el.stepper1, el.stepper2, el.stepper3].forEach((node, idx) => {
      const s = idx + 1;
      node.classList.toggle('active', s === stepNumber);
      node.classList.toggle('done', s < stepNumber);
    });

    if (stepNumber === 2 && state.registration) {
      renderStep2();
    } else if (stepNumber === 3 && state.registration) {
      renderStep3();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderStep2() {
    const reg = state.registration;
    const n = reg.participants.length;
    el.groupBadge.textContent = reg.groupId;
    el.payCount.textContent = n === 1 ? '1 persona' : `${n} persone`;
    el.payTotal.textContent = formatEur(reg.totalEur);
    el.warnTotal.textContent = formatEur(reg.totalEur);
    el.errExpectedTotal.textContent = formatEur(reg.totalEur);
    el.paypalBtnAmount.textContent = `${reg.totalEur} €`;
    el.causaleText.textContent = reg.suggestedCausale;
    el.paypalLinkBtn.href = reg.paypalUrl;

    el.payParticipantsList.innerHTML = '';
    reg.participants.forEach((p) => {
      const li = document.createElement('li');
      li.textContent = `${p.nome} ${p.cognome} — ${p.email}`;
      el.payParticipantsList.appendChild(li);
    });

    el.whatsappHelpBtn.href = buildWhatsAppUrl('NOT_FOUND');
    el.whatsappFeesBtn.href = buildWhatsAppUrl('FEES_NOT_ALLOWED');
    hideVerifyAlerts();
  }

  function renderStep3() {
    const reg = state.registration;
    el.confirmedTotal.textContent = formatEur(reg.totalEur);
    el.confirmedGroupId.textContent = reg.groupId;
    el.confirmedCount.textContent = String(reg.participants.length);

    el.confirmedList.innerHTML = '';
    reg.participants.forEach((p) => {
      const li = document.createElement('li');
      li.textContent = `${p.nome} ${p.cognome} (${p.email})`;
      el.confirmedList.appendChild(li);
    });
  }

  function hideVerifyAlerts() {
    el.errorFees.classList.add('hidden');
    el.errorNotFound.classList.add('hidden');
  }

  function showStep1Error(msg) {
    el.step1Error.textContent = msg;
    el.step1Error.classList.remove('hidden');
  }

  function clearStep1Error() {
    el.step1Error.textContent = '';
    el.step1Error.classList.add('hidden');
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function runVerificationWithAutoRetry() {
    if (!state.registration) return;

    hideVerifyAlerts();
    el.verifyBtn.disabled = true;
    el.retryVerifyBtn.disabled = true;
    el.verifyProgress.classList.remove('hidden');

    // 3 tentativi distanziati per assorbire eventuali ritardi di notifica/inoltro
    const delaysMs = [0, 7000, 9000];
    let lastResult = null;

    try {
      for (let attempt = 0; attempt < delaysMs.length; attempt += 1) {
        if (delaysMs[attempt] > 0) {
          el.verifyProgressText.textContent = `Controllo pagamento in corso (tentativo ${attempt + 1}/${delaysMs.length})...`;
          await sleep(delaysMs[attempt]);
        } else {
          el.verifyProgressText.textContent = 'Verifica pagamento in corso...';
        }

        const res = await apiCall('verify', { groupId: state.registration.groupId });
        lastResult = res;

        if (res && res.ok && res.status === 'CONFIRMED') {
          showStep(3);
          return;
        }

        if (res && res.ok && res.status === 'FEES_NOT_ALLOWED') {
          const d = res.details || {};
          if (d.netAmount != null && d.feeAmount != null) {
            el.errorFeesDetail.textContent =
              `Abbiamo rilevato un pagamento con commissioni PayPal (${formatEur(d.feeAmount)} trattenuti, netto ricevuto ${formatEur(d.netAmount)} invece di ${formatEur(state.registration.totalEur)}). ` +
              `I pagamenti inviati come "Beni e Servizi" non vengono accettati: sono validi solo i pagamenti "Amici e Familiari".`;
          }
          el.whatsappFeesBtn.href = buildWhatsAppUrl('FEES_NOT_ALLOWED');
          el.errorFees.classList.remove('hidden');
          return;
        }

        if (res && !res.ok) {
          break;
        }
      }

      el.whatsappHelpBtn.href = buildWhatsAppUrl('NOT_FOUND');
      el.errorNotFound.classList.remove('hidden');
      if (lastResult && !lastResult.ok && lastResult.message) {
        el.errorNotFound.querySelector('p').textContent = lastResult.message;
      }
    } catch (_) {
      el.whatsappHelpBtn.href = buildWhatsAppUrl('NOT_FOUND');
      el.errorNotFound.classList.remove('hidden');
    } finally {
      el.verifyProgress.classList.add('hidden');
      el.verifyBtn.disabled = false;
      el.retryVerifyBtn.disabled = false;
    }
  }

  // Event listeners
  el.addParticipantBtn.addEventListener('click', () => {
    if (state.participants.length >= cfg.maxParticipants) return;
    state.participants.push({ nome: '', cognome: '', email: '' });
    saveState();
    renderParticipants();
  });

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearStep1Error();

    // Validazione client rapida
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    const seen = new Set();
    const cleaned = [];

    for (let i = 0; i < state.participants.length; i += 1) {
      const p = state.participants[i];
      const nome = (p.nome || '').trim();
      const cognome = (p.cognome || '').trim();
      const email = (p.email || '').trim().toLowerCase();

      if (nome.length < 2 || cognome.length < 2) {
        showStep1Error(`Inserisci nome e cognome validi per la Persona ${i + 1}.`);
        return;
      }
      if (!emailRegex.test(email)) {
        showStep1Error(`Inserisci un'email valida per ${nome} ${cognome}.`);
        return;
      }
      if (seen.has(email)) {
        showStep1Error(`L'email ${email} è inserita più volte.`);
        return;
      }
      seen.add(email);
      cleaned.push({ nome, cognome, email });
    }

    el.continueBtn.disabled = true;
    el.continueBtn.textContent = 'Preparazione pagamento...';

    try {
      const res = await apiCall('register', { participants: cleaned });
      if (!res || !res.ok) {
        showStep1Error((res && res.message) || 'Errore durante la registrazione. Riprova.');
        return;
      }

      state.participants = cleaned;
      state.registration = {
        groupId: res.groupId,
        participants: res.participants || cleaned,
        totalEur: res.totalEur,
        suggestedCausale: res.suggestedCausale,
        paypalAccount: res.paypalAccount,
        paypalUrl: res.paypalUrl,
      };
      showStep(2);
    } catch (_) {
      showStep1Error('Errore di connessione. Riprova tra qualche secondo.');
    } finally {
      el.continueBtn.disabled = false;
      el.continueBtn.textContent = 'Procedi al pagamento';
    }
  });

  el.copyCausaleBtn.addEventListener('click', async () => {
    if (!state.registration) return;
    const text = state.registration.suggestedCausale;
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const tmp = document.createElement('textarea');
      tmp.value = text;
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      document.body.removeChild(tmp);
    }
    const prev = el.copyCausaleBtn.textContent;
    el.copyCausaleBtn.textContent = 'Copiata!';
    setTimeout(() => {
      el.copyCausaleBtn.textContent = prev;
    }, 2000);
  });

  el.verifyBtn.addEventListener('click', runVerificationWithAutoRetry);
  el.retryVerifyBtn.addEventListener('click', runVerificationWithAutoRetry);

  el.backToStep1Btn.addEventListener('click', () => {
    showStep(1);
  });

  el.newRegistrationBtn.addEventListener('click', () => {
    clearState();
    state = {
      step: 1,
      participants: [{ nome: '', cognome: '', email: '' }],
      registration: null,
    };
    renderParticipants();
    showStep(1);
  });

  // Inizializzazione
  loadState();
  renderParticipants();
  if (state.step === 2 && state.registration) {
    showStep(2);
  } else if (state.step === 3 && state.registration) {
    showStep(3);
  } else {
    showStep(1);
  }
})();
