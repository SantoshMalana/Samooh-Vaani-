/*
 * Samooh Vaani - phrases
 * Every Hindi line the app speaks or shows, in one place so a Hindi speaker
 * can review them. Each phrase has two forms:
 *   say  - for the voice, with amounts as Hindi number words
 *   show - for the screen, with amounts as digits
 */
(function (root, factory) {
  const parser = typeof module === 'object' && module.exports ? require('./parser.js') : root.SVParser;
  const api = factory(parser);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SVPhrases = api;
})(typeof self !== 'undefined' ? self : this, function (parser) {
  'use strict';

  const words = parser.toHindiWords;
  const digits = (n) => Number(n).toLocaleString('en-IN');

  // line('बचत {0}', 100) -> { say: 'बचत एक सौ', show: 'बचत 100' }
  function line(tpl, ...nums) {
    return {
      say: tpl.replace(/\{(\d)\}/g, (_, i) => words(nums[i])),
      show: tpl.replace(/\{(\d)\}/g, (_, i) => digits(nums[i])),
    };
  }
  const join = (a, b) => ({ say: a.say + ' ' + b.say, show: a.show + ' ' + b.show });

  const FIELD = { savings: 'बचत', repayment: 'किस्त', newLoan: 'नया लोन', fine: 'जुर्माना' };
  const FIELD_ORDER = ['savings', 'repayment', 'newLoan', 'fine'];

  const P = {
    FIELD, join,

    sayStart: () => line('बोलिए: मीटिंग शुरू करो।'),
    intro: (cash) => line('मीटिंग शुरू। डिब्बे में {0} रुपये हैं।', cash),
    call: (m) => line(m.nameHindi + ' जी, बोलिए।'),

    readback(m, entry, loanAfter) {
      const parts = [], nums = [];
      FIELD_ORDER.forEach((f) => {
        if (entry[f] > 0) { parts.push(FIELD[f] + ' {' + nums.length + '}'); nums.push(entry[f]); }
      });
      const body = parts.length ? parts.join(', ') : 'आज कुछ नहीं';
      nums.push(loanAfter);
      return line(m.nameHindi + ': ' + body + '। लोन बाकी {' + (nums.length - 1) + '}। सही है?', ...nums);
    },

    saved: () => line('दर्ज हो गया।'),
    absentSaved: (m) => line(m.nameHindi + ' जी नहीं आईं। दर्ज हो गया।'),
    whatWrong: () => line('क्या गलत है?'),
    askField: (f) => line(FIELD[f] + (f === 'newLoan' || f === 'fine' ? ' कितना?' : ' कितनी?')),
    askWhich: (amount) => line('{0} रुपये किस लिए हैं? बचत, किस्त, नया लोन या जुर्माना?', amount),
    askLoanKind: () => line('यह नया लोन है या किस्त?'),
    tooBig: () => line('यह रकम ज़्यादा लग रही है। फिर से बोलिए।'),
    notHeard: () => line('आवाज़ नहीं आई, फ़ोन पास लाकर फिर से बोलिए।'),
    again: () => line('रकम फिर से बोलिए।'),
    cashFirst: () => line('पहले सबकी एंट्री और हिसाब पूरा करना होगा।'),

    cashAsk: (t) => line('आज कुल बचत {0}, किस्त {1}, जुर्माना {2}। नया लोन {3} दिया। डिब्बे में {4} होने चाहिए। पैसे गिनकर बताइए।',
      t.savings, t.repayment, t.fine, t.newLoan, t.expected),
    cashAskShort: (t) => line('डिब्बे में {0} होने चाहिए। पैसे गिनकर बताइए।', t.expected),
    cashMatch: () => line('हिसाब मिल गया।'),
    cashDiff: (difference) => line('{0} रुपये ' + (difference < 0 ? 'कम' : 'ज़्यादा') + ' हैं। कारण बताइए।', Math.abs(difference)),
    reasonConfirm: (text) => line('आपने कारण बताया: ' + text + '। सही है?'),
    reasonSaved: () => line('कारण दर्ज हो गया।'),

    closing: () => line('मीटिंग खत्म करने के लिए बोलिए: मीटिंग खत्म करो।'),
    ended: () => line('मीटिंग खत्म। धन्यवाद।'),
    reopen: (m) => line(m.nameHindi + ' जी की एंट्री फिर से।'),

    askName: () => line('आपका नाम?'),
    balance: (m, amount) => line(m.nameHindi + ' जी, आपका लोन {0} रुपये बाकी है।', amount),
    privateHint: () => line('फ़ोन कान के पास ले जाइए।'),
    saveFailed: () => line('दर्ज नहीं हो पाया। फ़ोन की मेमोरी जाँचिए।'),
  };
  return P;
});
