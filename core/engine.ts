/*
 * Samooh Vaani - meeting engine
 * The state machine that runs one meeting. It never touches the microphone,
 * the speaker, the network or the screen directly: it is handed an `io` object
 * (see MeetingIO in types.ts) and, optionally, an `understand` function backed
 * by a language model.
 *
 * Core rule: nothing is saved until the member has heard it and said yes.
 * The language model may propose what was said; it can never save anything.
 */
import * as Parser from './parser';
import * as L from './ledger';
import { T } from './phrases';
import type { MeetingState, MeetingIO, MeetingStore, Member, ParseResult, Phrase, SpeakOptions, ListenResult, Understand, Entry, Field, Roster } from './types';

const PAUSED = { name: 'paused' };
const HALT = { name: 'halt' };
const FAIL_INTENTS = ['fail', 'unknown', 'disagree'];

function newState(now: number): MeetingState {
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

export interface MeetingDeps {
  io: MeetingIO;
  store: MeetingStore;
  now?: () => number;
  state?: MeetingState;
  understand?: Understand;
}

class Meeting {
  io: MeetingIO;
  store: MeetingStore;
  now: () => number;
  s: MeetingState;
  roster: Roster;
  understand?: Understand;
  paused = false;
  halted = false;
  fails = 0;
  problem = 'notHeard';
  /** Whether the last turn heard any words at all (it may still not have understood them). */
  heardWords = false;
  cashAsked = false;
  runPromise: Promise<void> | null = null;

  constructor(deps: MeetingDeps) {
    this.io = deps.io;
    this.store = deps.store;
    this.now = deps.now || (() => Date.now());
    this.s = deps.state || newState(this.now());
    this.roster = Parser.prepareRoster(this.s.members);
    this.understand = deps.understand;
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
  setPrivate(on: boolean) { this.s.privateMode = !!on; this.save(); }

  // ---- small helpers ------------------------------------------------------
  iso() { return new Date(this.now()).toISOString(); }
  byId(id: string | null): Member | null { return this.s.members.find((m) => m.id === id) || null; }
  check() { if (this.paused) throw PAUSED; }
  save() { const ok = this.store.save(this.s); this.io.render(this.s); return ok; }
  mustSave() { if (!this.save()) throw HALT; }
  fail() { this.fails += 1; if (this.fails >= 2) this.io.setFallback(true); }
  ok() { this.fails = 0; this.io.setFallback(false); }
  async say(phrase: Phrase, options?: SpeakOptions) { await this.io.speak(phrase, options || {}); this.check(); }
  async listen(context: string): Promise<ListenResult> { const r = await this.io.listen(context); this.check(); return r; }
  problemPhrase(): Phrase {
    // Words were heard but made no entry ("main Rekha baat kar rahi hoon"):
    // saying "I could not hear you" would be wrong and confusing.
    if (this.problem === 'notHeard' && this.heardWords) return T.notUnderstood();
    return ({ notHeard: T.notHeard(), again: T.again(), tooBig: T.tooBig(), cashFirst: T.cashFirst(), yesOrNo: T.yesOrNo() } as Record<string, Phrase>)[this.problem] || T.notHeard();
  }
  // A yes that saves or locks something must come from the rules: a clear
  // "haan", "sahi hai", "theek hai". The language model may read a sentence as
  // a yes, but that reading is only a guess, and a guess never saves.
  isYes(p: ParseResult) { return p.intent === 'yes' && p.source !== 'ai'; }

  // Choose the best alternative. If two complete alternatives give different
  // money, do not pick one: ask again. If the rules cannot make sense of the
  // sentence and a language model is available, ask it. Its answer is only a
  // proposal: it still goes through validation, readback and a spoken yes.
  async pick(r: { alternatives: string[] }, context: string): Promise<ParseResult> {
    const parsed = r.alternatives.map((t) => Parser.parse(t, this.roster));
    const first = parsed.find((p) => p.intent !== 'unknown') || parsed[0];
    const complete = (p: ParseResult) => (p.intent === 'entry' || p.intent === 'amount') && !p.missing.length &&
      !p.conflicts.length && !p.badAmount && p.loanUnclear === undefined;
    const sig = (p: ParseResult) => JSON.stringify([p.fields, p.unassigned]);
    if (complete(first) && parsed.some((p) => complete(p) && sig(p) !== sig(first))) {
      return Object.assign({}, first, { intent: 'disagree' as const });
    }
    if (this.understand && this.needsHelp(first, context)) {
      try {
        const ai = await this.understand(first.text || r.alternatives[0], context, this.s);
        this.check();
        if (ai && ai.intent !== 'unknown') return ai;
      } catch (e) {
        if (e === PAUSED) throw e; // any other failure: fall back to the rules
      }
    }
    return first;
  }

  // The rules are enough for clear sentences. Help is wanted when nothing was
  // understood, or an entry is incomplete or ambiguous.
  needsHelp(p: ParseResult, context: string): boolean {
    if (context === 'reason' || context === 'name') return false;
    if (!p.text.trim()) return false;
    if (p.intent === 'unknown') return true;
    if (p.intent === 'entry') {
      return p.missing.length > 0 || p.unassigned.length > 0 || p.conflicts.length > 0 || p.badAmount || p.loanUnclear !== undefined;
    }
    // Amounts inside a longer sentence with no field words ("sau diye aur paanch sau chukaye").
    if (p.intent === 'amount' && !p.pureAmount) return context !== 'amount' && context !== 'cash';
    return false;
  }

  // Speak a prompt, listen once, and return the parsed result. A balance
  // question is answered here and the same prompt is repeated, so it can
  // never disturb the step that was in progress.
  async hear(prompt: Phrase | null, context: string, options?: { free?: boolean }): Promise<ParseResult> {
    const free = options && options.free;
    for (;;) {
      if (prompt) await this.say(prompt);
      const r = await this.listen(context);
      this.heardWords = r.ok !== false && r.alternatives.some((t) => String(t || '').trim() !== '');
      if (r.ok === false) { this.fail(); return { intent: 'fail', error: r.error, text: '', memberId: null, fields: {}, missing: [], unassigned: [], conflicts: [], pureAmount: false, badAmount: false, words: new Set<string>() }; }
      const p = await this.pick(r, context);
      this.io.heard(p.text, p.source);
      if (p.intent === 'balance') { await this.answerBalance(p); continue; }
      if (p.intent === 'repeat' && prompt) continue; // "dobara": say the same line again
      if (!free && FAIL_INTENTS.includes(p.intent)) this.fail();
      return p;
    }
  }

  async answerBalance(p: ParseResult) {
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

  async collect(m: Member): Promise<'absent' | 'draft'> {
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
  async takeEntry(m: Member, p: ParseResult, base: Entry): Promise<Entry | 'absent' | null> {
    this.problem = 'notHeard';
    if (p.intent === 'absent') return 'absent';
    if (p.intent === 'nothing') return L.emptyEntry();
    if (p.intent === 'disagree') { this.problem = 'again'; return null; }
    if (p.intent === 'fail' || p.intent === 'unknown') return null;
    if (p.intent === 'end') { this.problem = 'cashFirst'; this.fail(); return null; }
    if (p.intent !== 'entry' && p.intent !== 'amount') { this.fail(); return null; }
    if (p.conflicts.length || p.badAmount) { this.problem = 'again'; this.fail(); return null; }

    const e: Entry = Object.assign({}, base, p.fields);
    const missing = p.missing.slice() as Field[];

    if (p.loanUnclear !== undefined) {
      const kind = await this.askLoanKind();
      if (!kind) { this.fail(); return null; }
      if (p.loanUnclear === null) missing.push(kind); else e[kind] = p.loanUnclear as number;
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
  async askAmount(field: Field): Promise<number | null> {
    const p = await this.hear(T.askField(field), 'amount');
    if (p.intent === 'amount' && p.unassigned.length === 1) return p.unassigned[0];
    if (p.intent === 'entry' && p.fields[field] !== undefined && !p.conflicts.length) return p.fields[field];
    return null;
  }

  async askWhich(amount: number): Promise<Field | null> {
    const p = await this.hear(T.askWhich(amount), 'field');
    if (p.intent !== 'entry') return null;
    if (p.missing.length) return p.missing[0] as Field;
    const named = Object.keys(p.fields) as Field[];
    if (named.length) return named[0];
    if (p.loanUnclear !== undefined) return 'newLoan';
    return null;
  }

  async askLoanKind(): Promise<'repayment' | 'newLoan' | null> {
    const p = await this.hear(T.askLoanKind(), 'loanKind');
    if (p.intent === 'entry') {
      if (p.missing.includes('repayment') || 'repayment' in p.fields) return 'repayment';
      if (p.missing.includes('newLoan') || 'newLoan' in p.fields || p.loanUnclear !== undefined) return 'newLoan';
    }
    if (p.words && p.words.has('naya')) return 'newLoan';
    return null;
  }

  async markAbsent(m: Member) {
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

  logCorrection(m: Member, d: { field: Field; from: number; to: number }, stage: 'draft' | 'reopen') {
    this.s.corrections.push({ memberId: m.id, field: d.field, from: d.from, to: d.to, at: this.iso(), stage });
  }

  draftEntry(): Entry {
    const d = this.s.draft!;
    return { savings: d.savings, repayment: d.repayment, newLoan: d.newLoan, fine: d.fine };
  }

  async confirm(m: Member) {
    const s = this.s;
    let lead: Phrase | null = null;
    for (;;) {
      const readback = T.readback(m, s.draft!, L.loanAfter(m, s.draft));
      const p = await this.hear(lead ? T.join(lead, readback) : readback, 'confirm');
      lead = null;
      if (this.isYes(p)) { this.ok(); await this.commit(m); return; }
      // A guessed yes, or words nobody could make sense of: the voice was heard,
      // so ask for a plain "haan" or "nahi" rather than "I could not hear you".
      // Both count as a failure, so the touch buttons open after two.
      if (p.intent === 'yes' || p.intent === 'unknown') {
        if (p.intent === 'yes') this.fail(); // "unknown" was already counted by hear()
        this.problem = 'yesOrNo'; lead = this.problemPhrase(); continue;
      }
      let change = p;
      if (p.intent === 'no') {
        this.ok();
        change = await this.hear(T.whatWrong(), 'correct');
      }
      const done = await this.applyChange(m, change);
      if (done === 'absent') return;
      // "Haan, bachat sau, kisht paanch sau": a yes that restates the same
      // amounts is a yes.
      const w = change.words || new Set<string>();
      const affirmed = change.source !== 'ai' && (w.has('haan') || w.has('sahi') || w.has('theek')) && !w.has('nahi') && !w.has('galat');
      if (done === 'same' && affirmed) { await this.commit(m); return; }
      if (!done) lead = this.problemPhrase();
    }
  }

  // A correction replaces values in the draft. It never adds to them.
  async applyChange(m: Member, p: ParseResult): Promise<boolean | 'absent' | 'same'> {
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

  async commit(m: Member) {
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

  async reopen(p: ParseResult) {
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
    const cash = s.cash!;
    const p = await this.hear(T.cashDiff(cash.difference), 'reason', { free: true });
    if (p.intent === 'fail') return;
    if (p.intent === 'reopen') return this.reopen(p);
    if (p.pureAmount) {
      this.ok();
      s.cash = Object.assign(L.cashResult(cash.expected, p.unassigned[0]), { reason: '' });
      if (s.cash.status === 'match') s.stage = 'closing';
      this.mustSave();
      if (s.cash.status === 'match') await this.say(T.cashMatch());
      return;
    }
    // A command or a bare yes/no is not a reason. The meeting stays open.
    const reason = p.text.trim();
    if (!reason || ['end', 'start', 'yes', 'no'].includes(p.intent)) { this.fail(); return; }
    // ok() waits for the yes: resetting the count here would let an unclear
    // confirmation repeat forever without the touch buttons ever opening.
    const yn = await this.hear(T.reasonConfirm(reason), 'yesno');
    if (this.isYes(yn)) {
      this.ok();
      cash.reason = reason;
      s.stage = 'closing';
      this.mustSave();
      await this.say(T.reasonSaved());
    } else if (yn.intent === 'yes') {
      this.fail(); // a yes guessed by the model
    }
  }

  // Closing locks the record for good, so it is asked once more and needs a
  // clear spoken yes, like every other step that writes something final.
  async stageClosing() {
    const s = this.s;
    const p = await this.hear(T.closing(), 'end');
    if (p.intent === 'reopen') return this.reopen(p);
    if (p.intent === 'end') {
      this.ok();
      const yn = await this.hear(T.endConfirm(), 'yesno');
      if (yn.intent === 'reopen') return this.reopen(yn);
      // "Haan, khatam karo" ends too, but only as a clear sentence: every word
      // known, no "nahi" or "mat". "Ruko, band karne se pehle..." does not.
      const w = yn.words || new Set<string>();
      const again = yn.intent === 'end' && yn.source !== 'ai' && yn.clear === true && !w.has('nahi') && !w.has('galat');
      if (!this.isYes(yn) && !again) {
        if (yn.intent === 'yes') this.fail(); // a yes guessed by the model
        return; // anything else keeps the meeting open
      }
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

export { Meeting, newState };
