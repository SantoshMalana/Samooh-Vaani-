/* Shared types for the meeting engine, the parser and the screen. */

export type Field = 'savings' | 'repayment' | 'newLoan' | 'fine';

export type Intent =
  | 'unknown' | 'fail' | 'disagree'
  | 'start' | 'end' | 'repeat'
  | 'entry' | 'amount' | 'nothing' | 'absent'
  | 'yes' | 'no'
  | 'balance' | 'reopen' | 'name';

/** What one utterance means. Produced by the rules, or proposed by the language model. */
export interface ParseResult {
  text: string;
  intent: Intent;
  memberId: string | null;
  /** Amounts that came with a field word, in whole rupees. */
  fields: Record<string, number>;
  /** Field words that came with no amount. */
  missing: string[];
  /** Amounts that came with no field word. */
  unassigned: number[];
  /** Fields that were given two different amounts. */
  conflicts: string[];
  /** "loan 500" with no sign of new-versus-repayment: the amount, or null if none was said. */
  loanUnclear?: number | null;
  pureAmount: boolean;
  badAmount: boolean;
  words: Set<string>;
  /** Rules only: every word was recognised (no unknown words, no amounts). A final step needs this. */
  clear?: boolean;
  source?: 'rules' | 'ai';
  error?: string;
}

export type Roster = { id: string; keys: string[] }[];

export interface Member {
  id: string;
  name: string;
  nameHindi: string;
  openingLoan: number;
  aliases: string[];
}

export interface Entry {
  savings: number;
  repayment: number;
  newLoan: number;
  fine: number;
  id?: string;
  at?: string;
}

export interface Draft extends Entry { memberId: string }

export interface Correction {
  memberId: string;
  field: Field;
  from: number;
  to: number;
  at: string;
  /** draft: changed before the member confirmed. reopen: a confirmed entry was reopened. */
  stage: 'draft' | 'reopen';
}

export interface CashCheck {
  expected: number;
  counted: number;
  difference: number;
  status: 'match' | 'short' | 'over';
  reason: string;
}

export interface MeetingState {
  version: 1;
  meetingId: string;
  status: 'home' | 'meeting' | 'summary';
  stage: 'start' | 'intro' | 'members' | 'cash' | 'mismatch' | 'closing';
  startAsked: boolean;
  memberIndex: number;
  reopenId: string | null;
  group: { name: string; nameRoman: string; openingCash: number };
  members: Member[];
  attendance: Record<string, 'present' | 'absent'>;
  entries: Record<string, Entry>;
  draft: Draft | null;
  corrections: Correction[];
  cash: CashCheck | null;
  privateMode: boolean;
  demoMode: boolean;
  startedAt: string | null;
  closedAt: string | null;
}

export interface Phrase { say: string; show: string }
export interface SpeakOptions { volume?: number; hidden?: boolean }

export type ListenResult =
  | { ok: true; alternatives: string[]; manual?: boolean }
  | { ok: false; error: string };

/** Everything the engine needs from the outside world. */
export interface MeetingIO {
  speak(phrase: Phrase, options: SpeakOptions): Promise<void>;
  listen(context: string): Promise<ListenResult>;
  render(state: MeetingState): void;
  heard(text: string, source?: 'rules' | 'ai'): void;
  setFallback(on: boolean): void;
  cancel(): void;
  voiceOk?(): boolean;
}

export interface MeetingStore { save(state: MeetingState): boolean }

/** Optional language-model helper. Returns null when it has nothing to add. */
export type Understand = (text: string, context: string, state: MeetingState) => Promise<ParseResult | null>;
