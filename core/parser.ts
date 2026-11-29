/*
 * Samooh Vaani - rule-based parser
 * Turns one transcript into an intent, money fields and amounts.
 * Deterministic and offline: this is the fast path and the keyless fallback.
 * The language model (server/understand.ts) only helps when these rules cannot
 * make sense of a sentence, and its answer goes through the same confirmation.
 */
import type { ParseResult, Roster, Member } from './types';

/** One classified word. `t` is its kind: num, scale, mod, field, loan, word, name, skip, amt or other. */
type Token = { t: string; [key: string]: any };

// ---- spelling keys -------------------------------------------------------
const isDev = (s: string) => /[ऀ-ॿ]/.test(s);
// Devanagari: drop nukta, chandrabindu, anusvara, visarga and joiners.
const devKey = (s: string) => s.normalize('NFD').replace(/[़ँंः‌‍]/g, '').normalize('NFC');
// Roman: only collapse doubled vowels. Accent variants are listed explicitly.
const romKey = (s: string) => s.toLowerCase().replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u');
const keyOf = (s: string) => (isDev(s) ? devKey(s) : romKey(s));

const LEX = new Map<string, Token>();
function add(words: string, entry: Token) {
  words.split(/\s+/).filter(Boolean).forEach((w) => LEX.set(keyOf(w), entry));
}

// ---- numbers 0-99: value, Roman spellings, Devanagari spellings ----------
// The first Devanagari spelling is the one the app speaks.
const UNITS: [number, string, string][] = [
  [0, 'shunya zero', 'शून्य जीरो ज़ीरो'],
  [1, 'ek ik', 'एक'], [2, 'do du dui', 'दो दु'], [3, 'teen tin', 'तीन'], [4, 'chaar char', 'चार'],
  [5, 'paanch panch paach pach', 'पाँच पांच'], [6, 'chhah chah chhe che cheh chhai', 'छह छः छे छै छ'],
  [7, 'saat sat', 'सात'], [8, 'aath ath', 'आठ'], [9, 'nau', 'नौ'], [10, 'das dus', 'दस'],
  [11, 'gyarah gyaarah gyara', 'ग्यारह'], [12, 'barah baarah bara', 'बारह'], [13, 'terah tera', 'तेरह'],
  [14, 'chaudah chauda', 'चौदह'], [15, 'pandrah pandra', 'पंद्रह पन्द्रह'], [16, 'solah sola', 'सोलह'],
  [17, 'satrah satra', 'सत्रह'], [18, 'atharah athara attharah', 'अठारह'], [19, 'unnis unees', 'उन्नीस'],
  [20, 'bees bis', 'बीस'], [21, 'ikkis ikkees', 'इक्कीस'], [22, 'baais bais', 'बाईस'], [23, 'teis teyis', 'तेईस'],
  [24, 'chaubis', 'चौबीस'], [25, 'pachchis pachis pacchis', 'पच्चीस'], [26, 'chhabbis chabbis', 'छब्बीस'],
  [27, 'sattais sataais', 'सत्ताईस'], [28, 'atthais athais', 'अट्ठाईस'], [29, 'untis unatis', 'उनतीस'],
  [30, 'tees tis', 'तीस'], [31, 'ikattis ikatis', 'इकतीस'], [32, 'battis', 'बत्तीस'], [33, 'taintis tentis', 'तैंतीस'],
  [34, 'chauntis', 'चौंतीस'], [35, 'paintis pentis', 'पैंतीस'], [36, 'chhattis chattis', 'छत्तीस'],
  [37, 'saintis', 'सैंतीस'], [38, 'adtis artis', 'अड़तीस'], [39, 'untalis', 'उनतालीस'], [40, 'chalis chaalis', 'चालीस'],
  [41, 'iktalis', 'इकतालीस'], [42, 'bayalis', 'बयालीस'], [43, 'taintalis', 'तैंतालीस'], [44, 'chavalis chauvalis', 'चवालीस'],
  [45, 'paintalis', 'पैंतालीस'], [46, 'chhiyalis', 'छियालीस'], [47, 'saintalis', 'सैंतालीस'], [48, 'adtalis', 'अड़तालीस'],
  [49, 'unchas', 'उनचास'], [50, 'pachas pachaas', 'पचास'], [51, 'ikyavan', 'इक्यावन'], [52, 'bavan baavan', 'बावन'],
  [53, 'tirpan', 'तिरपन'], [54, 'chauvan', 'चौवन'], [55, 'pachpan', 'पचपन'], [56, 'chhappan chappan', 'छप्पन'],
  [57, 'sattavan', 'सत्तावन'], [58, 'atthavan', 'अट्ठावन'], [59, 'unsath', 'उनसठ'], [60, 'saath sath', 'साठ'],
  [61, 'iksath', 'इकसठ'], [62, 'basath', 'बासठ'], [63, 'tirsath', 'तिरसठ'], [64, 'chaunsath', 'चौंसठ'],
  [65, 'painsath', 'पैंसठ'], [66, 'chhiyasath', 'छियासठ'], [67, 'sadsath', 'सड़सठ'], [68, 'adsath', 'अड़सठ'],
  [69, 'unhattar', 'उनहत्तर'], [70, 'sattar', 'सत्तर'], [71, 'ikhattar', 'इकहत्तर'], [72, 'bahattar', 'बहत्तर'],
  [73, 'tihattar', 'तिहत्तर'], [74, 'chauhattar', 'चौहत्तर'], [75, 'pachhattar', 'पचहत्तर'], [76, 'chhihattar', 'छिहत्तर'],
  [77, 'satattar', 'सतहत्तर'], [78, 'athhattar', 'अठहत्तर'], [79, 'unasi', 'उनासी'], [80, 'assi', 'अस्सी'],
  [81, 'ikyasi', 'इक्यासी'], [82, 'bayasi', 'बयासी'], [83, 'tirasi', 'तिरासी'], [84, 'chaurasi', 'चौरासी'],
  [85, 'pachasi', 'पचासी'], [86, 'chhiyasi', 'छियासी'], [87, 'sattasi', 'सत्तासी'], [88, 'atthasi', 'अट्ठासी'],
  [89, 'navasi', 'नवासी'], [90, 'nabbe', 'नब्बे'], [91, 'ikyanve', 'इक्यानवे'], [92, 'banve', 'बानवे'],
  [93, 'tiranve', 'तिरानवे'], [94, 'chauranve', 'चौरानवे'], [95, 'pachanve', 'पचानवे'], [96, 'chhiyanve', 'छियानवे'],
  [97, 'sattanve', 'सत्तानवे'], [98, 'atthanve', 'अट्ठानवे'], [99, 'ninyanve', 'निन्यानवे'],
];
const UNIT_WORD: string[] = [];
UNITS.forEach(([v, rom, dev]) => {
  add(rom + ' ' + dev, { t: 'num', v });
  UNIT_WORD[v] = dev.split(' ')[0];
});
const ENGLISH: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};
Object.keys(ENGLISH).forEach((w) => add(w, { t: 'num', v: ENGLISH[w] }));

// ---- scales and modifiers -------------------------------------------------
add('sau so sao sou hundred सौ सो हंड्रेड', { t: 'scale', v: 100 });
add('hazaar hazar hajaar hajar thousand हज़ार हजार थाउजेंड', { t: 'scale', v: 1000 });
add('lakh laakh lac लाख', { t: 'scale', v: 100000 });
add('dedh derh ded डेढ़', { t: 'mod', fixed: 1.5 });
add('dhai dhaai adhai ढाई अढ़ाई', { t: 'mod', fixed: 2.5 });
add('sava sawa सवा', { t: 'mod', off: 0.25 });
add('saadhe sadhe saarhe sarhe साढ़े', { t: 'mod', off: 0.5 });
add('paune pone paun पौने', { t: 'mod', off: -0.25 });

// ---- money fields ---------------------------------------------------------
// Includes the spellings Whisper actually writes for these words (बचट, बचचत, जुरमाना).
add('bachat bachhat bajat bacat bachath bachet saving savings jama बचत बचट बचचत बच्चत बचत् सेविंग सेविंग्स जमा', { t: 'field', f: 'savings' });
add('kisht kist kisth kisti kishti kishte kiste installment instalment emi किश्त किस्त किस्ती किश्ती किस्तें किश्तें किस्ते किश्ते इंस्टॉलमेंट इंस्टालमेंट ईएमआई', { t: 'field', f: 'repayment' });
add('jurmana jurmaana jurmane jurmaane jurmna fine dand penalty जुर्माना जुर्माने जुरमाना जुरमाने जुर्मना दंड दण्ड फाइन पेनल्टी', { t: 'field', f: 'fine' });
add('loan lon karz karza karj karja udhaar udhar rin लोन कर्ज कर्जा उधार ऋण', { t: 'loan' });

// ---- intent words ---------------------------------------------------------
const word = (list: string, w: string) => add(list, { t: 'word', w });
word('haan han ha haa yes hanji haanji bilkul हाँ हां हा हांजी बिल्कुल बिलकुल', 'haan');
word('dobara dubara phir fir phirse firse repeat दोबारा दुबारा फिर रिपीट', 'dobara');
word('ji जी', 'ji');
word('sahi sahih correct right सही करेक्ट', 'sahi');
word('theek thik ok okay ठीक ओके', 'theek');
word('nahi nahin nhi nahee na naa no mat नहीं नही ना नो मत', 'nahi');
word('galat ghalat galt wrong गलत', 'galat');
word('aayi aai ayi aaya aaye आई आयी आया आए आये', 'aayi');
word('kuch kuchh कुछ', 'kuch');
word('gair ger गैर', 'gair');
word('haazir hazir hajir हाज़िर हाजिर', 'haazir');
word('absent gairhaazir gairhazir anupasthit गैरहाजिर अनुपस्थित एब्सेंट', 'absent');
word('shuru suru start chalu शुरू शुरु स्टार्ट चालू', 'shuru');
word('khatam khatm samapt band end finish खत्म खतम समाप्त बंद बन्द', 'khatam');
word('kitna kitni kitne कितना कितनी कितने', 'kitna');
word('baaki baki bacha bachi bache bakaya बाकी बचा बची बचे बकाया', 'baaki');
word('badlo badal badalna badlna change बदलो बदल बदलना बदले', 'badlo');
word('naya nayi new नया नई नयी न्यू', 'naya');
word('diya diye dena chahiye chaahiye liya lena mila दिया दिये देना चाहिए लिया लेना मिला', 'give');
// Words that carry no meaning for us.
add('rupaye rupay rupee rupees rupaya rupiya rupe rupiye ka ki ke hai hain mera meri aaj aur and karo kar ko mein me se entry meeting baithak ' +
    'रुपये रुपए रुपया रूपये रूपए रुपे रुपिये रूपे का की के है हैं मेरा मेरी आज और करो को में से एंट्री इंट्री मीटिंग बैठक', { t: 'skip' });
// Fillers people add around a yes ("haan didi, aapne sahi bola"). They carry no
// meaning, and listing them lets a clear yes stay a yes (see `clearYes` below).
// "ही"/"hi" is deliberately absent: Whisper turned a fake microphone's noise
// into "haa hee", and that must not become a yes.
add('didi behen bahan behenji bahanji bhabhi bhaiya madam ekdum aapne apne maine bola kaha wahi yahi ye yah yeh to toh ho gaya gayi ' +
    'likho likh likha likhiye lo ab sab pura poora achha acha accha chalo bataya suna dijiye kijiye lijiye darj save barabar badhiya ' +
    'hmm hm h he dhanyavad dhanyawad shukriya karna karein kare kariye ' +
    'कर करें करे करना करिए दीजिये लीजिये कीजिये ' +
    'दीदी बहन बहनजी भाभी भैया मैडम एकदम आपने अपने मैंने बोला कहा वही यही ये यह तो हो गया गई लिखो लिख लिखा लिखिए लो अब सब पूरा ' +
    'अच्छा चलो बताया सुना दीजिए कीजिए लीजिए दर्ज सेव बराबर बढ़िया हम्म धन्यवाद शुक्रिया', { t: 'skip' });

// ---- tokenising -----------------------------------------------------------
function tokenize(text: string): string[] {
  let t = String(text || '').normalize('NFC').toLowerCase();
  t = t.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
  t = t.replace(/(\d),(?=\d)/g, '$1');
  t = t.replace(/₹/g, ' ').replace(/\brs\b\.?/g, ' ');
  t = t.replace(/(\d)([^\d\s])/g, '$1 $2').replace(/([^\d\s])(\d)/g, '$1 $2');
  t = t.replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ');
  return t.split(/\s+/).filter(Boolean);
}

function classify(tok: string, roster?: Roster): Token {
  if (/^\d+$/.test(tok)) return { t: 'num', v: Number(tok), digit: true };
  const k = keyOf(tok);
  if (roster) {
    for (const m of roster) {
      if (m.keys.includes(k)) return { t: 'name', id: m.id };
    }
  }
  return LEX.get(k) || { t: 'other', w: tok };
}

// Roster entries: { id, aliases: ['sunita', 'सुनीता'] }
function prepareRoster(members: Pick<Member, 'id' | 'aliases'>[]): Roster {
  return (members || []).map((m) => ({ id: m.id, keys: (m.aliases || []).map(keyOf) }));
}

// ---- amounts --------------------------------------------------------------
// Returns a whole number of rupees, or null when the run is not a valid amount.
function buildAmount(run: Token[]): number | null {
  let total = 0, cur: number | null = null, fixed: number | null = null, off: number | null = null;
  for (const k of run) {
    if (k.t === 'num') {
      cur = (cur === null ? 0 : cur) + k.v;
    } else if (k.t === 'mod') {
      if (k.fixed) fixed = k.fixed; else off = k.off;
    } else if (k.t === 'scale') {
      const m = fixed !== null ? fixed : (cur === null ? 1 : cur) + (off || 0);
      total += m * k.v;
      cur = null; fixed = null; off = null;
    }
  }
  if (fixed !== null || off !== null) return null; // "dedh" or "saadhe" with no scale after it
  if (cur !== null) total += cur;
  return Number.isInteger(total) ? total : null;
}

const NUMERIC = (k: Token) => k.t === 'num' || k.t === 'scale' || k.t === 'mod';

// Collapse runs of numeric tokens into single amount items.
function toItems(tokens: Token[]): Token[] {
  const items: Token[] = [];
  let run: Token[] = [];
  const flush = () => {
    if (!run.length) return;
    items.push({ t: 'amt', v: buildAmount(run) });
    run = [];
  };
  for (const k of tokens) {
    if (NUMERIC(k)) {
      // Two digit strings in a row ("100 500") are two amounts, not one.
      const last = run[run.length - 1];
      if (k.digit && last && last.t !== 'mod') flush();
      run.push(k);
    } else {
      flush();
      if (k.t !== 'skip') items.push(k);
    }
  }
  flush();
  return items;
}

// In "de do", "badal do", "kar do" the word "do" is a helper verb, not the number 2.
const HELPER_BEFORE_DO = new Set(['de', 'kar', 'bata', 'badal', 'likh', 'bol', 'rakh', 'jod', 'kaat', 'hata', 'bhar', 'suna',
  'दे', 'कर', 'बता', 'बदल', 'लिख', 'बोल', 'रख', 'जोड़', 'काट', 'हटा', 'भर', 'सुना'].map(keyOf));
const DO_KEYS = new Set(['do', 'दो'].map(keyOf));

// ---- main entry point -----------------------------------------------------
function parse(text: string, roster?: Roster): ParseResult {
  const raw = tokenize(text);
  const tokens = raw.map((t, i) => {
    if (i > 0 && DO_KEYS.has(keyOf(t)) && HELPER_BEFORE_DO.has(keyOf(raw[i - 1]))) return { t: 'skip' };
    return classify(t, roster);
  });
  const items = toItems(tokens);
  const words = new Set(items.filter((i) => i.t === 'word').map((i) => i.w));
  const has = (w) => words.has(w);
  const nameItem = items.find((i) => i.t === 'name');
  const memberId = nameItem ? nameItem.id : null;
  const hasLoanWord = items.some((i) => i.t === 'loan');
  const amounts = items.filter((i) => i.t === 'amt');
  const badAmount = amounts.some((a) => a.v === null);

  const result: ParseResult = {
    text: String(text || ''), intent: 'unknown', memberId,
    fields: {}, missing: [], unassigned: [], conflicts: [],
    loanUnclear: undefined, pureAmount: false, badAmount, words, source: 'rules',
    clear: items.every((i) => i.t !== 'other' && i.t !== 'amt'),
  };

  // A balance question never carries money, whatever else it contains.
  if (has('kitna') && (has('baaki') || hasLoanWord)) { result.intent = 'balance'; return result; }
  if (has('absent') || (has('gair') && has('haazir')) || (has('nahi') && has('aayi'))) { result.intent = 'absent'; return result; }
  if (has('kuch') && has('nahi')) { result.intent = 'nothing'; return result; }

  // Decide what each "loan" word means.
  const seq: Token[] = [];
  items.forEach((it, i) => {
    if (it.t !== 'loan') { seq.push(it); return; }
    const prev = items[i - 1], next = items[i + 1];
    if (next && next.t === 'field' && next.f === 'repayment') return; // "loan kisht 500" is a repayment
    const isNew = (prev && prev.t === 'word' && prev.w === 'naya') || has('give');
    seq.push(isNew ? { t: 'field', f: 'newLoan' } : { t: 'field', f: 'loanUnclear' });
  });

  // Attach amounts to field words.
  const used = new Set<number>();
  const setField = (f: string, v: number) => {
    if (f in result.fields && result.fields[f] !== v) { result.conflicts.push(f); return; }
    result.fields[f] = v;
  };
  const passable = (x: Token) => x.t === 'word' || x.t === 'other' || x.t === 'name';
  const waiting: number[] = [];
  seq.forEach((it, i) => {
    if (it.t !== 'field') return;
    let j = i + 1;
    while (j < seq.length && passable(seq[j])) j++;
    if (j < seq.length && seq[j].t === 'amt' && !used.has(j)) { used.add(j); setField(it.f, seq[j].v); }
    else waiting.push(i);
  });
  waiting.forEach((i) => {
    let j = i - 1;
    while (j >= 0 && passable(seq[j])) j--;
    if (j >= 0 && seq[j].t === 'amt' && !used.has(j)) { used.add(j); setField(seq[i].f, seq[j].v); }
    else if (!(seq[i].f in result.fields)) result.missing.push(seq[i].f);
  });
  seq.forEach((it, j) => { if (it.t === 'amt' && !used.has(j)) result.unassigned.push(it.v); });

  // "loan 500" with no sign of new-versus-repayment is handed back as unclear.
  if ('loanUnclear' in result.fields) { result.loanUnclear = result.fields.loanUnclear; delete result.fields.loanUnclear; }
  const lu = result.missing.indexOf('loanUnclear');
  if (lu >= 0) { result.missing.splice(lu, 1); result.loanUnclear = null; }

  result.pureAmount = result.unassigned.length === 1 && !badAmount && items.every((i) => i.t === 'amt');

  const hasEntry = Object.keys(result.fields).length > 0 || result.missing.length > 0 || result.loanUnclear !== undefined;
  if (hasEntry) result.intent = 'entry';
  else if (has('badlo') && memberId) result.intent = 'reopen';
  else if (has('shuru')) result.intent = 'start';
  else if (has('khatam')) result.intent = 'end';
  else if (result.unassigned.length && !badAmount) result.intent = 'amount';
  else if (has('dobara')) result.intent = 'repeat';
  else if (has('nahi') || has('galat')) result.intent = 'no';
  else if (clearYes(items)) result.intent = 'yes';
  else if (memberId) result.intent = 'name';
  return result;
}

// A yes saves an entry, so it must be unmistakable: a yes word, and nothing the
// rules do not recognise. "haa hee" (Whisper hearing noise) is not a yes; it
// goes back as "unknown" and the question is asked again.
const YES_WORDS = new Set(['haan', 'sahi', 'theek', 'ji']);
function clearYes(items: Token[]): boolean {
  let yes = false;
  for (const it of items) {
    if (it.t === 'word' && YES_WORDS.has(it.w)) yes = true;
    else if (it.t !== 'name') return false;
  }
  return yes;
}

// ---- number to spoken Hindi ----------------------------------------------
function toHindiWords(n: number): string {
  n = Math.round(Number(n) || 0);
  if (n === 0) return UNIT_WORD[0];
  const parts: string[] = [];
  const lakh = Math.floor(n / 100000); n %= 100000;
  const th = Math.floor(n / 1000); n %= 1000;
  const h = Math.floor(n / 100); n %= 100;
  if (lakh) parts.push(UNIT_WORD[lakh] + ' लाख');
  if (th) parts.push(UNIT_WORD[th] + ' हज़ार');
  if (h) parts.push(UNIT_WORD[h] + ' सौ');
  if (n) parts.push(UNIT_WORD[n]);
  return parts.join(' ');
}

export { parse, tokenize, prepareRoster, toHindiWords, keyOf };
