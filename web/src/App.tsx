import { useState } from 'react';
import * as L from '../../core/ledger';
import { FIELD } from '../../core/phrases';
import type { MeetingState, Field } from '../../core/types';
import { useMeeting, View, Actions } from './meeting';

const rupees = (n: number | undefined) => '₹' + Number(n || 0).toLocaleString('en-IN');
const currentMember = (s: MeetingState) => (s.reopenId ? s.members.find((m) => m.id === s.reopenId) : s.members[s.memberIndex]);

// A short example of what can be said right now, so nobody has to remember.
const HINTS: Record<string, string> = {
  start: 'बोलिए: मीटिंग शुरू करो',
  entry: 'जैसे: बचत सौ, किस्त पाँच सौ · कुछ नहीं · नहीं आई',
  confirm: 'हाँ · या · नहीं, किस्त चार सौ',
  correct: 'जैसे: किस्त चार सौ',
  amount: 'सिर्फ़ रकम बोलिए, जैसे पाँच सौ',
  field: 'बचत · किस्त · नया लोन · जुर्माना',
  loanKind: 'नया लोन · या · किस्त',
  cash: 'गिनी हुई रकम बोलिए, जैसे दो हज़ार एक सौ',
  reason: 'कारण बोलिए · या · सुनीता की एंट्री बदलो',
  yesno: 'हाँ · या · नहीं',
  end: 'बोलिए: मीटिंग खत्म करो',
  name: 'अपना नाम बोलिए',
};
const PHASE: Record<string, string> = { speaking: 'बोल रही हूँ', listening: 'सुन रही हूँ', thinking: 'समझ रही हूँ' };

// ---- icons (inline, so the app needs no icon files) --------------------------------
const MicIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="icon">
    <rect x="9" y="2.5" width="6" height="12" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" fill="none" strokeWidth="2" strokeLinecap="round" />
  </svg>
);
const SpeakerIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="tiny"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" strokeWidth="1.8" strokeLinecap="round" /></svg>
);
const LockIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="tiny"><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" strokeWidth="2" /></svg>
);

export default function App() {
  const { view, actions } = useMeeting();
  const { s } = view;
  const [showPad, setShowPad] = useState(false);
  const padWanted = (view.soft || !!view.hard || showPad || view.stt === 'none') && s.status !== 'summary';

  return (
    <>
      <header className="top">
        <div className="brand">
          <span className="mark" aria-hidden="true">स</span>
          <div>
            <h1>समूह वाणी</h1>
            <p className="sub">{s.group.name}</p>
          </div>
        </div>
        <label className={'switch' + (s.privateMode ? ' on' : '')} title="Private balance answers">
          <input type="checkbox" checked={s.privateMode} onChange={(e) => actions.setPrivate(e.target.checked)} />
          <LockIcon /><span>निजी</span>
        </label>
      </header>

      <ModeBar view={view} actions={actions} />
      <Banners view={view} />

      <main>
        {s.status === 'home' && <Home view={view} actions={actions} />}
        {s.status === 'meeting' && <MeetingScreen view={view} actions={actions} />}
        {padWanted && <Pad send={actions.sendText} />}
        {s.status === 'summary' && <Summary view={view} actions={actions} />}
      </main>

      <footer>
        <details>
          <summary>टाइप करके जाँचें · Type to test (no microphone needed)</summary>
          <p className="en">
            Whatever you type here is treated exactly like speech. Try <code>meeting shuru karo</code>, then{' '}
            <code>bachat sau, kisht paanch sau</code>, then <code>haan</code>.
          </p>
          <TypeBox send={actions.sendText} />
          <label className="check">
            <input type="checkbox" checked={showPad} onChange={(e) => setShowPad(e.target.checked)} /> बटन भी दिखाएँ · show the touch controls
          </label>
          <button className="link" onClick={actions.fresh}>सब मिटाकर नई मीटिंग · reset</button>
        </details>
      </footer>
    </>
  );
}

/** Which engine is doing the hearing, speaking and understanding right now. */
function ModeBar({ view, actions }: { view: View; actions: Actions }) {
  const anyKey = view.features.stt || view.features.tts || view.features.understand;
  const chip = (label: string, on: boolean, onText: string, offText: string) => (
    <span className={'mode ' + (on ? 'on' : 'off')}><i className="dot" /><b>{label}</b> {on ? onText : offText}</span>
  );
  return (
    <div className="modebar">
      {chip('सुनना', view.stt === 'ai', 'AI', view.stt === 'browser' ? 'ब्राउज़र' : 'बटन')}
      {chip('बोलना', view.tts === 'ai', 'AI', view.tts === 'browser' ? 'ब्राउज़र' : 'सिर्फ़ स्क्रीन')}
      {chip('समझना', view.understandOn, 'AI + नियम', 'नियम')}
      {anyKey ? (
        <label className="check small">
          <input type="checkbox" checked={view.aiEnabled} onChange={(e) => actions.setAi(e.target.checked)} /> AI
        </label>
      ) : (
        <span className="en">AI keys not set · built-in mode</span>
      )}
    </div>
  );
}

function Banners({ view }: { view: View }) {
  const out: { kind: string; text: string }[] = [];
  if (!view.storageOk) out.push({ kind: 'bad', text: 'फ़ोन की मेमोरी उपलब्ध नहीं है। रिकॉर्ड सेव नहीं होगा। · Storage is unavailable; records will not be saved.' });
  if (view.halted) out.push({ kind: 'bad', text: 'दर्ज नहीं हो पाया। मीटिंग रोक दी गई है। · The record could not be saved, so the meeting has stopped.' });
  if (view.s.demoMode || view.tts === 'text') out.push({ kind: 'warn', text: 'डेमो मोड: इस डिवाइस में हिंदी आवाज़ नहीं है, इसलिए बातें सिर्फ़ स्क्रीन पर दिखेंगी। असली मीटिंग के लिए मान्य नहीं। · Demo mode: no Hindi voice here, so lines are shown, not spoken. Not valid for a real meeting.' });
  if (view.stt === 'none' || view.hard === 'unsupported') out.push({ kind: 'warn', text: 'इस ब्राउज़र में आवाज़ पहचान नहीं है। Chrome खोलिए, या नीचे बटन से भरिए। · No speech recognition here. Open Chrome, or use the buttons below.' });
  if (view.hard === 'network') out.push({ kind: 'warn', text: 'नेटवर्क नहीं है। बटन से भरिए। · No network: use the buttons.' });
  if (view.hard === 'not-allowed') out.push({ kind: 'warn', text: 'माइक की अनुमति नहीं मिली। पते के पास ताले के निशान से माइक चालू कीजिए, फिर माइक दबाइए। · Microphone blocked: allow it from the lock icon, then tap the mic.' });
  if (view.hard === 'no-microphone') out.push({ kind: 'warn', text: 'माइक नहीं मिला। बटन से भरिए। · No microphone found: use the buttons.' });
  return <div>{out.map((b) => <p key={b.text} className={'banner ' + b.kind}>{b.text}</p>)}</div>;
}

const sttService = (view: View) => (view.providers.stt === 'groq' ? 'Groq' : 'ElevenLabs');

/** The one big button. Its look says whose turn it is: the app speaking, the app listening, or the app thinking. */
function MicButton({ view, onClick, label, big = false }: { view: View; onClick: () => void; label: string; big?: boolean }) {
  const state = view.running ? view.phase : 'idle';
  const listening = view.running && view.phase === 'listening';
  return (
    <button className={'mic ' + (big ? 'big ' : '') + state} aria-label={label} onClick={onClick}
      style={listening ? { boxShadow: `0 0 0 ${8 + Math.round(view.level * 26)}px var(--listen-glow)` } : undefined}>
<MicIcon />
    </button>
  );
}

function Home({ view, actions }: { view: View; actions: Actions }) {
  const { s } = view;
  return (
    <section className="screen home">
      <div className="hero">
        <p className="label">डिब्बे में</p>
        <p className="cash">{rupees(s.group.openingCash)}</p>
        <p className="meta">{s.members.length} सदस्य · आज की मीटिंग</p>
      </div>
      <MicButton view={view} onClick={actions.go} label="मीटिंग शुरू करें" big />
      <p className="cta">माइक दबाइए और बोलिए: <b>“मीटिंग शुरू करो”</b></p>
      <p className="en">Tap the mic and say “Meeting shuru karo”.</p>
      <ol className="steps">
        <li><b>1</b><span>बोलिए</span><small>बचत सौ, किस्त पाँच सौ</small></li>
        <li><b>2</b><span>सुनिए</span><small>ऐप पढ़कर सुनाता है</small></li>
        <li><b>3</b><span>हाँ कहिए</span><small>तभी दर्ज होता है</small></li>
      </ol>
      <p className="notice">
        आवाज़ पहचानने के लिए आपकी आवाज़ {view.stt === 'ai' ? sttService(view) + ' की सेवा' : 'Chrome की सेवा'} को भेजी जा सकती है। यह ऐप आवाज़ रिकॉर्ड करके नहीं रखता।
        <span className="en"> Audio may be sent to {view.stt === 'ai' ? sttService(view) : "Chrome's speech service"} for recognition. This app keeps no recordings.</span>
      </p>
    </section>
  );
}

function MeetingScreen({ view, actions }: { view: View; actions: Actions }) {
  const { s } = view;
  const m = currentMember(s);
  const cashStage = s.stage === 'cash' || s.stage === 'mismatch' || s.stage === 'closing';
  const paused = !view.running;
  let label = 'अभी बोल रही हैं', title = m ? m.nameHindi + ' जी' : '';
  if (s.stage === 'start' || s.stage === 'intro') { label = 'बोलिए'; title = 'मीटिंग शुरू करो'; }
  else if (cashStage) { label = 'हिसाब'; title = s.stage === 'closing' ? 'मीटिंग खत्म करो' : 'पैसे गिनकर बताइए'; }
  const t = L.totals(s);
  const done = s.members.filter((x) => s.attendance[x.id]).length;

  return (
    <section className="screen">
      <div className="progress">
        <div className="progress-head"><span>सदस्य</span><b>{done}/{s.members.length}</b></div>
        <div className="bar"><i style={{ width: (100 * done) / s.members.length + '%' }} /></div>
        <div className="people">
          {s.members.map((x) => {
            const status = s.attendance[x.id];
            const cur = s.stage === 'members' && m && m.id === x.id;
            return (
              <span key={x.id} className={'person' + (status ? ' ' + status : '') + (cur ? ' current' : '')}>
                <i>{status === 'present' ? '✓' : status === 'absent' ? '✗' : x.nameHindi.slice(0, 1)}</i>
                {x.nameHindi}
              </span>
            );
          })}
        </div>
      </div>

      <p className="label">{label}</p>
      <h2>{title}</h2>
      {/* Tapping the mic only ever starts or resumes. People tap it to talk, and
          that must never pause the meeting by accident; pausing has its own button. */}
      <MicButton view={view} onClick={() => { if (paused) actions.go(); }} label={paused ? 'मीटिंग जारी रखें' : 'माइक चालू है, बोलिए'} />
      <p className={'phase ' + (paused ? 'paused' : view.phase)}>{paused ? 'रुकी हुई है · माइक दबाकर जारी रखें' : PHASE[view.phase] || ''}</p>
      {!paused && <button className="link pause" onClick={actions.stop}>⏸ मीटिंग रोकें</button>}

      <div className="talk" aria-live="polite">
        {view.line && <p className="bubble app"><span className="who"><SpeakerIcon /> ऐप</span>{view.line}</p>}
        {view.heard && (
          <p className="bubble you">
            <span className="who">आपने कहा {view.heard.source === 'ai' && <span className="ai">AI ने समझा</span>}</span>
            {view.heard.text}
          </p>
        )}
        {view.queued.length > 0 && (
          <p className="bubble queued"><span className="who">बात पूरी होने पर भेजा जाएगा</span>{view.queued.join(' → ')}</p>
        )}
        {view.dropped && !view.queued.length && (
          <p className="bubble dropped"><span className="who">नहीं भेजा · पूरी बात सुनकर फिर बोलिए</span><s>{view.dropped}</s></p>
        )}
      </div>
      {view.running && view.listening && HINTS[view.listening] && <p className="sayhint">{HINTS[view.listening]}</p>}

      {s.draft && m && !cashStage && (
        <div className="card receipt">
          <p className="card-title"><span>{m.nameHindi} जी की एंट्री</span><span className="pill">पुष्टि बाकी · “हाँ” बोलिए</span></p>
          <Row label="बचत" value={rupees(s.draft.savings)} dim={!s.draft.savings} />
          <Row label="किस्त" value={rupees(s.draft.repayment)} dim={!s.draft.repayment} />
          <Row label="नया लोन" value={rupees(s.draft.newLoan)} dim={!s.draft.newLoan} />
          <Row label="जुर्माना" value={rupees(s.draft.fine)} dim={!s.draft.fine} />
          <Row label="लोन बाकी" value={rupees(L.loanAfter(m, s.draft))} cls="total" />
        </div>
      )}

      {cashStage && (
        <div className="card">
          <p className="card-title"><span>नकद का हिसाब</span></p>
          <Row label="शुरू में" value={rupees(s.group.openingCash)} />
          <Row label="आज आया" value={'+ ' + rupees(t.received)} />
          <Row label="लोन दिया" value={'− ' + rupees(t.paidOut)} />
          <Row label="डिब्बे में होने चाहिए" value={rupees(t.expected)} cls="total" />
          {s.cash && <Row label="गिने गए" value={rupees(s.cash.counted)} />}
          {s.cash && s.cash.status !== 'match' && (
            <Row label={s.cash.status === 'short' ? 'कम हैं' : 'ज़्यादा हैं'} value={rupees(Math.abs(s.cash.difference))} cls="bad" />
          )}
          {s.cash && s.cash.status === 'match' && <Row label="नतीजा" value="हिसाब मिल गया ✓" cls="good" />}
        </div>
      )}

      {paused && <button className="link" onClick={actions.fresh}>सब मिटाकर नई मीटिंग</button>}
    </section>
  );
}

function Row({ label, value, cls, dim }: { label: string; value: string; cls?: string; dim?: boolean }) {
  return <div className={'row' + (cls ? ' ' + cls : '') + (dim ? ' dim' : '')}><span>{label}</span><b>{value}</b></div>;
}

// ---- touch controls: shown only when voice fails, or opened for testing --------
const WORD: Record<Field, string> = { savings: 'bachat', repayment: 'kisht', newLoan: 'naya loan', fine: 'jurmana' };
const QUICK: [string, string][] = [['haan', 'हाँ'], ['nahi', 'नहीं'], ['kuch nahi', 'कुछ नहीं'], ['nahi aayi', 'नहीं आई'], ['meeting shuru karo', 'मीटिंग शुरू करो'], ['meeting khatam karo', 'मीटिंग खत्म करो']];

function Pad({ send }: { send: (text: string) => void }) {
  const [field, setField] = useState<Field | null>(null);
  const [values, setValues] = useState<Partial<Record<Field, string>>>({});
  const [bare, setBare] = useState('');
  const reset = () => { setField(null); setValues({}); setBare(''); };
  const digit = (d: string) => {
    if (field) setValues((v) => ({ ...v, [field]: ((v[field] || '') + d).slice(0, 6) }));
    else setBare((b) => (b + d).slice(0, 6));
  };
  const filled = (L.FIELDS as Field[]).filter((f) => values[f]);
  const composed = [...filled.map((f) => FIELD[f] + ' ' + values[f]), ...(field && !values[field] ? [FIELD[field] + ' …'] : []), ...(bare ? [bare] : [])].join(', ');
  const submit = () => {
    const text = filled.length ? filled.map((f) => WORD[f] + ' ' + values[f]).join(' ') : field ? WORD[field] : bare;
    reset();
    send(text);
  };
  return (
    <section className="fallback">
      <p className="label">बटन से भरिए</p>
      <div className="quick">{QUICK.map(([say, label]) => <button key={say} onClick={() => send(say)}>{label}</button>)}</div>
      <div className="fields">
        {(L.FIELDS as Field[]).map((f) => <button key={f} className={field === f ? 'on' : ''} onClick={() => setField(f)}>{FIELD[f]}</button>)}
      </div>
      <p className="composed">{composed || ' '}</p>
      <div className="keypad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => digit(d)}>{d}</button>)}
        <button onClick={reset}>मिटाएँ</button>
        <button onClick={() => digit('0')}>0</button>
        <button className="send" onClick={submit}>भेजें</button>
      </div>
    </section>
  );
}

function TypeBox({ send }: { send: (text: string) => void }) {
  const [text, setText] = useState('');
  return (
    <form className="typeform" onSubmit={(e) => { e.preventDefault(); send(text); setText(''); }}>
      <input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" placeholder="bachat sau, kisht paanch sau" />
      <button>भेजें</button>
    </form>
  );
}

// ---- summary ----------------------------------------------------------------------
const ATTENDANCE: Record<string, string> = { present: 'आईं', absent: 'नहीं आईं' };
const STAGE: Record<string, string> = { draft: 'पुष्टि से पहले', reopen: 'दोबारा खोलकर' };
const clock = (iso: string) => { try { return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const day = (iso: string | null) => { try { return iso ? new Date(iso).toLocaleDateString('hi-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; } catch { return ''; } };

function summaryText(s: MeetingState): string {
  const t = L.totals(s);
  const lines = [s.group.nameRoman + ' (' + s.group.name + ')', 'Meeting ' + s.meetingId + ' · closed ' + (s.closedAt || ''), ''];
  s.members.forEach((m) => {
    const e = s.entries[m.id];
    lines.push(m.name + ' [' + (s.attendance[m.id] || 'pending') + ']: savings ' + (e?.savings || 0) + ', repayment ' + (e?.repayment || 0) +
      ', new loan ' + (e?.newLoan || 0) + ', fine ' + (e?.fine || 0) + ', loan balance ' + L.loanAfter(m, e));
  });
  lines.push('', 'Totals: savings ' + t.savings + ', repayment ' + t.repayment + ', new loans ' + t.newLoan + ', fines ' + t.fine);
  lines.push('Cash: opening ' + s.group.openingCash + ', expected ' + t.expected + (s.cash ? ', counted ' + s.cash.counted : ''));
  if (s.cash) lines.push(s.cash.status === 'match' ? 'Cash check: MATCHED'
    : 'Cash check: MISMATCH, ' + Math.abs(s.cash.difference) + (s.cash.status === 'short' ? ' short' : ' over') + '. Reason: ' + (s.cash.reason || 'none given'));
  lines.push('', 'Corrections: ' + (s.corrections.length || 'none'));
  s.corrections.forEach((c) => lines.push('- ' + c.memberId + ' ' + c.field + ': ' + c.from + ' -> ' + c.to + ' at ' + c.at + ' (' + c.stage + ')'));
  if (s.demoMode) lines.push('', 'NOTE: recorded in demo mode (readback shown as text, not spoken).');
  return lines.join('\n');
}

function Summary({ view, actions }: { view: View; actions: Actions }) {
  const { s } = view;
  const t = L.totals(s);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    const text = summaryText(s);
    const done = () => setCopied(true);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => window.prompt('Copy:', text));
    else window.prompt('Copy:', text);
  };
  const present = s.members.filter((m) => s.attendance[m.id] === 'present').length;
  const matched = s.cash && s.cash.status === 'match';
  return (
    <section className="screen summary">
      <p className="locked"><LockIcon /> मीटिंग बंद · रिकॉर्ड लॉक</p>
      <h2>मीटिंग का सारांश</h2>
      <p className="en">Meeting summary (locked){s.closedAt ? ' · ' + day(s.closedAt) : ''}</p>

      <div className="stats">
        <div><b>{present}/{s.members.length}</b><span>हाज़िर</span></div>
        <div><b>{rupees(t.savings)}</b><span>बचत</span></div>
        <div><b>{rupees(t.repayment)}</b><span>किस्त</span></div>
      </div>
      {s.cash && (
        <p className={'result ' + (matched ? 'good' : 'bad')}>
          {matched ? '✓ हिसाब मिल गया' : rupees(Math.abs(s.cash.difference)) + (s.cash.status === 'short' ? ' कम' : ' ज़्यादा')}
          <small>{matched ? 'डिब्बे में ' + rupees(s.cash.counted) : 'कारण: ' + (s.cash.reason || 'नहीं बताया')}</small>
        </p>
      )}

      {/* Attendance sits under the name, so all six money columns fit a phone screen. */}
      <div className="scroll">
        <table className="ledger">
          <thead><tr>{['सदस्य', 'बचत', 'किस्त', 'नया लोन', 'जुर्माना', 'लोन बाकी'].map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {s.members.map((m) => {
              const e = s.entries[m.id];
              const status = s.attendance[m.id];
              return (
                <tr key={m.id} className={status === 'absent' ? 'absent' : undefined}>
                  <td>{m.nameHindi}<small>{ATTENDANCE[status] || 'बाकी'}</small></td>
                  <td>{rupees(e?.savings)}</td><td>{rupees(e?.repayment)}</td><td>{rupees(e?.newLoan)}</td><td>{rupees(e?.fine)}</td>
                  <td><b>{rupees(L.loanAfter(m, e))}</b></td>
                </tr>
              );
            })}
            <tr className="total"><td>कुल</td><td>{rupees(t.savings)}</td><td>{rupees(t.repayment)}</td><td>{rupees(t.newLoan)}</td><td>{rupees(t.fine)}</td><td /></tr>
          </tbody>
        </table>
      </div>
      <div className="card">
        <p className="card-title"><span>नकद का हिसाब</span></p>
        <Row label="शुरू में" value={rupees(s.group.openingCash)} />
        <Row label="आज आया" value={'+ ' + rupees(t.received)} />
        <Row label="लोन दिया" value={'− ' + rupees(t.paidOut)} />
        <Row label="डिब्बे में होने चाहिए" value={rupees(t.expected)} cls="total" />
        {s.cash && <Row label="गिने गए" value={rupees(s.cash.counted)} />}
        {s.demoMode && <Row label="ध्यान दें" value="डेमो मोड में दर्ज" cls="bad" />}
      </div>
      <h3>सुधार का रिकॉर्ड</h3>
      <ul className="log">
        {!s.corrections.length && <li className="none">कोई सुधार नहीं</li>}
        {s.corrections.map((c, i) => {
          const m = s.members.find((x) => x.id === c.memberId);
          return (
            <li key={i}>
              <b>{m ? m.nameHindi : c.memberId}</b> · {FIELD[c.field]}: <s>{rupees(c.from)}</s> → {rupees(c.to)}
              <small>{clock(c.at)} · {STAGE[c.stage] || c.stage}</small>
            </li>
          );
        })}
      </ul>
      <div className="actions">
        <button className="primary" onClick={copy}>{copied ? 'कॉपी हो गया ✓' : 'सारांश कॉपी करें'}</button>
        <button onClick={actions.exportRecord}>पूरा रिकॉर्ड डाउनलोड करें</button>
        <button className="link" onClick={actions.fresh}>नई मीटिंग</button>
      </div>
    </section>
  );
}
