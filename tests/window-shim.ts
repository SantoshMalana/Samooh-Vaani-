// A bare `window` so the browser voice module can load in Node. No speech
// engine and no microphone: lines are "shown" for a short time, and a turn
// stays open until something answers it.
(globalThis as any).window = { addEventListener() {}, speechSynthesis: undefined };
export {};
