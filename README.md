# Samooh Vaani (समूह वाणी)

A voice-first meeting ledger for women's self-help groups (SHGs) in India. The leader holds one phone near each member, the member says what she is paying, and the app reads the entry back aloud before saving it. Members who cannot read can hear and correct their own record.

Built for the Scaler × Wispr Flow hackathon "India Runs on Voice". Theme: Livelihoods and small business.

**Core rule: the app never saves an amount the member has not heard and confirmed.**

## Run it

```bash
docker compose up
```

Then open **http://localhost:3000** in Chrome. No secret keys or environment variables are needed.

Without Docker, any static file server works, for example `python3 -m http.server 3000` in this folder.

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
| Cash check | Say the counted cash, for example "do hazaar ek sau" | "Hisaab mil gaya", or the shortage or surplus |
| Fix an entry | "Sunita ki entry badlo" | Reopens her entry, then recalculates the cash check |
| Finish | "Meeting khatam karo" | Shows the locked summary |

Other fields: "naya loan do hazaar" (new loan) and "jurmana das" (fine).

### No microphone, or no network?

Open **"Type to test"** at the bottom of the page. Anything typed there is treated exactly like speech, so the whole meeting can be run from the keyboard. The touch controls (field buttons and a number keypad) also appear by themselves after two failed voice tries, or when the network drops.

## How it works

Seven small files, no build step and no dependencies.

| File | Job |
| --- | --- |
| `js/parser.js` | Turns a transcript into an intent, money fields and amounts. Handles Hindi number words, accent variants, Devanagari and digits |
| `js/ledger.js` | Balances, expected cash, limits and the correction log |
| `js/phrases.js` | Every Hindi line the app speaks, in one place |
| `js/engine.js` | The meeting state machine. It never touches the microphone or screen directly |
| `js/store.js` | Saves the record in the browser and exports it as a file |
| `js/speech.js` | Browser speech recognition and voice output, one turn at a time |
| `js/ui.js` | Screen, microphone button, touch controls and summary |

Safety rules built into the engine:

- Nothing is saved before the member says yes. A draft is kept apart from confirmed entries.
- A correction replaces a value and never adds to it. Every change is logged with the old and new value.
- A storage write must succeed before the app says an entry is recorded.
- The meeting cannot close until the cash matches, an entry is corrected, or a reason is spoken, read back and confirmed. An explained shortage is still recorded as a shortage.
- If the page is refreshed during a readback, the entry is read back again and needs a fresh yes.
- If two recognition results disagree on an amount, the app asks again instead of choosing one.

## Run the tests

```bash
node tests/parser.test.js
node tests/ledger.test.js
node tests/engine.test.js
```

Or `npm test`. The tests need only Node and no packages. The engine tests run complete meetings from scripted transcripts, including corrections, absences, a balance question mid-turn, keypad fallback, a cash shortage, reopening an entry, a refresh during readback and a failed save.

## Limits

- **Speech needs a network.** Chrome sends audio to its speech service for recognition. Records are saved on the device, but voice capture does not work offline. The touch controls cover that case.
- **Hindi only** in this version. The parser accepts common Bihar and Uttar Pradesh pronunciations, but it has not been field-tested with Magahi or Bhojpuri speakers.
- **A Hindi voice must be installed** for spoken readback. Without one the app switches to a labelled demo mode that shows lines as text; that mode is not valid for a real meeting.
- **The app cannot tell who is speaking.** The procedure is that the leader calls a name, holds the phone near that member, and she answers herself.
- **Private mode is not truly private.** It lowers the volume and hides the balance on screen; real privacy needs an earphone.
- **Records live in one browser.** `localhost` and a hosted link keep separate records, and clearing browser data removes them. Use "Download the full record" after each meeting.
- **No LokOS integration.** The bookkeeper copies the summary and still enters it into LokOS.
- **Demo scope:** one group of five members and one meeting. Rosters of 10 to 20 members and a history of meetings are the next step.

## Licence

MIT
