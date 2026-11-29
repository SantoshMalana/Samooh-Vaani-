/*
 * Samooh Vaani - speech
 * Wraps the browser's speech recognition and speech synthesis.
 * One turn is always: speak, wait for the end, pause, beep, then listen.
 * The app never listens while it is speaking, so it cannot hear itself.
 *
 * listen() resolves the same way whether the words came from the microphone,
 * the keypad or the typed test box (see submitManual).
 */
(function (root) {
  'use strict';
  const SR = root.SpeechRecognition || root.webkitSpeechRecognition;
  const synth = root.speechSynthesis;

  class Speech {
    constructor(hooks) {
      this.hooks = hooks || {};
      this.voices = [];
      this.voice = null;
      this.pending = null;       // resolver of the listen() in progress
      this.speakDone = null;     // resolver of the speak() in progress
      this.rec = null;
      this.hard = null;          // network | not-allowed | no-microphone | unsupported
      this.audio = null;
      this.loadVoices();
      if (synth) synth.onvoiceschanged = () => this.loadVoices();
    }

    loadVoices() {
      if (!synth) return;
      this.voices = synth.getVoices() || [];
      this.voice = this.voices.find((v) => /^hi([-_]|$)/i.test(v.lang)) || null;
      if (this.hooks.onVoices) this.hooks.onVoices();
    }

    // 'voice'   - a Hindi voice is installed
    // 'unknown' - the browser has not listed any voices (common on Android,
    //             where speaking with lang hi-IN still works)
    // 'none'    - voices exist but none is Hindi, or there is no synthesis
    voiceMode() {
      if (!synth) return 'none';
      if (this.voice) return 'voice';
      return this.voices.length ? 'none' : 'unknown';
    }
    voiceOk() { return this.voiceMode() !== 'none'; }
    recognitionSupported() { return !!SR; }

    phase(p) { if (this.hooks.onPhase) this.hooks.onPhase(p); }
    setHard(code) { this.hard = code; if (this.hooks.onHard) this.hooks.onHard(code); }

    // Speak a line one sentence at a time. Some Chrome voices cut off long
    // utterances, and short ones also end more reliably.
    async speak(text, options) {
      const opts = options || {};
      const turn = (this.speakTurn = (this.speakTurn || 0) + 1);
      this.phase('speaking');
      const sentences = String(text).match(/[^।?!]+[।?!]*/g) || [String(text)];
      for (const sentence of sentences) {
        if (turn !== this.speakTurn) return; // cancelled, or a newer line started
        const s = sentence.trim();
        if (s) await this.speakOne(s, opts);
      }
    }

    speakOne(text, opts) {
      return new Promise((resolve) => {
        let done = false, timer = null, poll = null, started = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          clearInterval(poll);
          this.speakDone = null;
          resolve();
        };
        this.speakDone = finish;
        if (!this.voiceOk()) {
          // No Hindi voice: leave the line on screen long enough to read.
          timer = setTimeout(finish, Math.max(1200, text.length * 60));
          return;
        }
        // Backstop in case neither the end event nor the poll below fires.
        timer = setTimeout(finish, Math.min(20000, 2500 + text.length * 160));
        try {
          if (synth.speaking || synth.pending) synth.cancel();
          const u = new SpeechSynthesisUtterance(text);
          u.lang = 'hi-IN';
          if (this.voice) u.voice = this.voice;
          u.rate = 0.9;
          u.volume = opts.volume == null ? 1 : opts.volume;
          u.onstart = () => { started = true; };
          u.onend = finish;
          u.onerror = finish;
          this.utterance = u; // keep a reference so it is not collected mid-speech
          synth.speak(u);
          // Some Android builds never fire the end event, so watch the engine too.
          poll = setInterval(() => {
            if (synth.speaking) started = true;
            else if (started && !synth.pending) finish();
          }, 200);
        } catch (e) { finish(); }
      });
    }

    // Called when the user taps the mic again, so a fixed permission is retried.
    resetHard() { if (this.hard) this.setHard(null); }

    beep() {
      try {
        const Ctx = root.AudioContext || root.webkitAudioContext;
        if (!Ctx) return;
        this.audio = this.audio || new Ctx();
        const osc = this.audio.createOscillator(), gain = this.audio.createGain();
        osc.frequency.value = 880;
        gain.gain.value = 0.12;
        osc.connect(gain); gain.connect(this.audio.destination);
        osc.start();
        osc.stop(this.audio.currentTime + 0.12);
      } catch (e) { /* a missing beep must never stop the meeting */ }
    }

    listen(context) {
      return new Promise((resolve) => {
        let settled = false, guard = null;
        if (this.hooks.onListening) this.hooks.onListening(context || null);
        const finish = (result) => {
          if (settled) return;
          settled = true;
          clearTimeout(guard);
          this.pending = null;
          if (this.hooks.onListening) this.hooks.onListening(null);
          const rec = this.rec;
          this.rec = null;
          if (rec) { try { rec.onresult = rec.onerror = rec.onend = null; rec.abort(); } catch (e) { /* already stopped */ } }
          this.phase('thinking');
          resolve(result);
        };
        this.pending = finish;

        // 400 ms of quiet, a beep, then the microphone opens once the beep is over.
        setTimeout(() => {
          if (settled) return;
          this.beep();
          setTimeout(() => {
            if (settled) return;
            this.phase('listening');
            if (!SR) { this.setHard('unsupported'); return; }
            if (root.navigator && root.navigator.onLine === false) { this.setHard('network'); return; }
            if (this.hard === 'not-allowed' || this.hard === 'no-microphone') { this.setHard(this.hard); return; }
            if (this.hard) this.setHard(null);

            let rec;
            try { rec = new SR(); } catch (e) { this.setHard('unsupported'); return; }
            this.rec = rec;
            rec.lang = 'hi-IN';
            rec.continuous = false;
            rec.interimResults = false;
            rec.maxAlternatives = 3;
            rec.onresult = (e) => {
              const res = e.results[e.results.length - 1];
              const alternatives = [];
              for (let i = 0; i < res.length; i++) {
                const t = (res[i].transcript || '').trim();
                if (t) alternatives.push(t);
              }
              finish(alternatives.length ? { ok: true, alternatives } : { ok: false, error: 'no-speech' });
            };
            rec.onerror = (e) => {
              // Hard errors keep the turn open so the touch controls can answer it.
              if (e.error === 'network') { this.rec = null; this.setHard('network'); }
              else if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.rec = null; this.setHard('not-allowed'); }
              else if (e.error === 'audio-capture') { this.rec = null; this.setHard('no-microphone'); }
              else if (e.error !== 'aborted') finish({ ok: false, error: 'no-speech' });
            };
            rec.onend = () => { if (!this.hard) finish({ ok: false, error: 'no-speech' }); };
            guard = setTimeout(() => { try { rec.stop(); } catch (e) { /* already stopped */ } }, 9000);
            try { rec.start(); } catch (e) { finish({ ok: false, error: 'no-speech' }); }
          }, 180);
        }, 400);
      });
    }

    // Keypad, quick buttons and the typed test box answer the current turn here.
    submitManual(text) {
      if (!this.pending) return false;
      this.pending({ ok: true, alternatives: [text], manual: true });
      return true;
    }

    cancel() {
      this.speakTurn = (this.speakTurn || 0) + 1; // stops any remaining sentences
      try { if (synth) synth.cancel(); } catch (e) { /* nothing speaking */ }
      if (this.speakDone) this.speakDone();
      if (this.pending) this.pending({ ok: false, error: 'aborted' });
    }
  }

  root.SVSpeech = { Speech };
})(window);
