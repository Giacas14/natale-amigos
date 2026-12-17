(function () {
  'use strict';

  const STORAGE_KEY = 'natale_amigos_registration_v1';
  const cfg = Object.assign(
    {
      appsScriptUrl: '',
      ticketPriceEur: 20,
      maxParticipants: 10,
      whatsappNumber: '393316505619',
    },
    window.APP_CONFIG || {}
  );

  let state = {
    step: 1,
    participants: [{ nome: '', cognome: '', email: '' }],
    registration: null,
  };

  const el = {
    stepper1: document.getElementById('stepper-1'),
    stepper2: document.getElementById('stepper-2'),
    stepper3: document.getElementById('stepper-3'),
    view1: document.getElementById('view-step-1'),
    view2: document.getElementById('view-step-2'),
    view3: document.getElementById('view-step-3'),
    form: document.getElementById('registration-form'),
    participantsList: document.getElementById('participants-list'),
    qtyMinusBtn: document.getElementById('qty-minus-btn'),
    qtyPlusBtn: document.getElementById('qty-plus-btn'),
    qtyValue: document.getElementById('qty-value'),
    addParticipantBtn: document.getElementById('add-participant-btn'),
    summaryCount: document.getElementById('summary-count'),
    summaryTotal: document.getElementById('summary-total'),
    step1Error: document.getElementById('step1-error'),
    continueBtn: document.getElementById('continue-btn'),

    payCount: document.getElementById('pay-count'),
    payTotal: document.getElementById('pay-total'),
    payParticipantsList: document.getElementById('pay-participants-list'),
    causaleText: document.getElementById('causale-text'),
    copyCausaleBtn: document.getElementById('copy-causale-btn'),
    copyCausaleLabel: document.getElementById('copy-causale-label'),
    warnTotal: document.getElementById('warn-total'),
    paypalLinkBtn: document.getElementById('paypal-link-btn'),
    paypalBtnAmount: document.getElementById('paypal-btn-amount'),
    verifyBtn: document.getElementById('verify-btn'),
    verifyProgress: document.getElementById('verify-progress'),
    verifyProgressText: document.getElementById('verify-progress-text'),
    verifyProgressBar: document.getElementById('verify-progress-bar'),
    errorFees: document.getElementById('error-fees'),
    errorFeesDetail: document.getElementById('error-fees-detail'),
    whatsappFeesBtn: document.getElementById('whatsapp-fees-btn'),
    errorNotFound: document.getElementById('error-not-found'),
    errorNotFoundText: document.getElementById('error-not-found-text'),
    errExpectedTotal: document.getElementById('err-expected-total'),
    retryVerifyBtn: document.getElementById('retry-verify-btn'),
    whatsappHelpBtn: document.getElementById('whatsapp-help-btn'),
    backToStep1Btn: document.getElementById('back-to-step1-btn'),

    confirmedTotal: document.getElementById('confirmed-total'),
    confirmedCount: document.getElementById('confirmed-count'),
    confirmedList: document.getElementById('confirmed-list'),
    newRegistrationBtn: document.getElementById('new-registration-btn'),

    openPosterBtn: document.getElementById('open-poster-btn'),
    closePosterBtn: document.getElementById('close-poster-btn'),
    posterModal: document.getElementById('poster-modal'),
  };

  function formatEur(amount) {
    return `${Number(amount).toFixed(2).replace('.', ',')} €`;
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // Ignora errori storage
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
      text = `Ciao! Ho inviato ${formatEur(reg.totalEur)} su PayPal (${reg.paypalAccount}) per Natale con gli Amigos ma ho selezionato "Beni e Servizi" per errore. Partecipanti: ${names}`;
    } else {
      text = `Ciao! Ho pagato ${formatEur(reg.totalEur)} su PayPal (${reg.paypalAccount}) per Natale con gli Amigos ma il sistema non ha trovato il pagamento. Causale: "${reg.suggestedCausale}". Partecipanti: ${names}`;
    }
    return `https://wa.me/${cfg.whatsappNumber}?text=${encodeURIComponent(text)}`;
  }

  function addParticipant() {
    if (state.participants.length >= cfg.maxParticipants) return;
    state.participants.push({ nome: '', cognome: '', email: '' });
    saveState();
    renderParticipants();
    const lastIdx = state.participants.length - 1;
    const firstInput = document.getElementById(`nome-${lastIdx}`);
    if (firstInput) firstInput.focus();
  }

  function removeParticipant(idx) {
    if (state.participants.length <= 1) return;
    state.participants.splice(idx, 1);
    saveState();
    renderParticipants();
  }

  function renderParticipants() {
    el.participantsList.innerHTML = '';

    state.participants.forEach((p, idx) => {
      const block = document.createElement('div');
      block.className = 'participant-block';

      const head = document.createElement('div');
      head.className = 'participant-head';

      const label = document.createElement('div');
      label.className = 'participant-label';
      const num = document.createElement('span');
      num.className = 'participant-num';
      num.textContent = String(idx + 1).padStart(2, '0');
      const txt = document.createElement('span');
      txt.textContent = idx === 0 && state.participants.length === 1 ? 'Partecipante' : `Partecipante ${idx + 1}`;
      label.appendChild(num);
      label.appendChild(txt);
      head.appendChild(label);

      if (state.participants.length > 1) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'remove-btn';
        rmBtn.textContent = 'Rimuovi';
        rmBtn.addEventListener('click', () => removeParticipant(idx));
        head.appendChild(rmBtn);
      }

      block.appendChild(head);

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
      block.appendChild(grid);

      block.appendChild(
        createInputField(`email-${idx}`, 'Email', 'email', p.email, 'mario.rossi@email.it', (v) => {
          state.participants[idx].email = v;
          saveState();
        })
      );

      el.participantsList.appendChild(block);
    });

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
    input.addEventListener('input', (e) => {
      input.classList.remove('input-invalid');
      onChange(e.target.value);
    });

    wrapper.appendChild(label);
    wrapper.appendChild(input);
    return wrapper;
  }

  function updateSummary() {
    const n = state.participants.length;
    el.qtyValue.textContent = String(n);
    el.qtyMinusBtn.disabled = n <= 1;
    el.qtyPlusBtn.disabled = n >= cfg.maxParticipants;
    el.addParticipantBtn.disabled = n >= cfg.maxParticipants;

    el.summaryCount.textContent = n === 1 ? '1 persona' : `${n} persone`;
    el.summaryTotal.textContent = `${n * cfg.ticketPriceEur} €`;
  }

  function showStep(stepNumber, options) {
    const opts = options || {};
    state.step = stepNumber;
    saveState();

    el.view1.classList.toggle('hidden', stepNumber !== 1);
    el.view2.classList.toggle('hidden', stepNumber !== 2);
    el.view3.classList.toggle('hidden', stepNumber !== 3);

    [el.stepper1, el.stepper2, el.stepper3].forEach((node, idx) => {
      const s = idx + 1;
      node.classList.toggle('active', s === stepNumber);
      node.classList.toggle('done', s < stepNumber);
      const circle = node.querySelector('.step-circle');
      if (circle) {
        circle.textContent = s < stepNumber ? '✓' : String(s);
      }
    });

    if (stepNumber === 2 && state.registration) {
      renderStep2();
    } else if (stepNumber === 3 && state.registration) {
      renderStep3();
    }

    if (!opts.skipScroll) {
      const sheet = document.querySelector('.ticket-sheet');
      if (sheet) {
        const rect = sheet.getBoundingClientRect();
        if (rect.top < 0 || rect.top > window.innerHeight * 0.45) {
          sheet.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    }
  }

  function renderStep2() {
    const reg = state.registration;
    const n = reg.participants.length;
    const drinks = n * 2;
    el.payCount.textContent =
      n === 1 ? `1 persona · ${drinks} drink` : `${n} persone · ${drinks} drink`;
    el.payTotal.textContent = formatEur(reg.totalEur);
    el.warnTotal.textContent = formatEur(reg.totalEur);
    el.errExpectedTotal.textContent = formatEur(reg.totalEur);
    el.paypalBtnAmount.textContent = `${reg.totalEur} €`;
    el.causaleText.textContent = reg.suggestedCausale;
    const accountHandle =
      String(reg.paypalAccount || '').trim() ||
      String(reg.paypalUrl || '')
        .replace(/^https?:\/\/(?:www\.)?(?:paypal\.me|paypal\.com\/paypalme)\//i, '')
        .split(/[/?#]/)[0] ||
      'FactotumFriends';
    const paypalMeUrl = `https://paypal.me/${accountHandle}`;
    const ua = navigator.userAgent || '';
    const isAndroid = /Android/i.test(ua);
    const isIOS =
      /iPhone|iPad|iPod/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroidWebView =
      /\bwv\b|FBAN|FBAV|Instagram|TikTok|BytedanceWebview|Twitter|Snapchat|Line\//i.test(ua);

    if (isAndroid && !isAndroidWebView) {
      el.paypalLinkBtn.removeAttribute('target');
      el.paypalLinkBtn.removeAttribute('rel');
      el.paypalLinkBtn.href =
        `intent://paypal.me/${accountHandle}#Intent;scheme=https;` +
        `package=com.paypal.android.p2pmobile;` +
        `S.browser_fallback_url=${encodeURIComponent(paypalMeUrl)};end`;
    } else if (isIOS || isAndroid) {
      el.paypalLinkBtn.removeAttribute('target');
      el.paypalLinkBtn.removeAttribute('rel');
      el.paypalLinkBtn.href = paypalMeUrl;
    } else {
      el.paypalLinkBtn.setAttribute('target', '_blank');
      el.paypalLinkBtn.setAttribute('rel', 'noopener noreferrer');
      el.paypalLinkBtn.href = paypalMeUrl;
    }

    el.payParticipantsList.innerHTML = '';
    reg.participants.forEach((p) => {
      const li = document.createElement('li');
      li.textContent = `${p.nome} ${p.cognome}`;
      el.payParticipantsList.appendChild(li);
    });

    el.whatsappHelpBtn.href = buildWhatsAppUrl('NOT_FOUND');
    el.whatsappFeesBtn.href = buildWhatsAppUrl('FEES_NOT_ALLOWED');
    hideVerifyAlerts();
  }

  function renderStep3() {
    const reg = state.registration;
    el.confirmedTotal.textContent = formatEur(reg.totalEur);
    el.confirmedCount.textContent = String(reg.participants.length);

    el.confirmedList.innerHTML = '';
    reg.participants.forEach((p) => {
      const li = document.createElement('li');
      const strong = document.createElement('strong');
      strong.textContent = `${p.nome} ${p.cognome}`;
      const mail = document.createElement('span');
      mail.textContent = p.email;
      li.appendChild(strong);
      li.appendChild(mail);
      el.confirmedList.appendChild(li);
    });
  }

  function hideVerifyAlerts() {
    el.errorFees.classList.add('hidden');
    el.errorNotFound.classList.add('hidden');
  }

  function showStep1Error(msg, focusInputId) {
    el.step1Error.textContent = msg;
    el.step1Error.classList.remove('hidden');
    if (focusInputId) {
      const inp = document.getElementById(focusInputId);
      if (inp) {
        inp.classList.add('input-invalid');
        inp.focus();
      }
    }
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

    const delaysMs = [0, 7000, 9000];
    const progressSteps = ['32%', '68%', '94%'];
    let lastResult = null;

    try {
      for (let attempt = 0; attempt < delaysMs.length; attempt += 1) {
        el.verifyProgressBar.style.width = progressSteps[attempt];
        if (delaysMs[attempt] > 0) {
          el.verifyProgressText.textContent = `Controllo pagamento in corso (tentativo ${attempt + 1}/${delaysMs.length})...`;
          await sleep(delaysMs[attempt]);
        } else {
          el.verifyProgressText.textContent = 'Verifica pagamento in corso...';
        }

        const res = await apiCall('verify', {
          groupId: state.registration.groupId,
          participants: state.registration.participants,
          paypalAccount: state.registration.paypalAccount,
        });
        lastResult = res;

        if (res && res.ok && res.status === 'CONFIRMED') {
          el.verifyProgressBar.style.width = '100%';
          showStep(3);
          return;
        }

        if (res && res.ok && res.status === 'FEES_NOT_ALLOWED') {
          const d = res.details || {};
          if (d.netAmount != null && d.feeAmount != null) {
            el.errorFeesDetail.textContent =
              `Abbiamo rilevato un pagamento con commissioni PayPal (${formatEur(d.feeAmount)} trattenuti, netto ricevuto ${formatEur(d.netAmount)} invece di ${formatEur(state.registration.totalEur)}). ` +
              `I pagamenti inviati come "Beni e Servizi" vengono rifiutati: sono validi solo i pagamenti "Amici e Familiari".`;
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
      if (lastResult && !lastResult.ok && lastResult.message) {
        el.errorNotFoundText.textContent = lastResult.message;
      }
      el.errorNotFound.classList.remove('hidden');
    } catch (_) {
      el.whatsappHelpBtn.href = buildWhatsAppUrl('NOT_FOUND');
      el.errorNotFound.classList.remove('hidden');
    } finally {
      el.verifyProgress.classList.add('hidden');
      el.verifyProgressBar.style.width = '28%';
      el.verifyBtn.disabled = false;
      el.retryVerifyBtn.disabled = false;
    }
  }

  // Event listeners
  el.qtyPlusBtn.addEventListener('click', addParticipant);
  el.addParticipantBtn.addEventListener('click', addParticipant);
  el.qtyMinusBtn.addEventListener('click', () => removeParticipant(state.participants.length - 1));

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearStep1Error();

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    const seen = new Set();
    const cleaned = [];

    for (let i = 0; i < state.participants.length; i += 1) {
      const p = state.participants[i];
      const nome = (p.nome || '').trim();
      const cognome = (p.cognome || '').trim();
      const email = (p.email || '').trim().toLowerCase();

      if (nome.length < 2) {
        showStep1Error(`Inserisci il nome per il Partecipante ${i + 1}.`, `nome-${i}`);
        return;
      }
      if (cognome.length < 2) {
        showStep1Error(`Inserisci il cognome per il Partecipante ${i + 1}.`, `cognome-${i}`);
        return;
      }
      if (!emailRegex.test(email)) {
        showStep1Error(`Inserisci un'email valida per ${nome} ${cognome}.`, `email-${i}`);
        return;
      }
      if (seen.has(email)) {
        showStep1Error(`L'email ${email} è inserita più volte.`, `email-${i}`);
        return;
      }
      seen.add(email);
      cleaned.push({ nome, cognome, email });
    }

    el.continueBtn.disabled = true;
    const labelSpan = el.continueBtn.querySelector('.btn-label');
    if (labelSpan) labelSpan.textContent = 'Preparazione pagamento...';

    try {
      const res = await apiCall('register', {
        participants: cleaned,
        previousGroupId: (state.registration && state.registration.groupId) || '',
      });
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
      if (labelSpan) labelSpan.textContent = 'Procedi al pagamento';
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
    el.copyCausaleBtn.classList.add('copied');
    el.copyCausaleLabel.textContent = 'Copiata!';
    setTimeout(() => {
      el.copyCausaleBtn.classList.remove('copied');
      el.copyCausaleLabel.textContent = 'Copia';
    }, 2000);
  });

  el.verifyBtn.addEventListener('click', runVerificationWithAutoRetry);
  el.retryVerifyBtn.addEventListener('click', runVerificationWithAutoRetry);
  el.backToStep1Btn.addEventListener('click', () => showStep(1));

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

  // Modal locandina
  function openPosterModal() {
    el.posterModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closePosterModal() {
    el.posterModal.classList.add('hidden');
    document.body.style.overflow = '';
  }

  el.openPosterBtn.addEventListener('click', openPosterModal);
  el.closePosterBtn.addEventListener('click', closePosterModal);
  el.posterModal.addEventListener('click', (e) => {
    if (e.target === el.posterModal) closePosterModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.posterModal.classList.contains('hidden')) {
      closePosterModal();
    }
  });

  // Inizializzazione
  loadState();
  renderParticipants();
  if (state.step === 2 && state.registration) {
    showStep(2, { skipScroll: true });
  } else if (state.step === 3 && state.registration) {
    showStep(3, { skipScroll: true });
  } else {
    showStep(1, { skipScroll: true });
  }
})();
