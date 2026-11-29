/*
 * Understanding natural speech with a language model.
 * The rule parser handles clear sentences in the browser. This is called only
 * for the sentences it cannot handle, such as
 *   "Sunita ne aaj sau rupaye jama kiye aur paanch sau chukaye"
 * The model picks one tool; fromToolCall() checks every value. The result is a
 * proposal that the app reads back and the member must confirm aloud.
 */
import { z } from 'zod';
import { chooseTool } from './llm';
import { TOOLS, fromToolCall, CONTEXT_HELP } from '../core/understanding';
import type { ParseResult } from '../core/types';

export const UnderstandRequest = z.object({
  text: z.string().min(1).max(500),
  context: z.string().max(40),
  members: z.array(z.object({ id: z.string().max(40), name: z.string().max(60), nameHindi: z.string().max(60) })).max(40),
  current: z.object({
    memberId: z.string().max(40),
    loanDue: z.number(),
    draft: z.record(z.string(), z.number()).nullable().optional(),
  }).nullable().optional(),
});
export type UnderstandRequest = z.infer<typeof UnderstandRequest>;

function systemPrompt(req: UnderstandRequest): string {
  const lines = [
    'You help a voice app that records the money at a meeting of a women\'s self-help group in rural India.',
    'You are given one transcribed sentence, spoken in Hindi (Devanagari or Roman letters), often with a Bihar or Uttar Pradesh accent and some English words.',
    'Call exactly ONE tool that says what the speaker meant.',
    '',
    'Rules:',
    '- Never invent an amount. Use only numbers the speaker said. If you are not sure, call not_understood.',
    '- Amounts are whole rupees. Hindi number words: sau=100, hazaar=1000, dedh=1.5x, dhai=2.5x, sava=+1/4, saadhe=+1/2, paune=-1/4 (for example "saadhe teen sau" = 350).',
    '- If the speaker adds to an earlier amount ("do sau aur") and the earlier amount is not in this sentence or in the entry below, call not_understood.',
    '- bachat/jama = savings. kisht/EMI/chukana = repayment. "naya loan", "loan chahiye", "loan diya" = new loan. jurmana/fine = fine.',
    '- A bare "loan <amount>" with no sign of new or repayment: call not_understood.',
    '',
    'What the app is waiting for right now: ' + (CONTEXT_HELP[req.context] || 'Unknown.'),
    '',
    'Members (id: name): ' + req.members.map((m) => m.id + ': ' + m.name + ' / ' + m.nameHindi).join('; '),
  ];
  if (req.current) {
    lines.push('Member whose turn it is: ' + req.current.memberId + ' (loan outstanding before today: ' + req.current.loanDue + ' rupees).');
    if (req.current.draft) lines.push('Entry just read back to her: ' + JSON.stringify(req.current.draft) + '. A correction should name only the field that changes.');
  }
  return lines.join('\n');
}

/** Returns a checked proposal, or null when the model did not understand. */
export async function understand(req: UnderstandRequest): Promise<Omit<ParseResult, 'words'> | null> {
  const call = await chooseTool(systemPrompt(req), req.text, TOOLS);
  if (!call) return null;
  const result = fromToolCall(call.name, call.args, req.members.map((m) => m.id), req.text);
  if (!result) return null;
  const { words, ...wire } = result; // a Set does not survive JSON; the browser rebuilds it
  return wire;
}
