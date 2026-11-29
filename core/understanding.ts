/*
 * Samooh Vaani - language-model understanding (shared part)
 * The model is given a small set of tools and must call exactly one. This file
 * defines those tools and turns a tool call into the same ParseResult the rule
 * parser produces, after checking every value. Anything invalid is dropped,
 * so the model can never put an amount or a member into the meeting that
 * fails these checks, and it can never save anything by itself.
 */
import type { ParseResult, Intent } from './types';
import { MAX_AMOUNT } from './ledger';

export interface ToolDef {
  name: string;
  description: string;
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

const rupees = (what: string) => ({ type: 'integer', minimum: 0, maximum: MAX_AMOUNT, description: what + ', in whole rupees' });

export const TOOLS: ToolDef[] = [
  {
    name: 'record_amounts',
    description: 'The speaker states one or more payments, or corrects one. Include only the fields that were actually said.',
    parameters: { type: 'object', properties: {
      savings: rupees('Savings (bachat) paid today'),
      repayment: rupees('Loan repayment or instalment (kisht) paid today'),
      new_loan: rupees('A NEW loan given to the member today'),
      fine: rupees('Fine (jurmana) paid today'),
    } },
  },
  {
    name: 'say_amount',
    description: 'The speaker said only an amount with no field, for example the counted cash or the answer to "how much?".',
    parameters: { type: 'object', properties: { amount: { type: 'integer', minimum: 0, maximum: 10000000 } }, required: ['amount'] },
  },
  {
    name: 'confirm',
    description: 'The speaker agrees (yes: true) or disagrees (yes: false) with what was read back, without giving new amounts.',
    parameters: { type: 'object', properties: { yes: { type: 'boolean' } }, required: ['yes'] },
  },
  { name: 'nothing_paid', description: 'The member is present but pays nothing today.', parameters: { type: 'object', properties: {} } },
  { name: 'mark_absent', description: 'The member being called has not come to the meeting.', parameters: { type: 'object', properties: {} } },
  {
    name: 'ask_balance',
    description: 'Someone asks how much loan is still outstanding.',
    parameters: { type: 'object', properties: { member_id: { type: 'string', description: 'The member asked about, if named' } } },
  },
  {
    name: 'reopen_entry',
    description: 'The speaker asks to change the already-confirmed entry of a named member.',
    parameters: { type: 'object', properties: { member_id: { type: 'string' } }, required: ['member_id'] },
  },
  { name: 'start_meeting', description: 'The speaker asks to start the meeting.', parameters: { type: 'object', properties: {} } },
  { name: 'end_meeting', description: 'The speaker asks to finish or close the meeting.', parameters: { type: 'object', properties: {} } },
  { name: 'repeat', description: 'The speaker asks to hear the last line again.', parameters: { type: 'object', properties: {} } },
  { name: 'not_understood', description: 'The words are unclear, unrelated, or you are not sure. Prefer this to guessing.', parameters: { type: 'object', properties: {} } },
];

const FIELD_MAP: Record<string, string> = { savings: 'savings', repayment: 'repayment', new_loan: 'newLoan', fine: 'fine' };

const isAmount = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

/** Convert a tool call into a ParseResult, or null when it is invalid or says "not understood". */
export function fromToolCall(name: string, args: Record<string, unknown> | null | undefined, memberIds: string[], text: string): ParseResult | null {
  const a = args || {};
  const base = (intent: Intent): ParseResult => ({
    text, intent, memberId: null, fields: {}, missing: [], unassigned: [], conflicts: [],
    pureAmount: false, badAmount: false, words: new Set<string>(), source: 'ai',
  });
  const member = typeof a.member_id === 'string' && memberIds.includes(a.member_id) ? a.member_id : null;

  switch (name) {
    case 'record_amounts': {
      const r = base('entry');
      for (const key of Object.keys(FIELD_MAP)) {
        if (a[key] === undefined || a[key] === null) continue;
        if (!isAmount(a[key], MAX_AMOUNT)) return null; // one bad value spoils the whole proposal
        r.fields[FIELD_MAP[key]] = a[key] as number;
      }
      return Object.keys(r.fields).length ? r : null;
    }
    case 'say_amount': {
      if (!isAmount(a.amount, 10000000)) return null;
      const r = base('amount');
      r.unassigned = [a.amount];
      r.pureAmount = true;
      return r;
    }
    case 'confirm': {
      if (typeof a.yes !== 'boolean') return null;
      const r = base(a.yes ? 'yes' : 'no');
      r.words.add(a.yes ? 'haan' : 'nahi');
      return r;
    }
    case 'nothing_paid': return base('nothing');
    case 'mark_absent': return base('absent');
    case 'ask_balance': { const r = base('balance'); r.memberId = member; return r; }
    case 'reopen_entry': { if (!member) return null; const r = base('reopen'); r.memberId = member; return r; }
    case 'start_meeting': return base('start');
    case 'end_meeting': return base('end');
    case 'repeat': return base('repeat');
    default: return null;
  }
}

/** What the app is waiting for in each listening context, explained to the model. */
export const CONTEXT_HELP: Record<string, string> = {
  start: 'The meeting has not started. The leader should ask to start it.',
  entry: 'A member has just been called and should say what she pays today, or that she pays nothing, or the leader says she is absent.',
  confirm: 'The app has just read an entry back and asked "is this right?". Expect yes, no, or a correction with a field and amount.',
  correct: 'The member said the entry was wrong and was asked what is wrong. Expect a field and its correct amount.',
  amount: 'The app asked "how much?" for one field. Expect just an amount.',
  field: 'The app asked what an amount was for. If the speaker names a field and repeats the amount, use record_amounts; otherwise call not_understood.',
  loanKind: 'The app asked whether an amount is a new loan or a repayment.',
  cash: 'All members are done. The leader should say the counted cash in the box, as one amount.',
  yesno: 'The app asked a yes-or-no question: a reason read back, or whether to close the meeting. Expect yes or no.',
  end: 'The cash check is finished. The leader should ask to end the meeting.',
};
