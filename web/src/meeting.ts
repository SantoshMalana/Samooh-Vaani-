/*
 * Glue between the React screen, the voice layer and the meeting engine.
 * useMeeting() owns one engine and one Voice for the life of the page and
 * hands the screen a plain snapshot to draw.
 */
import { useEffect, useMemo, useReducer, useRef } from 'react';
import { Meeting } from '../../core/engine';
import * as L from '../../core/ledger';
import type { MeetingState, ParseResult, Understand, Phrase, SpeakOptions } from '../../core/types';
import { Voice, Phase, Features } from './voice/voice';
import type { HardError } from './voice/browser';

// ---- storage ------------------------------------------------------------------
const KEY = 'samooh-vaani:v2';

export const store = {
  available(): boolean {
    try { localStorage.setItem(KEY + ':probe', '1'); localStorage.removeItem(KEY + ':probe'); return true; } catch { return false; }
  },
  /** A save only counts when the record can be read back. */
  save(state: MeetingState): boolean {
    try {
      const text = JSON.stringify(state);
      localStorage.setItem(KEY, text);
      return localStorage.getItem(KEY) === text;
    } catch { return false; }
  },
  load(): MeetingState | null {
    try {
      const text = localStorage.getItem(KEY);
      const state = text ? JSON.parse(text) : null;
      return state && state.version === 1 ? state : null;
    } catch { return null; }
  },
  clear() { try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ } },
  /** Download the full record, so it does not live on one phone only. */
  exportFile(state: MeetingState) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'samooh-vaani-' + state.meetingId + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

// ---- language-model helper ------------------------------------------------------
/** Ask the server's language model what a sentence meant. Any failure returns null. */
function makeUnderstand(isOn: () => boolean): Understand {
  return async (text, context, state) => {
    if (!isOn()) return null;
    const m = state.reopenId ? state.members.find((x) => x.id === state.reopenId) : state.members[state.memberIndex];
    const current = m && state.stage === 'members'
      ? { memberId: m.id, loanDue: m.openingLoan, draft: state.draft ? { savings: state.draft.savings, repayment: state.draft.repayment, newLoan: state.draft.newLoan, fine: state.draft.fine } : null }
      : null;
    try {
      const res = await fetch('/api/understand', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, context, members: state.members.map(({ id, name, nameHindi }) => ({ id, name, nameHindi })), current }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return null;
      const { result } = await res.json();
      if (!result) return null;
      const words = new Set<string>(result.intent === 'yes' ? ['haan'] : result.intent === 'no' ? ['nahi'] : []);
      return { ...result, words } as ParseResult;
    } catch { return null; }
  };
}

// ---- the hook --------------------------------------------------------------------
export interface View {
  s: MeetingState;
  running: boolean;
  halted: boolean;
  phase: Phase;
  hard: HardError | null;
  soft: boolean;
  listening: string | null;
  level: number;
  line: string;
  heard: { text: string; source?: 'rules' | 'ai' } | null;
  features: Features;
  providers: { stt: string; tts: string; understand: string };
  aiEnabled: boolean;
  stt: 'ai' | 'browser' | 'none';
  tts: 'ai' | 'browser' | 'text';
  understandOn: boolean;
  storageOk: boolean;
  queued: string[];
  dropped: string | null;
}

interface Session {
  voice: Voice;
  engine: Meeting;
  ui: { running: boolean; phase: Phase; hard: HardError | null; soft: boolean; listening: string | null; level: number; line: string; heard: View['heard'] };
  wakeLock: any;
}

export function useMeeting() {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const ref = useRef<Session | null>(null);

  if (!ref.current) {
    const ui: Session['ui'] = { running: false, phase: 'idle', hard: null, soft: false, listening: null, level: 0, line: '', heard: null };
    const voice = new Voice({
      onPhase(p) { ui.phase = p; redraw(); },
      onHard(code) { ui.hard = code; redraw(); },
      onListening(context) { ui.listening = context; redraw(); },
      onLevel(level) { if (Math.abs(level - ui.level) > 0.05 || level === 0) { ui.level = level; redraw(); } },
      onChange() { redraw(); },
    });
    const engine = new Meeting({
      store,
      state: store.load() || undefined,
      understand: makeUnderstand(() => voice.understandOn()),
      io: {
        speak(p: Phrase, o: SpeakOptions) { ui.line = o.hidden ? '…' : p.show; redraw(); return voice.speak(p.say, o); },
        listen(context: string) { return voice.listen(context); },
        render() { redraw(); },
        heard(text, source) { ui.heard = text ? { text, source } : null; redraw(); },
        setFallback(on) { ui.soft = on; redraw(); },
        cancel() { voice.cancel(); },
        voiceOk() { return voice.voiceOk(); },
      },
    });
    ref.current = { voice, engine, ui, wakeLock: null };
  }
  const session = ref.current;
  const { voice, engine, ui } = session;

  useEffect(() => { voice.init(); }, [voice]);

  const actions = useMemo(() => {
    // Keep the phone screen on during a meeting, where the browser allows it.
    const keepAwake = (on: boolean) => {
      try {
        const nav = navigator as any;
        if (on && nav.wakeLock && !session.wakeLock) nav.wakeLock.request('screen').then((l: any) => { session.wakeLock = l; }, () => {});
        else if (!on && session.wakeLock) { session.wakeLock.release(); session.wakeLock = null; }
      } catch { /* a missing wake lock must never stop the meeting */ }
    };
    const go = () => {
      if (ui.running || engine.halted || engine.s.status === 'summary') return;
      ui.running = true;
      voice.resetHard(); // a fresh tap retries the microphone
      keepAwake(true);
      const p = engine.s.status === 'home' ? engine.begin() : engine.resume();
      redraw();
      p.catch((e) => console.error(e)).then(() => {
        ui.running = false; ui.phase = 'idle'; ui.listening = null;
        keepAwake(false);
        redraw();
      });
    };
    const stop = () => { if (ui.running) engine.pause(); };
    // Send text to the turn in progress. If the app is still speaking, the
    // answer waits for the turn right after this line, and only that turn (see
    // Voice.submitManual); if nothing is running, the meeting is started or resumed first.
    const sendText = (raw: string) => {
      const text = String(raw || '').trim();
      if (!text) return;
      if (!ui.running) go();
      if (!ui.running) return; // a closed or halted meeting takes no answers
      voice.submitManual(text);
    };
    // Handy when testing from the browser console: samoohVaani.sendText('haan')
    (window as any).samoohVaani = { engine, voice, sendText };
    return {
      go, stop, sendText,
      toggleMic: () => (ui.running ? stop() : go()),
      setPrivate: (on: boolean) => engine.setPrivate(on),
      setAi: (on: boolean) => { voice.aiEnabled = on; redraw(); },
      exportRecord: () => store.exportFile(engine.s),
      fresh: () => {
        if (!window.confirm('सब मिटाकर नई मीटिंग शुरू करें?')) return;
        voice.cancel();
        store.clear();
        window.location.reload();
      },
    };
  }, [session]);

  const view: View = {
    s: engine.s,
    running: ui.running,
    halted: engine.halted,
    phase: ui.phase,
    hard: ui.hard,
    soft: ui.soft,
    listening: ui.listening,
    level: ui.level,
    line: ui.line,
    heard: ui.heard,
    features: voice.features,
    providers: voice.providers,
    aiEnabled: voice.aiEnabled,
    stt: voice.sttMode(),
    tts: voice.ttsMode(),
    understandOn: voice.understandOn(),
    storageOk: store.available(),
    queued: voice.queued(),
    dropped: voice.dropped,
  };
  return { view, actions, L };
}

export type Actions = ReturnType<typeof useMeeting>['actions'];
