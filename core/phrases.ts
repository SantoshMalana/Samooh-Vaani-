/*
 * Samooh Vaani - phrases
 * Every Hindi line the app speaks or shows, in one place so a Hindi speaker
 * can review them. Each phrase has two forms:
 *   say  - for the voice, with amounts as Hindi number words
 *   show - for the screen, with amounts as digits
 */
import { toHindiWords } from './parser';
import type { Phrase, Member, Entry, Field } from './types';

const words = toHindiWords;
const digits = (n: number) => Number(n).toLocaleString('en-IN');

// line('बचत {0}', 100) -> { say: 'बचत एक सौ', show: 'बचत 100' }
function line(tpl: string, ...nums: number[]): Phrase {
  return {
    say: tpl.replace(/\{(\d)\}/g, (_, i) => words(nums[i])),
    show: tpl.replace(/\{(\d)\}/g, (_, i) => digits(nums[i])),
  };
}
const join = (a: Phrase, b: Phrase): Phrase => ({ say: a.say + ' ' + b.say, show: a.show + ' ' + b.show });

const FIELD: Record<Field, string> = { savings: 'बचत', repayment: 'किस्त', newLoan: 'नया लोन', fine: 'जुर्माना' };
const FIELD_ORDER: Field[] = ['savings', 'repayment', 'newLoan', 'fine'];

const P = {
  FIELD, join,

  sayStart: () => line('बोलिए: मीटिंग शुरू करो।'),
  intro: (cash: number) => line('मीटिंग शुरू। डिब्बे में {0} रुपये हैं।', cash),
  call: (m: Member) => line(m.nameHindi + ' जी, बोलिए।'),

  readback(m: Member, entry: Entry, loanAfter: number): Phrase {
    const parts: string[] = [], nums: number[] = [];
    FIELD_ORDER.forEach((f) => {
      if (entry[f] > 0) { parts.push(FIELD[f] + ' {' + nums.length + '}'); nums.push(entry[f]); }
    });
    const body = parts.length ? parts.join(', ') : 'आज कुछ नहीं';
    nums.push(loanAfter);
    return line(m.nameHindi + ': ' + body + '। लोन बाकी {' + (nums.length - 1) + '}। सही है?', ...nums);
  },

  saved: () => line('दर्ज हो गया।'),
  absentSaved: (m: Member) => line(m.nameHindi + ' जी नहीं आईं। दर्ज हो गया।'),
  whatWrong: () => line('क्या गलत है?'),
  askField: (f: Field) => line(FIELD[f] + (f === 'newLoan' || f === 'fine' ? ' कितना?' : ' कितनी?')),
  askWhich: (amount: number) => line('{0} रुपये किस लिए हैं? बचत, किस्त, नया लोन या जुर्माना?', amount),
  askLoanKind: () => line('यह नया लोन है या किस्त?'),
  tooBig: () => line('यह रकम ज़्यादा लग रही है। फिर से बोलिए।'),
  notHeard: () => line('आवाज़ नहीं आई, फ़ोन पास लाकर फिर से बोलिए।'),
  notUnderstood: () => line('समझ नहीं आया। ऐसे बोलिए: बचत सौ, किस्त पाँच सौ।'),
  again: () => line('रकम फिर से बोलिए।'),
  cashFirst: () => line('पहले सबकी एंट्री और हिसाब पूरा करना होगा।'),

  cashAsk: (t: { savings: number; repayment: number; fine: number; newLoan: number; expected: number }) => line('आज कुल बचत {0}, किस्त {1}, जुर्माना {2}। नया लोन {3} दिया। डिब्बे में {4} होने चाहिए। पैसे गिनकर बताइए।',
    t.savings, t.repayment, t.fine, t.newLoan, t.expected),
  cashAskShort: (t: { expected: number }) => line('डिब्बे में {0} होने चाहिए। पैसे गिनकर बताइए।', t.expected),
  cashMatch: () => line('हिसाब मिल गया।'),
  cashDiff: (difference: number) => line('{0} रुपये ' + (difference < 0 ? 'कम' : 'ज़्यादा') + ' हैं। कारण बताइए।', Math.abs(difference)),
  reasonConfirm: (text: string) => line('आपने कारण बताया: ' + text + '। सही है?'),
  reasonSaved: () => line('कारण दर्ज हो गया।'),

  closing: () => line('मीटिंग खत्म करने के लिए बोलिए: मीटिंग खत्म करो।'),
  endConfirm: () => line('मीटिंग बंद होने के बाद कोई बदलाव नहीं होगा। बंद करें? हाँ या नहीं?'),
  ended: () => line('मीटिंग खत्म। धन्यवाद।'),
  yesOrNo: () => line('साफ़ बोलिए: हाँ या नहीं।'),
  reopen: (m: Member) => line(m.nameHindi + ' जी की एंट्री फिर से।'),

  askName: () => line('आपका नाम?'),
  balance: (m: Member, amount: number) => line(m.nameHindi + ' जी, आपका लोन {0} रुपये बाकी है।', amount),
  privateHint: () => line('फ़ोन कान के पास ले जाइए।'),
  saveFailed: () => line('दर्ज नहीं हो पाया। फ़ोन की मेमोरी जाँचिए।'),
};

export const T = P;
export { FIELD };
