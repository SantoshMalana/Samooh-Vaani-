/*
 * Samooh Vaani - meeting engine
 * The state machine that runs one meeting. It never touches the microphone,
 * the speaker or the screen directly: it is handed an `io` object with
 *   speak(phrase, options)  -> Promise, resolves when the line has been said
 *   listen(context)         -> Promise<{ ok, alternatives } | { ok:false, error }>
 *   render(state)           -> redraw the screen
 *   setFallback(on)         -> show or hide the touch controls
 *   heard(text)             -> show what was understood
 *   cancel()                -> stop speaking and listening now
 *   voiceOk()               -> false when no Hindi voice exists
 * Core rule: nothing is saved until the member has heard it and said yes.
 */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(
    node ? require('./parser.js') : root.SVParser,
    node ? require('./ledger.js') : root.SVLedger,
    node ? require('./phrases.js') : root.SVPhrases
  );
  if (node) module.exports = api; else root.SVEngine = api;
})(typeof self !== 'undefined' ? self : this, function (Parser, L, T) {
  'use strict';

  const PAUSED = { name: 'paused' };
  const HALT = { name: 'halt' };
  const FAIL_INTENTS = ['fail', 'unknown', 'disagree'];

  function newState(now) {
    return {
      version: 1,
      meetingId: 'm-' + now,
      status: 'home',            // home | meeting | summary
      stage: 'start',            // start | intro | members | cash | mismatch | closing
      startAsked: false,
      memberIndex: 0,
      reopenId: null,
      group: { name: 'दुर्गा महिला समूह', nameRoman: 'Durga Mahila Samooh', openingCash: 2000 },
      members: [
        { id: 'sunita', name: 'Sunita', nameHindi: 'सुनीता', openingLoan: 5000, aliases: ['sunita', 'suneeta', 'सुनीता'] },
        { id: 'rekha', name: 'Rekha', nameHindi: 'रेखा', openingLoan: 2000, aliases: ['rekha', 'रेखा'] },
        { id: 'meena', name: 'Meena', nameHindi: 'मीना', openingLoan: 0, aliases: ['meena', 'mina', 'मीना'] },
        { id: 'pushpa', name: 'Pushpa', nameHindi: 'पुष्पा', openingLoan: 3500, aliases: ['pushpa', 'puspa', 'पुष्पा'] },
        { id: 'kamla', name: 'Kamla', nameHindi: 'कमला', openingLoan: 0, aliases: ['kamla', 'kamala', 'कमला'] },
      ],
      attendance: {},            // memberId -> present | absent (missing = pending)
      entries: {},               // memberId -> confirmed entry
      draft: null,               // the unconfirmed entry for the current member
      corrections: [],
      cash: null,
      privateMode: false,
      demoMode: false,
      startedAt: null,
      closedAt: null,
    };
  }

  class Meeting {
    constructor(deps) {
      this.io = deps.io;
      this.store = deps.store;
      this.now = deps.now || (() => Date.now());
      this.s = deps.state || newState(this.now());
      this.roster = Parser.prepareRoster(this.s.members);
      this.paused = false;
      this.halted = false;
      this.fails = 0;
      this.problem = 'notHeard';
      this.cashAsked = false;
      this.runPromise = null;
    }

    // ---- public controls ----------------------------------------------------
    begin() {
      const s = this.s;
      if (s.status === 'home') {
        s.status = 'meeting';
        s.stage = 'start';
        s.demoMode = this.io.voiceOk ? !this.io.voiceOk() : false;
        this.save();
      }
      return this.start();
    }
    start() {
      this.paused = false;
      this.runPromise = this.run();
      return this.runPromise;
    }
    async pause() {
      this.paused = true;
      this.io.cancel();
      if (this.runPromise) await this.runPromise;
      this.io.render(this.s);
    }
    async resume() {
      if (this.runPromise) await this.runPromise;
      return this.start();
    }
    setPrivate(on) { this.s.privateMode = !!on; this.save(); }

    // ---- small helpers ------------------------------------------------------
    iso() { return new Date(this.now()).toISOString(); }
    byId(id) { return this.s.members.find((m) => m.id === id) || null; }
    check() { if (this.paused) throw PAUSED; }
    save() { const ok = this.store.save(this.s); this.io.render(this.s); return ok; }
    mustSave() { if (!this.save()) throw HALT; }
    fail() { this.fails += 1; if (this.fails >= 2) this.io.setFallback(true); }
    ok() { this.fails = 0; this.io.setFallback(false); }
    async say(phrase, options) { await this.io.speak(phrase, options || {}); this.check(); }
    async listen(context) { const r = await this.io.listen(context); this.check(); return r; }
    problemPhrase() {
      return { notHeard: T.notHeard(), again: T.again(), tooBig: T.tooBig(), cashFirst: T.cashFirst() }[this.problem] || T.notHeard();
    }

    // Choose the best alternative. If two complete alternatives give different
    // money, do not pick one: ask again.
    pick(r) {
      const parsed = r.alternatives.map((t) => Parser.parse(t, this.roster));
      const first = parsed.find((p) => p.intent !== 'unknown') || parsed[0];
      const complete = (p) => (p.intent === 'entry' || p.intent === 'amount') && !p.missing.length &&
        !p.conflicts.length && !p.badAmount && p.loanUnclear === undefined;
      const sig = (p) => JSON.stringify([p.fields, p.unassigned]);
      if (complete(first) && parsed.some((p) => complete(p) && sig(p) !== sig(first))) {
        return Object.assign({}, first, { intent: 'disagree' });
      }
      return first;
    }

    // Speak a prompt, listen once, and return the parsed result. A balance
    // question is answered here and the same prompt is repeated, so it can
    // never disturb the step that was in progress.
    async hear(prompt, context, options) {
      const free = options && options.free;
      for (;;) {
        if (prompt) await this.say(prompt);
        const r = await this.listen(context);
        if (!r.ok) { this.fail(); return { intent: 'fail', error: r.error, text: '', fields: {}, missing: [], unassigned: [], conflicts: [], words: new Set() }; }
        const p = this.pick(r);
        this.io.heard(p.text);
        if (p.intent === 'balance') { await this.answerBalance(p); continue; }
        if (p.intent === 'repeat' && prompt) continue; // "dobara": say the same line again
        if (!free && FAIL_INTENTS.includes(p.intent)) this.fail();
        return p;
      }
    }

    async answerBalance(p) {
      let m = this.byId(p.memberId);
      if (!m) {
        await this.say(T.askName());
        const r = await this.listen('name');
        if (r.ok) {
          for (const alt of r.alternatives) {
            const q = Parser.parse(alt, this.roster);
            if (q.memberId) { m = this.byId(q.memberId); break; }
          }
        }
      }
      if (!m) return;
      const amount = L.loanAfter(m, this.s.entries[m.id]);
      if (this.s.privateMode) {
        await this.say(T.privateHint());
        await this.say(T.balance(m, amount), { volume: 0.15, hidden: true });
      } else {
        await this.say(T.balance(m, amount));
      }
    }

    // ---- main loop ----------------------------------------------------------
    async run() {
      try {
        while (this.s.status === 'meeting') {
          const stage = this.s.stage;
          if (stage === 'start') await this.stageStart();
          else if (stage === 'intro') await this.stageIntro();
          else if (stage === 'members') await this.stageMembers();
          else if (stage === 'cash') await this.stageCash();
          else if (stage === 'mismatch') await this.stageMismatch();
          else if (stage === 'closing') await this.stageClosing();
          else throw new Error('unknown stage ' + stage);
        }
      } catch (e) {
        if (e === HALT) {
          this.halted = true;
          try { await this.io.speak(T.saveFailed(), {}); } catch (_) { /* nothing more to do */ }
        } else if (e !== PAUSED) {
          throw e;
        }
      } finally {
        this.io.render(this.s);
      }
    }

    async stageStart() {
      const s = this.s;
      const p = await this.hear(s.startAsked ? T.sayStart() : null, 'start');
      s.startAsked = true;
      if (p.intent === 'start') {
        this.ok();
        s.stage = 'intro';
        s.startedAt = this.iso();
        this.mustSave();
      } else if (!FAIL_INTENTS.includes(p.intent)) {
        this.fail();
      }
    }

    async stageIntro() {
      const s = this.s;
      await this.say(T.intro(s.group.openingCash));
      s.stage = 'members';
      s.memberIndex = 0;
      this.mustSave();
    }

    async stageMembers() {
      const s = this.s;
      const m = s.reopenId ? this.byId(s.reopenId) : s.members[s.memberIndex];
      if (!m) { s.stage = 'cash'; this.cashAsked = false; this.mustSave(); return; }
      this.io.render(s);
      if (!(s.draft && s.draft.memberId === m.id)) {
        s.draft = null;
        const got = await this.collect(m);
        if (got === 'absent') return;
      }
      // After a refresh we arrive here with a stored draft: it is read back
      // again and needs a fresh yes.
      await this.confirm(m);
    }

    // Move on from the current member. Called together with the save, so a
    // confirmed entry and the pointer to the next member are stored as one.
    advance() {
      const s = this.s;
      if (s.reopenId) { s.reopenId = null; s.stage = 'cash'; s.cash = null; this.cashAsked = false; }
      else s.memberIndex += 1;
    }

    async collect(m) {
      const s = this.s;
      let prompt = T.call(m);
      for (;;) {
        const p = await this.hear(prompt, 'entry');
        const out = await this.takeEntry(m, p, L.emptyEntry());
        if (out === 'absent') { await this.markAbsent(m); return 'absent'; }
        if (out) {
          this.ok();
          s.draft = Object.assign({ memberId: m.id }, out);
          this.mustSave();
          return 'draft';
        }
        prompt = this.problemPhrase();
      }
    }

    // Turn a parsed utterance into a complete, valid entry.
    // Returns the entry, 'absent', or null when it could not be understood.
    async takeEntry(m, p, base) {
      this.problem = 'notHeard';
      if (p.intent === 'absent') return 'absent';
      if (p.intent === 'nothing') return L.emptyEntry();
      if (p.intent === 'disagree') { this.problem = 'again'; return null; }
      if (p.intent === 'fail' || p.intent === 'unknown') return null;
      if (p.intent === 'end') { this.problem = 'cashFirst'; this.fail(); return null; }
      if (p.intent !== 'entry' && p.intent !== 'amount') { this.fail(); return null; }
      if (p.conflicts.length || p.badAmount) { this.problem = 'again'; this.fail(); return null; }

      const e = Object.assign({}, base, p.fields);
      const missing = p.missing.slice();

      if (p.loanUnclear !== undefined) {
        const kind = await this.askLoanKind();
        if (!kind) { this.fail(); return null; }
        if (p.loanUnclear === null) missing.push(kind); else e[kind] = p.loanUnclear;
      }
      for (const f of missing) {
        const v = await this.askAmount(f);
        if (v === null) { this.fail(); return null; }
        e[f] = v;
      }
      for (const a of p.unassigned) {
        const f = await this.askWhich(a);
        if (!f) { this.fail(); return null; }
        e[f] = a;
      }
      if (L.validate(m, e).length) { this.problem = 'tooBig'; this.fail(); return null; }
      return e;
    }

    // "Kisht kitni?" A bare amount is accepted here and nowhere else.
    async askAmount(field) {
      const p = await this.hear(T.askField(field), 'amount');
      if (p.intent === 'amount' && p.unassigned.length === 1) return p.unassigned[0];
      if (p.intent === 'entry' && p.fields[field] !== undefined && !p.conflicts.length) return p.fields[field];
      return null;
    }

    async askWhich(amount) {
      const p = await this.hear(T.askWhich(amount), 'field');
      if (p.intent !== 'entry') return null;
      if (p.missing.length) return p.missing[0];
      const named = Object.keys(p.fields);
      if (named.length) return named[0];
      if (p.loanUnclear !== undefined) return 'newLoan';
      return null;
    }

    async askLoanKind() {
      const p = await this.hear(T.askLoanKind(), 'loanKind');
      if (p.intent === 'entry') {
        if (p.missing.includes('repayment') || 'repayment' in p.fields) return 'repayment';
        if (p.missing.includes('newLoan') || 'newLoan' in p.fields || p.loanUnclear !== undefined) return 'newLoan';
      }
      if (p.words && p.words.has('naya')) return 'newLoan';
      return null;
    }

    async markAbsent(m) {
      const s = this.s;
      const old = s.entries[m.id];
      if (old) {
        L.diffEntries(old, L.emptyEntry()).forEach((d) => this.logCorrection(m, d, 'reopen'));
        delete s.entries[m.id];
      }
      s.attendance[m.id] = 'absent';
      s.draft = null;
      this.advance();
      this.mustSave();
      this.ok();
      await this.say(T.absentSaved(m));
    }

    logCorrection(m, d, stage) {
      this.s.corrections.push({ memberId: m.id, field: d.field, from: d.from, to: d.to, at: this.iso(), stage });
    }

    draftEntry() {
      const d = this.s.draft;
      return { savings: d.savings, repayment: d.repayment, newLoan: d.newLoan, fine: d.fine };
    }

    async confirm(m) {
      const s = this.s;
      let lead = null;
      for (;;) {
        const readback = T.readback(m, s.draft, L.loanAfter(m, s.draft));
        const p = await this.hear(lead ? T.join(lead, readback) : readback, 'confirm');
        lead = null;
        if (p.intent === 'yes') { this.ok(); await this.commit(m); return; }
        let change = p;
        if (p.intent === 'no') {
          this.ok();
          change = await this.hear(T.whatWrong(), 'correct');
        }
        const done = await this.applyChange(m, change);
        if (done === 'absent') return;
        // "Haan, bachat sau, kisht paanch sau": a yes that restates the same
        // amounts is a yes.
        const w = change.words || new Set();
        const affirmed = (w.has('haan') || w.has('sahi') || w.has('theek')) && !w.has('nahi') && !w.has('galat');
        if (done === 'same' && affirmed) { await this.commit(m); return; }
        if (!done) lead = this.problemPhrase();
      }
    }

    // A correction replaces values in the draft. It never adds to them.
    async applyChange(m, p) {
      const s = this.s;
      const before = this.draftEntry();
      const out = await this.takeEntry(m, p, before);
      if (out === 'absent') { await this.markAbsent(m); return 'absent'; }
      if (!out) return false;
      const changes = L.diffEntries(before, out);
      changes.forEach((d) => this.logCorrection(m, d, 'draft'));
      s.draft = Object.assign({ memberId: m.id }, out);
      this.mustSave();
      this.ok();
      return changes.length ? true : 'same';
    }

    async commit(m) {
      const s = this.s;
      const entry = this.draftEntry();
      const old = s.entries[m.id];
      if (old) L.diffEntries(old, entry).forEach((d) => this.logCorrection(m, d, 'reopen'));
      entry.id = 'e-' + this.now() + '-' + m.id;
      entry.at = this.iso();
      s.entries[m.id] = entry;
      s.attendance[m.id] = 'present';
      s.draft = null;
      this.advance();
      // The write must succeed before the app says the entry is recorded.
      this.mustSave();
      await this.say(T.saved());
    }

    async reopen(p) {
      const s = this.s;
      const m = this.byId(p.memberId);
      if (!m) { this.fail(); return; }
      this.ok();
      s.reopenId = m.id;
      s.draft = null;
      s.stage = 'members';
      this.mustSave();
      await this.say(T.reopen(m));
    }

    async stageCash() {
      const s = this.s;
      const t = L.totals(s);
      const p = await this.hear(this.cashAsked ? T.cashAskShort(t) : T.cashAsk(t), 'cash');
      this.cashAsked = true;
      if (p.intent === 'reopen') return this.reopen(p);
      if (p.pureAmount) {
        this.ok();
        s.cash = Object.assign(L.cashResult(t.expected, p.unassigned[0]), { reason: '' });
        s.stage = s.cash.status === 'match' ? 'closing' : 'mismatch';
        this.mustSave();
        if (s.cash.status === 'match') await this.say(T.cashMatch());
        return;
      }
      if (!FAIL_INTENTS.includes(p.intent)) this.fail();
    }

    // The meeting stays open until the cash matches on a recount, an entry is
    // corrected, or a reason has been spoken, read back and confirmed.
    // An explained difference is still recorded as a shortage or surplus.
    async stageMismatch() {
      const s = this.s;
      const p = await this.hear(T.cashDiff(s.cash.difference), 'reason', { free: true });
      if (p.intent === 'fail') return;
      if (p.intent === 'reopen') return this.reopen(p);
      if (p.pureAmount) {
        this.ok();
        s.cash = Object.assign(L.cashResult(s.cash.expected, p.unassigned[0]), { reason: '' });
        if (s.cash.status === 'match') s.stage = 'closing';
        this.mustSave();
        if (s.cash.status === 'match') await this.say(T.cashMatch());
        return;
      }
      // A command or a bare yes/no is not a reason. The meeting stays open.
      const reason = p.text.trim();
      if (!reason || ['end', 'start', 'yes', 'no'].includes(p.intent)) { this.fail(); return; }
      this.ok();
      const yn = await this.hear(T.reasonConfirm(reason), 'yesno');
      if (yn.intent === 'yes') {
        this.ok();
        s.cash.reason = reason;
        s.stage = 'closing';
        this.mustSave();
        await this.say(T.reasonSaved());
      }
    }

    async stageClosing() {
      const s = this.s;
      const p = await this.hear(T.closing(), 'end');
      if (p.intent === 'reopen') return this.reopen(p);
      if (p.intent === 'end') {
        this.ok();
        s.status = 'summary';
        s.closedAt = this.iso();
        this.mustSave();
        await this.say(T.ended());
        return;
      }
      if (!FAIL_INTENTS.includes(p.intent)) this.fail();
    }
  }

  return { Meeting, newState };
});
