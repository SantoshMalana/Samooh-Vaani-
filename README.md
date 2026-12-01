# Samooh Vaani (समूह वाणी)

A voice-first meeting ledger for women's self-help groups (SHGs) in India. The leader holds one phone near each member, the member says what she is paying, and the app reads the entry back aloud before saving it. Members who cannot read can hear and correct their own record.

Built for the Scaler × Wispr Flow hackathon "India Runs on Voice". Theme: Livelihoods and small business.

**Core rule: the app never saves an amount the member has not heard and confirmed.** The AI may propose what was said. It can never save anything: only a clear spoken yes, recognised by the rules, saves an entry, a cash reason or the closing of a meeting.

## Run it

```bash
docker compose up --build
```

Then open **http://localhost:3000** in Chrome. No keys or environment variables are needed: with none set, the app runs in its built-in mode.

### Switching on the AI features (optional)

Copy `.env.example` to `.env`, fill in the keys you have, and start again. Each key switches on one feature, and the bar at the top of the app shows which are active.

| Feature | Without a key | With a key |
| --- | --- | --- |
| Hearing (speech to text) | Chrome's built-in recogniser | Whisper large v3 on Groq, set to Hindi; ElevenLabs Scribe as the second choice |
| Speaking (text to speech) | The device's Hindi voice | An ElevenLabs voice (default: Matilda, a premade voice that free accounts may use; library voices need a paid plan) |
| Understanding | Rule-based Hindi parser | The same rules first, then a language model with tool calling for sentences the rules cannot handle |

Keys: `GROQ_API_KEY` for hearing, `ELEVENLABS_API_KEY` for speaking, and either `ANTHROPIC_API_KEY` or `LLM_API_KEY` (with `LLM_BASE_URL` for any OpenAI-compatible service, such as Groq) for understanding.

Any key variable may hold several keys separated by commas. They are used in turn, and a key that is rejected or rate-limited is rested and the same request is retried with the next key. To test every key against its real service and run one spoken round trip:

```bash
npm install
npm run check:keys
```

## Try one meeting

Tap the microphone and speak in Hindi. Roman spellings are shown here; the app also understands Devanagari, digits and mixed English.

| Step | Say | The app answers |
| --- | --- | --- |
| Start | "Meeting shuru karo" | Announces the opening cash and calls the first member |
| Entry | "Bachat sau, kisht paanch sau" | Reads it back with the new loan balance and asks "Sahi hai?" |
| Confirm | "Haan" | Saves and calls the next member |
| Correct | "Nahi, kisht chaar sau" | Replaces only that amount and reads back again |
| Nothing paid | "Kuch nahi" | Records her as present with no payment |
| Absent | "Nahi aayi" | Marks her absent |
| Balance | "Sunita ka loan kitna baaki hai?" | Answers, then repeats the question it was on |
| Repeat | "Dobara" | Says the last line again |
| Cash check | The counted cash, for example "do hazaar ek sau" | "Hisaab mil gaya", or the shortage or surplus |
| Fix an entry | "Sunita ki entry badlo" | Reopens her entry, then recalculates the cash check |
| Finish | "Meeting khatam karo", then "Haan" | Asks once more, because a closed meeting cannot be changed, then shows the locked summary |

With a language-model key set, free-form sentences work too, for example "Sunita ne aaj sau rupaye jama kiye aur paanch sau chukaye". The app shows an "AI ने समझा" tag on those, and still reads the entry back for a spoken yes.

### No microphone, or no network?

Open **"Type to test"** at the bottom of the page. Anything typed there is treated exactly like speech. The touch controls (field buttons and a number keypad) also appear by themselves after two failed voice tries, or when the microphone or network is unavailable. An answer typed or tapped while the app is still speaking waits on screen and answers only the line that is playing, once that line has been heard in full. A second tap, or an answer given before a line begins, is never carried over to a later question (such as a readback nobody has heard yet); the screen shows it as not sent.

## How it works

```
web/ (React + TypeScript)            server/ (Node.js + TypeScript, Express)
  App.tsx        screens               index.ts       routes, static files, rate limit
  meeting.ts     hook, storage         stt.ts         speech to text: Groq Whisper, then Scribe
                                       transcript.ts  drops words invented from noise
  voice/voice.ts turn-taking           elevenlabs.ts  text to speech, Scribe
  voice/cloud.ts AI speech, recorder   llm.ts         Anthropic or OpenAI-compatible tool calling
  voice/browser.ts built-in speech     understand.ts  prompt, tools, checked result
                                       keys.ts        several keys per service, used in turn
                         core/ (shared TypeScript, no browser or network)
                           parser.ts        Hindi rules: numbers, fields, intents
                           ledger.ts        balances, cash check, limits
                           engine.ts        the meeting state machine
                           understanding.ts tool definitions and tool-call checks
                           phrases.ts       every Hindi line the app speaks
```

One spoken turn:

1. **Hear.** The browser records one utterance and detects the end of speech by itself. With a key the clip goes to Whisper on Groq (or ElevenLabs Scribe); without one Chrome's recogniser is used. Whisper invents words from silence and noise (measured: a hum came back as our own vocabulary prompt). So the prompt holds only field words, never हाँ, नहीं or a command, and the server drops segments Whisper rates as non-speech, echoes of the prompt and known invented phrases, keeping any real words around them.
2. **Understand.** The rule parser runs first, in the browser, with no delay. Only if it cannot make sense of the sentence is the language model asked. The model must call exactly one tool, such as `record_amounts` or `mark_absent`.
3. **Check.** Every value in the tool call is validated: whole rupees, within limits, known members only. Then the ledger rules apply, for example a repayment cannot exceed the loan.
4. **Read back.** The app speaks the entry and the new balance, with amounts as Hindi number words.
5. **Confirm.** Only a clear spoken yes saves it: yes words and nothing the rules do not recognise ("haa hee" heard from noise is not a yes). A yes guessed by the language model never saves; the app asks "haan ya nahi?" instead. A correction replaces a value and is logged.

Safety rules built into the engine:

- Nothing is saved before the member says yes. A draft is kept apart from confirmed entries.
- A correction replaces a value and never adds to it. Every change is logged with the old and new value.
- A storage write must succeed before the app says an entry is recorded.
- The meeting cannot close until the cash matches, an entry is corrected, or a reason is spoken, read back and confirmed. An explained shortage is still recorded as a shortage.
- Closing locks the record, so it needs a spoken yes as well.
- If the page is refreshed during a readback, the entry is read back again and needs a fresh yes.
- If two recognition results disagree on an amount, the app asks again instead of choosing one.
- If any AI service fails mid-meeting, that turn falls back to the built-in mode.

## Deploy on Vercel

The repository deploys to Vercel as it is: `vercel.json` builds the web app into `dist/web` (served by Vercel's CDN) and sends every `/api/*` request to one Vercel Function, `api/index.js`. That file is generated by `npm run build` from `server/vercel.ts`, so run the build and commit it after changing anything in `server/`.

With no keys set, the live app runs in built-in mode. To switch on the AI features, add the same variables as in `.env.example` under **Project Settings → Environment Variables**, then redeploy. A public link with keys can be used by anyone, so use keys with a spending cap.

## Develop and test

```bash
npm install
npm test          # 233 checks: parser, ledger, scripted meetings, AI tool-call checks, transcript cleaning, typed-answer timing, end-of-speech detection, key rotation
npm run check:keys   # optional: tests the keys in .env against the real services
npm run typecheck
npm run dev:server   # API on port 3000
npm run dev:web      # web app on port 5173, with /api passed to the server
```

The tests need no keys and no network. The engine tests run complete meetings from scripted transcripts, including corrections, absences, a balance question mid-turn, keypad fallback, a cash shortage, reopening an entry, a refresh during readback, a failed save, a language model that proposes invalid amounts, noise heard as "haa hee", a language model that guesses "yes", and answers tapped too early or twice.

## Third-party services and their risks

| Service | Used for | If it is unavailable |
| --- | --- | --- |
| Groq (Whisper large v3) | Hindi speech to text | Falls back to ElevenLabs Scribe, then to the browser's recogniser; rate-limited per key |
| ElevenLabs | Voice output, and the second choice for speech to text | Falls back to the device's voice; costs credits per use |
| A language model (Groq, Anthropic or any OpenAI-compatible service) | Understanding free-form sentences | Falls back to the rule parser |
| Chrome speech service | Recognition in built-in mode | Touch controls and the typed box still work |

A public deployment with keys set is protected only by a simple per-address rate limit. Use keys with a spending cap.

## Limits

- **Speech needs a network** in both modes. Records are saved on the device, but voice capture does not work offline.
- **Hindi only** in this version. It has not been field-tested with Magahi or Bhojpuri speakers.
- **Noise can still become words.** The filters catch the common inventions, not all of them. In a noisy room the app may read back a "reason" nobody gave; it is saved only after a clear yes, so the cost is one extra question.
- **The app cannot tell who is speaking.** The leader calls a name, holds the phone near that member, and she answers herself.
- **Private mode is not truly private.** It lowers the volume and hides the balance on screen; real privacy needs an earphone.
- **Records live in one browser.** Clearing browser data removes them. Use "Download the full record" after each meeting.
- **No LokOS integration.** The bookkeeper copies the summary and still enters it into LokOS.
- **Demo scope:** one group of five members and one meeting.

## Licence

MIT
