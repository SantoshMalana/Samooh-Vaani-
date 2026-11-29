/*
 * Samooh Vaani - screen
 * Draws the state the engine hands over, and passes taps and typed text back
 * as if they had been spoken. No money logic lives here.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
  const L = window.SVLedger, T = window.SVPhrases, store = window.SVStore;

  let engine = null;
  let running = false;
  let phase = 'idle';
  let soft = false;   // touch controls opened after two failed tries
  let hard = null;    // a speech problem that voice cannot recover from
  let listening = null; // which kind of answer the app is waiting for
  let wakeLock = null;

  const speech = new window.SVSpeech.Speech({
    onPhase(p) { phase = p; drawPhase(); },
    onHard(code) { hard = code; drawBanners(); drawFallback(); },
    onVoices() { drawBanners(); },
    onListening(context) { listening = context; drawHint(); },
  });

  const io = {
    speak(p, o) { $('appLine').textContent = o && o.hidden ? '…' : p.show; return speech.speak(p.say, o); },
    listen(context) { return speech.listen(context); },
    render(s) { render(s); },
    heard(text) { $('heard').textContent = text ? 'आपने कहा: ' + text : ''; },
    setFallback(on) { soft = on; drawFallback(); },
    cancel() { speech.cancel(); },
    voiceOk() { return speech.voiceOk(); },
  };

  // ---- running and pausing --------------------------------------------------
  function go() {
    if (running || engine.halted || engine.s.status === 'summary') return;
    running = true;
    speech.resetHard(); // a fresh tap retries the microphone
    keepAwake(true);
    const p = engine.s.status === 'home' ? engine.begin() : engine.resume();
    render(engine.s);
    p.catch((e) => console.error(e)).then(() => {
      running = false;
      phase = 'idle';
      listening = null;
      keepAwake(false);
      render(engine.s);
    });
  }
  function stop() { if (running) engine.pause(); }

  // Keep the phone screen on during a meeting, where the browser allows it.
  function keepAwake(on) {
    try {
      if (on && navigator.wakeLock && !wakeLock) {
        navigator.wakeLock.request('screen').then((lock) => { wakeLock = lock; }, () => {});
      } else if (!on && wakeLock) {
        wakeLock.release();
        wakeLock = null;
      }
    } catch (e) { /* a missing wake lock must never stop the meeting */ }
  }

  // Send text to the turn in progress. If the app is still speaking, wait for
  // the turn to open; if nothing is running, start the meeting first.
  function sendText(text) {
    text = String(text || '').trim();
    if (!text) return;
    if (speech.submitManual(text)) return;
    if (!running) go();
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (speech.submitManual(text) || tries > 80) clearInterval(timer);
    }, 150);
  }

  // ---- drawing ----------------------------------------------------------------
  function currentMember(s) {
    return s.reopenId ? s.members.find((m) => m.id === s.reopenId) : s.members[s.memberIndex];
  }

  function drawPhase() {
    const s = engine.s;
    const label = { speaking: 'बोल रही हूँ', listening: 'सुन रही हूँ', thinking: 'समझ रही हूँ' }[phase] || '';
    const paused = !running && s.status === 'meeting';
    $('phase').textContent = paused ? 'रुकी हुई है' : label;
    $('micHint').textContent = paused ? 'माइक दबाकर जारी रखें' : 'माइक दबाकर रोकें';
    $('newMeetingPaused').hidden = !paused;
    drawHint();
    ['micHome', 'micMeeting'].forEach((id) => {
      $(id).classList.toggle('listening', running && phase === 'listening');
      $(id).classList.toggle('speaking', running && phase === 'speaking');
    });
  }

  // A short example of what can be said right now, so nobody has to remember.
  const HINTS = {
    start: 'बोलिए: मीटिंग शुरू करो',
    entry: 'जैसे: बचत सौ, किस्त पाँच सौ · कुछ नहीं · नहीं आई',
    confirm: 'हाँ · या · नहीं, किस्त चार सौ',
    correct: 'जैसे: किस्त चार सौ',
    amount: 'सिर्फ़ रकम बोलिए, जैसे पाँच सौ',
    field: 'बचत · किस्त · नया लोन · जुर्माना',
    loanKind: 'नया लोन · या · किस्त',
    cash: 'गिनी हुई रकम बोलिए, जैसे दो हज़ार एक सौ',
    reason: 'कारण बोलिए · या · सुनीता की एंट्री बदलो',
    yesno: 'हाँ · या · नहीं',
    end: 'बोलिए: मीटिंग खत्म करो',
    name: 'अपना नाम बोलिए',
  };
  function drawHint() {
    $('sayHint').textContent = running && listening ? HINTS[listening] || '' : '';
  }

  function banner(text, kind) {
    const p = document.createElement('p');
    p.className = 'banner ' + (kind || 'warn');
    p.textContent = text;
    $('banners').appendChild(p);
  }

  function drawBanners() {
    if (!engine) return;
    $('banners').textContent = '';
    if (!store.available()) banner('फ़ोन की मेमोरी उपलब्ध नहीं है। रिकॉर्ड सेव नहीं होगा। · Storage is unavailable; records will not be saved.', 'bad');
    if (engine.halted) banner('दर्ज नहीं हो पाया। मीटिंग रोक दी गई है। · The record could not be saved, so the meeting has stopped.', 'bad');
    if (engine.s.demoMode || !speech.voiceOk()) {
      banner('डेमो मोड: इस डिवाइस में हिंदी आवाज़ नहीं है, इसलिए बातें सिर्फ़ स्क्रीन पर दिखेंगी। असली मीटिंग के लिए मान्य नहीं। · Demo mode: no Hindi voice on this device, so lines are shown, not spoken. Not valid for a real meeting.');
    }
    if (!speech.recognitionSupported() || hard === 'unsupported') banner('इस ब्राउज़र में आवाज़ पहचान नहीं है। Chrome खोलिए, या नीचे बटन से भरिए। · No speech recognition here. Open Chrome, or use the buttons below.');
    if (hard === 'network') banner('नेटवर्क नहीं है। बटन से भरिए। · No network: use the buttons.');
    if (hard === 'not-allowed') banner('माइक की अनुमति नहीं मिली। पते के पास ताले के निशान से माइक चालू कीजिए, फिर पेज दोबारा खोलिए। · Microphone blocked: allow it from the lock icon, then reload.');
    if (hard === 'no-microphone') banner('माइक नहीं मिला। बटन से भरिए। · No microphone found: use the buttons.');
  }

  function drawFallback() {
    if (!engine) return;
    const wanted = soft || !!hard || $('showPad').checked || !speech.recognitionSupported();
    $('fallback').hidden = !(wanted && engine.s.status !== 'summary');
  }

  function drawChips(s) {
    const box = $('chips');
    box.textContent = '';
    const cur = currentMember(s);
    s.members.forEach((m) => {
      const c = document.createElement('span');
      const status = s.attendance[m.id];
      c.className = 'chip' + (status ? ' ' + status : '') + (s.stage === 'members' && cur && cur.id === m.id ? ' current' : '');
      c.textContent = m.nameHindi + (status === 'present' ? ' ✓' : status === 'absent' ? ' ✗' : '');
      box.appendChild(c);
    });
  }

  function drawMeeting(s) {
    drawChips(s);
    const m = currentMember(s);
    const cashStage = ['cash', 'mismatch', 'closing'].includes(s.stage);
    if (s.stage === 'start' || s.stage === 'intro') {
      $('turnLabel').textContent = 'बोलिए';
      $('memberName').textContent = 'मीटिंग शुरू करो';
    } else if (cashStage) {
      $('turnLabel').textContent = 'हिसाब';
      $('memberName').textContent = s.stage === 'closing' ? 'मीटिंग खत्म करो' : 'पैसे गिनकर बताइए';
    } else {
      $('turnLabel').textContent = 'अभी बोल रही हैं';
      $('memberName').textContent = m ? m.nameHindi + ' जी' : '';
    }

    const d = s.draft;
    $('entryCard').hidden = !(d && m && !cashStage);
    if (d && m) {
      $('fSavings').textContent = fmt(d.savings);
      $('fRepayment').textContent = fmt(d.repayment);
      $('fNewLoan').textContent = fmt(d.newLoan);
      $('fFine').textContent = fmt(d.fine);
      $('fLoan').textContent = fmt(L.loanAfter(m, d));
    }

    $('cashCard').hidden = !cashStage;
    if (cashStage) {
      const t = L.totals(s);
      $('cOpening').textContent = fmt(s.group.openingCash);
      $('cReceived').textContent = fmt(t.received);
      $('cPaid').textContent = fmt(t.paidOut);
      $('cExpected').textContent = fmt(t.expected);
      $('cCountedRow').hidden = !s.cash;
      $('cDiffRow').hidden = !s.cash || s.cash.status === 'match';
      if (s.cash) {
        $('cCounted').textContent = fmt(s.cash.counted);
        $('cDiffLabel').textContent = s.cash.status === 'short' ? 'कम हैं' : 'ज़्यादा हैं';
        $('cDiff').textContent = fmt(Math.abs(s.cash.difference));
      }
    }
  }

  const ATTENDANCE = { present: 'आईं', absent: 'नहीं आईं' };
  const STAGE = { draft: 'पुष्टि से पहले', reopen: 'दोबारा खोलकर' };
  const time = (iso) => { try { return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };

  function drawSummary(s) {
    const table = $('summaryTable');
    table.textContent = '';
    const row = (cells, tag, cls) => {
      const tr = document.createElement('tr');
      if (cls) tr.className = cls;
      cells.forEach((c) => { const td = document.createElement(tag || 'td'); td.textContent = c; tr.appendChild(td); });
      table.appendChild(tr);
    };
    row(['सदस्य', 'हाज़िरी', 'बचत', 'किस्त', 'नया लोन', 'जुर्माना', 'लोन बाकी'], 'th');
    s.members.forEach((m) => {
      const e = s.entries[m.id] || L.emptyEntry();
      row([m.nameHindi, ATTENDANCE[s.attendance[m.id]] || 'बाकी', fmt(e.savings), fmt(e.repayment), fmt(e.newLoan), fmt(e.fine), fmt(L.loanAfter(m, s.entries[m.id]))]);
    });
    const t = L.totals(s);
    row(['कुल', '', fmt(t.savings), fmt(t.repayment), fmt(t.newLoan), fmt(t.fine), ''], 'td', 'total');

    const cash = $('summaryCash');
    cash.textContent = '';
    const line = (label, value, cls) => {
      const div = document.createElement('div');
      div.className = 'row' + (cls ? ' ' + cls : '');
      const a = document.createElement('span'), b = document.createElement('b');
      a.textContent = label; b.textContent = value;
      div.appendChild(a); div.appendChild(b);
      cash.appendChild(div);
    };
    line('शुरू में', fmt(s.group.openingCash));
    line('आज आया', fmt(t.received));
    line('लोन दिया', fmt(t.paidOut));
    line('डिब्बे में होने चाहिए', fmt(t.expected), 'total');
    if (s.cash) {
      line('गिने गए', fmt(s.cash.counted));
      if (s.cash.status === 'match') line('नतीजा', 'हिसाब मिल गया', 'good');
      else {
        line('नतीजा', fmt(Math.abs(s.cash.difference)) + (s.cash.status === 'short' ? ' कम' : ' ज़्यादा'), 'bad');
        line('कारण', s.cash.reason || 'नहीं बताया');
      }
    }
    if (s.demoMode) line('ध्यान दें', 'डेमो मोड में दर्ज', 'bad');

    const log = $('summaryCorrections');
    log.textContent = '';
    if (!s.corrections.length) {
      const li = document.createElement('li');
      li.textContent = 'कोई सुधार नहीं';
      log.appendChild(li);
    }
    s.corrections.forEach((c) => {
      const m = s.members.find((x) => x.id === c.memberId);
      const li = document.createElement('li');
      li.textContent = (m ? m.nameHindi : c.memberId) + ' · ' + T.FIELD[c.field] + ': ' + fmt(c.from) + ' → ' + fmt(c.to) +
        ' · ' + time(c.at) + ' · ' + (STAGE[c.stage] || c.stage);
      log.appendChild(li);
    });
  }

  function summaryText(s) {
    const t = L.totals(s);
    const lines = [s.group.nameRoman + ' (' + s.group.name + ')', 'Meeting ' + s.meetingId + ' · closed ' + (s.closedAt || ''), ''];
    s.members.forEach((m) => {
      const e = s.entries[m.id];
      const status = s.attendance[m.id] || 'pending';
      lines.push(m.name + ' [' + status + ']: savings ' + (e ? e.savings : 0) + ', repayment ' + (e ? e.repayment : 0) +
        ', new loan ' + (e ? e.newLoan : 0) + ', fine ' + (e ? e.fine : 0) + ', loan balance ' + L.loanAfter(m, e));
    });
    lines.push('', 'Totals: savings ' + t.savings + ', repayment ' + t.repayment + ', new loans ' + t.newLoan + ', fines ' + t.fine);
    lines.push('Cash: opening ' + s.group.openingCash + ', expected ' + t.expected + (s.cash ? ', counted ' + s.cash.counted : ''));
    if (s.cash) lines.push(s.cash.status === 'match' ? 'Cash check: MATCHED' :
      'Cash check: MISMATCH, ' + Math.abs(s.cash.difference) + (s.cash.status === 'short' ? ' short' : ' over') + '. Reason: ' + (s.cash.reason || 'none given'));
    lines.push('', 'Corrections: ' + (s.corrections.length || 'none'));
    s.corrections.forEach((c) => lines.push('- ' + c.memberId + ' ' + c.field + ': ' + c.from + ' -> ' + c.to + ' at ' + c.at + ' (' + c.stage + ')'));
    if (s.demoMode) lines.push('', 'NOTE: recorded in demo mode (readback shown as text, not spoken).');
    return lines.join('\n');
  }

  function render(s) {
    $('groupName').textContent = s.group.name;
    $('privateToggle').checked = !!s.privateMode;
    $('home').hidden = s.status !== 'home';
    $('meeting').hidden = s.status !== 'meeting';
    $('summary').hidden = s.status !== 'summary';
    if (s.status === 'home') $('homeCash').textContent = 'डिब्बे में ' + fmt(s.group.openingCash);
    if (s.status === 'meeting') drawMeeting(s);
    if (s.status === 'summary') drawSummary(s);
    drawPhase();
    drawBanners();
    drawFallback();
  }

  // ---- touch controls -----------------------------------------------------
  const WORD = { savings: 'bachat', repayment: 'kisht', newLoan: 'naya loan', fine: 'jurmana' };
  const pad = { field: null, values: {}, bare: '' };
  function resetPad() { pad.field = null; pad.values = {}; pad.bare = ''; drawPad(); }
  function drawPad() {
    document.querySelectorAll('[data-field]').forEach((b) => b.classList.toggle('on', b.dataset.field === pad.field));
    const parts = Object.keys(pad.values).filter((f) => pad.values[f]).map((f) => T.FIELD[f] + ' ' + pad.values[f]);
    if (pad.field && !pad.values[pad.field]) parts.push(T.FIELD[pad.field] + ' …');
    if (pad.bare) parts.push(pad.bare);
    $('composed').textContent = parts.join(', ');
  }
  function padText() {
    const parts = Object.keys(pad.values).filter((f) => pad.values[f]).map((f) => WORD[f] + ' ' + pad.values[f]);
    if (parts.length) return parts.join(' ');
    if (pad.field) return WORD[pad.field];
    return pad.bare;
  }

  // ---- wiring ---------------------------------------------------------------
  function wire() {
    $('micHome').onclick = go;
    $('micMeeting').onclick = () => (running ? stop() : go());
    $('privateToggle').onchange = (e) => engine.setPrivate(e.target.checked);
    $('showPad').onchange = drawFallback;

    document.querySelectorAll('[data-say]').forEach((b) => { b.onclick = () => sendText(b.dataset.say); });
    document.querySelectorAll('[data-field]').forEach((b) => { b.onclick = () => { pad.field = b.dataset.field; drawPad(); }; });
    document.querySelectorAll('[data-digit]').forEach((b) => {
      b.onclick = () => {
        if (pad.field) pad.values[pad.field] = ((pad.values[pad.field] || '') + b.dataset.digit).slice(0, 6);
        else pad.bare = (pad.bare + b.dataset.digit).slice(0, 6);
        drawPad();
      };
    });
    $('padClear').onclick = resetPad;
    $('padSend').onclick = () => { const text = padText(); resetPad(); sendText(text); };

    $('typeForm').onsubmit = (e) => {
      e.preventDefault();
      sendText($('typeInput').value);
      $('typeInput').value = '';
    };

    const fresh = () => {
      if (!window.confirm('सब मिटाकर नई मीटिंग शुरू करें?')) return;
      speech.cancel();
      store.clear();
      window.location.reload();
    };
    $('resetAll').onclick = fresh;
    $('newMeeting').onclick = fresh;
    $('newMeetingHome').onclick = fresh;
    $('newMeetingPaused').onclick = fresh;

    $('exportRecord').onclick = () => store.exportFile(engine.s);
    $('copySummary').onclick = () => {
      const text = summaryText(engine.s);
      const done = () => { $('copySummary').textContent = 'कॉपी हो गया ✓'; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => window.prompt('Copy:', text));
      else window.prompt('Copy:', text);
    };
  }

  function boot() {
    engine = new window.SVEngine.Meeting({ io, store, state: store.load() || undefined });
    wire();
    render(engine.s);
    // Useful when testing from the console.
    window.samoohVaani = { engine, speech, sendText };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
