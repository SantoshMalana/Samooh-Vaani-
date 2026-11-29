/*
 * Cleaning a transcript before the app sees it.
 * Whisper never returns "nothing". Given silence, a hum or a beep it invents
 * words, and measured on Groq it has invented "झाल", "पीड़ पीड़",
 * "सब्सक्राइब देखेंगे" and, worst of all, our own vocabulary prompt with
 * high confidence. An invented "हाँ" must never reach a confirmation, so:
 *   - the prompt holds no yes, no or command words at all, only the field
 *     words Whisper misspells, so an echo of it can never be a yes;
 *   - an echo of the prompt is dropped;
 *   - known invented phrases are cut out, keeping any real words around them.
 * What is left is then parsed by the same strict rules as everything else.
 */
import { parse } from '../core/parser';

/**
 * Field words Whisper should spell consistently. No amounts, so it cannot
 * suggest a number; no हाँ, नहीं or commands, so an echo cannot confirm or end anything.
 */
export const VOCABULARY = 'बचत, किस्त, जुर्माना, नया लोन, रुपये।';

const squash = (s: string) => s.normalize('NFC').replace(/[\s,.!?।|"'-]+/g, '');
const PROMPT_TERMS = VOCABULARY.replace(/।/g, '').split(',').map((t) => squash(t)).filter(Boolean);

// Phrases Whisper is known to produce from noise, taken from its training data
// (video endings). Nobody says them while paying savings at a meeting.
const KNOWN_INVENTIONS = /सब्सक्राइब|subscribe|चैनल|channel|thanks? (you )?for watching|देखने के लिए धन्यवाद|लाइक कर|वीडियो|video|amara\.org|subtitles? by|उपशीर्षक/i;

/** Distinct prompt terms that appear in the text. */
export function promptTermsIn(text: string): number {
  const t = squash(text);
  return PROMPT_TERMS.filter((p) => t.includes(p)).length;
}

/** What is left of the text once every prompt term is taken out. */
function withoutPromptTerms(text: string): string {
  let t = squash(text);
  for (const p of PROMPT_TERMS.slice().sort((a, b) => b.length - a.length)) t = t.split(p).join('');
  return t;
}

/** An echo of the prompt: three or more of its terms, nothing else, and no amount. */
function isPromptEcho(text: string): boolean {
  if (promptTermsIn(text) < 3 || withoutPromptTerms(text).length > 1) return false;
  const p = parse(text);
  return !(Object.keys(p.fields).length > 0 || p.unassigned.length > 0 || /[0-9०-९]/.test(text));
}

/**
 * Remove invented pieces and keep the rest. Pieces are split at sentence and
 * clause marks, so "बचत सौ रुपये। Thank you for watching." keeps the entry.
 * A prompt echo empties the whole text.
 */
export function clean(text: string): string {
  // Split only where a mark is followed by a space, so "1,500" stays one amount.
  const pieces = String(text || '').split(/(?<=[।.!?,])\s+/).map((p) => p.trim()).filter(Boolean);
  const kept = pieces.filter((p) => !KNOWN_INVENTIONS.test(p)).join(' ').replace(/\s+/g, ' ').trim();
  return isPromptEcho(kept) ? '' : kept;
}

/** True when nothing real is left of the text: it was entirely invented. */
export function isInvented(text: string): boolean {
  return String(text || '').trim() !== '' && clean(text) === '';
}

export interface WhisperSegment { text?: string; no_speech_prob?: number; avg_logprob?: number }

/**
 * Build the transcript from Whisper's verbose answer. A segment Whisper itself
 * rates as probably not speech is left out, as is any invented piece.
 */
export function fromWhisper(data: { text?: string; segments?: WhisperSegment[] }): string {
  const segments = Array.isArray(data.segments) ? data.segments : null;
  const text = segments
    ? segments
      .filter((s) => !(typeof s.no_speech_prob === 'number' && s.no_speech_prob > 0.6))
      .map((s) => String(s.text || ''))
      .filter((t) => !KNOWN_INVENTIONS.test(t)) // segments are joined without marks, so check each one first
      .join(' ')
    : String(data.text || '');
  return clean(text);
}
