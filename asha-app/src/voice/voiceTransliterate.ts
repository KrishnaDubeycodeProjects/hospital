/**
 * Offline spoken language detection, bidirectional EN <-> MR display name
 * transliteration, and ASHA domain term translation (Hindi / Marathi / English -> EN | MR).
 *
 * Keeps the app UI strictly English + Marathi while allowing ASHA workers to speak
 * naturally in English, Marathi, or Hindi across forms and search.
 */

export type SpokenLanguage = 'en' | 'mr' | 'hi';
export type TargetLanguage = 'en' | 'mr';

const HAS_DEVANAGARI = /[\u0900-\u097F]/;
const ONLY_ASCII_LATIN = /^[A-Za-z0-9\s.,'/\-]+$/;

const MR_SPECIFIC_RE =
  /[ळॲऑ]|(?:^|\s)(आहे|आहेत|नाही|नाहीत|माझे|माझं|त्याचे|तिचे|त्यांचे|तुमचे|मी|आम्ही|दोन|पाच|सहा|नऊ|दहा|वीस|तीस|चाळीस|पन्नास|शंभर|ताई|बाई|ताप|खोकला|अंगदुखी|डोकेदुखी|अशक्तपणा|कुटुंब|घर|शोधा|दाखवा|उघडा|मुलगा|मुलगी|आई|वडील|पत्नी|पती|गाव|फ्लॅट|मजला|इमारत|पूर्ण|भेट|आणि|किंवा)(?=\s|$|[.,!?।])/u;

const HI_SPECIFIC_RE =
  /[क़ख़ग़ज़ड़ढ़फ़य़]|(?:^|\s)(है|हैं|नहीं|नही|मेरा|मेरी|मेरे|उसका|उनका|हमारा|मैं|दो|पांच|पाँच|छह|छे|छः|नौ|दस|बीस|तीस|सौ|बुखार|खांसी|खाँसी|सिरदर्द|कमजोरी|दर्द|परिवार|मकान|खोजो|दिखाओ|खोलो|ढूंढो|बेटा|बेटी|माँ|मां|पिता|पति|बीवी|पत्नी|गांव|गाँव|मंजिल|मंज़िल|पूरा|नंबर|और|या|अथवा)(?=\s|$|[.,!?।])/u;

const ROMANIZED_MR_RE = /\b(naav|majhe|aahe|ahet|nahi|shodha|ghar|kutumb)\b/i;
const ROMANIZED_HI_RE = /\b(naam|nam|mera|meri|hai|hain|nahin|pariwar|makaan|khojo|dikhao|do|teen|paanch|chhah)\b/i;

/** Detect whether a spoken transcript is primarily English, Marathi, or Hindi. */
export function detectSpokenLanguage(input: string): SpokenLanguage {
  const s = (input || '').trim();
  if (!s) return 'en';
  if (HAS_DEVANAGARI.test(s)) {
    if (MR_SPECIFIC_RE.test(s)) return 'mr';
    if (HI_SPECIFIC_RE.test(s)) return 'hi';
    return 'mr';
  }
  if (ROMANIZED_MR_RE.test(s)) return 'mr';
  if (ROMANIZED_HI_RE.test(s)) return 'hi';
  if (ONLY_ASCII_LATIN.test(s)) return 'en';
  return 'en';
}

// Canonical [English, Marathi] pairs for common Indian / Maharashtra names & surnames.
const NAME_PAIRS: ReadonlyArray<readonly [string, string, ReadonlyArray<string>?]> = [
  ['Krishna', 'कृष्णा', ['krishana', 'krisna', 'क्रुष्णा']],
  ['Sunita', 'सुनीता', ['suneeta', 'सुनिता']],
  ['Patil', 'पाटील', ['pateel', 'पाटिल']],
  ['Radha', 'राधा'],
  ['Deshmukh', 'देशमुख'],
  ['Asha', 'आशा'],
  ['Kavita', 'कविता'],
  ['Savita', 'सविता'],
  ['Anita', 'अनिता', ['aneeta', 'अनीता']],
  ['Priya', 'प्रिया'],
  ['Meera', 'मीरा', ['mira', 'मिरा']],
  ['Seema', 'सीमा', ['sima', 'सिमा']],
  ['Geeta', 'गीता', ['gita']],
  ['Sita', 'सीता', ['seeta', 'सिता']],
  ['Ram', 'राम'],
  ['Shyam', 'श्याम'],
  ['Ramesh', 'रमेश'],
  ['Suresh', 'सुरेश'],
  ['Ganesh', 'गणेश'],
  ['Rajesh', 'राजेश'],
  ['Mahesh', 'महेश'],
  ['Dinesh', 'दिनेश'],
  ['Naresh', 'नरेश'],
  ['Yogesh', 'योगेश'],
  ['Umesh', 'उमेश'],
  ['Vijay', 'विजय'],
  ['Ajay', 'अजय'],
  ['Sanjay', 'संजय'],
  ['Rahul', 'राहुल'],
  ['Rohit', 'रोहित'],
  ['Amit', 'अमित'],
  ['Sumit', 'सुमित'],
  ['Anil', 'अनिल'],
  ['Sunil', 'सुनिल', ['सुनील']],
  ['Prakash', 'प्रकाश'],
  ['Sachin', 'सचिन'],
  ['Kiran', 'किरण'],
  ['Deepak', 'दीपक', ['dipak', 'दिपक']],
  ['Pooja', 'पूजा', ['puja', 'पुजा']],
  ['Neha', 'नेहा'],
  ['Sneha', 'स्नेहा'],
  ['Rekha', 'रेखा'],
  ['Lata', 'लता'],
  ['Laxmi', 'लक्ष्मी', ['lakshmi']],
  ['Sangita', 'संगीता', ['sangeeta']],
  ['Manisha', 'मनीषा', ['मनिषा']],
  ['Jyoti', 'ज्योती', ['ज्योति']],
  ['Swati', 'स्वाती', ['स्वाति']],
  ['Varsha', 'वर्षा'],
  ['Mangal', 'मंगल'],
  ['Shobha', 'शोभा'],
  ['Usha', 'उषा'],
  ['Sudha', 'सुधा'],
  ['Maya', 'माया'],
  ['Archana', 'अर्चना'],
  ['Vandana', 'वंदना'],
  ['Kalpana', 'कल्पना'],
  ['Priyanka', 'प्रियंका'],
  ['Ashwini', 'अश्विनी'],
  ['Vaishali', 'वैशाली'],
  ['Pallavi', 'पल्लवी'],
  ['Rupali', 'रुपाली'],
  ['Pratiksha', 'प्रतीक्षा'],
  ['Shweta', 'श्वेता'],
  ['Komal', 'कोमल'],
  ['Babita', 'बबिता', ['बबीता']],
  ['Suman', 'सुमन'],
  ['Kamala', 'कमला', ['kamla']],
  ['Sarita', 'सरिता'],
  ['Mamta', 'ममता'],
  ['Nandini', 'नंदिनी'],
  ['Aarti', 'आरती', ['arti']],
  ['Arjun', 'अर्जुन'],
  ['Karan', 'करण'],
  ['Rohan', 'रोहन'],
  ['Omkar', 'ओमकार'],
  ['Siddharth', 'सिद्धार्थ'],
  ['Pravin', 'प्रवीण', ['praveen', 'प्रविण']],
  ['Sandip', 'संदीप', ['sandeep', 'संदिप']],
  ['Santosh', 'संतोष'],
  ['Vikas', 'विकास'],
  ['Vishal', 'विशाल'],
  ['Akash', 'आकाश'],
  ['Manoj', 'मनोज'],
  ['Pankaj', 'पंकज'],
  ['Nitin', 'नितीन', ['नितिन']],
  ['Ashok', 'अशोक'],
  ['Mohan', 'मोहन'],
  ['Gopal', 'गोपाळ', ['गोपाल']],
  ['Kadam', 'कदम'],
  ['Jadhav', 'जाधव'],
  ['Shinde', 'शिंदे'],
  ['Pawar', 'पवार'],
  ['Kulkarni', 'कुलकर्णी'],
  ['Joshi', 'जोशी'],
  ['Chavan', 'चव्हाण'],
  ['More', 'मोरे'],
  ['Sawant', 'सावंत'],
  ['Gaikwad', 'गायकवाड'],
  ['Kale', 'काळे', ['काले']],
  ['Bhosale', 'भोसले', ['bhosle']],
  ['Salunkhe', 'साळुंखे'],
  ['Patel', 'पटेल'],
  ['Sharma', 'शर्मा'],
  ['Verma', 'वर्मा'],
  ['Gupta', 'गुप्ता'],
  ['Singh', 'सिंग', ['सिंह']],
  ['Yadav', 'यादव'],
  ['Dubey', 'दुबे', ['dube']],
  ['Tiwari', 'तिवारी'],
  ['Mishra', 'मिश्रा'],
  ['Pandey', 'पांडे'],
  ['Khan', 'खान'],
  ['Shaikh', 'शेख', ['sheikh']],
  ['Ansari', 'अन्सारी'],
  ['Devi', 'देवी'],
  ['Bai', 'बाई'],
  ['Kumari', 'कुमारी'],
  ['Kumar', 'कुमार'],
  ['Rao', 'राव'],
];

const EN_NAME_MAP = new Map<string, string>();
const MR_NAME_MAP = new Map<string, string>();

for (const [en, mr, aliases] of NAME_PAIRS) {
  EN_NAME_MAP.set(en.toLowerCase(), en);
  EN_NAME_MAP.set(mr, en);
  MR_NAME_MAP.set(en.toLowerCase(), mr);
  MR_NAME_MAP.set(mr, mr);
  if (aliases) {
    for (const a of aliases) {
      const key = HAS_DEVANAGARI.test(a) ? a : a.toLowerCase();
      if (!EN_NAME_MAP.has(key)) EN_NAME_MAP.set(key, en);
      if (!MR_NAME_MAP.has(key)) MR_NAME_MAP.set(key, mr);
    }
  }
}

const DEVA_VOWELS: Record<string, string> = {
  अ: 'a', आ: 'a', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri',
  ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', अॅ: 'a', ऑ: 'o',
};
const DEVA_MATRAS: Record<string, string> = {
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॅ': 'a', 'ॉ': 'o',
};
const DEVA_CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'ng',
  च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'ny',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm',
  य: 'y', र: 'r', ल: 'l', व: 'v', ळ: 'l',
  श: 'sh', ष: 'sh', स: 's', ह: 'h',
};

const SPECIAL_CONJUNCTS: Array<[string, string]> = [
  ['क्ष', 'ksh'],
  ['ज्ञ', 'gy'],
  ['त्र', 'tr'],
  ['श्र', 'shr'],
];

const VIRAMA = '्';
const ANUSVARA = 'ं';
const CHANDRABINDU = 'ँ';
const NUKTA = '़';

const titleCaseWord = (w: string) =>
  w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : '';

/** Clean rule-based Devanagari -> Latin display transliteration for unseen proper names. */
function devanagariWordToLatin(word: string): string {
  const chars = [...word];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1];
    const next2 = chars[i + 2];

    if (ch === ANUSVARA || ch === CHANDRABINDU) {
      out += 'n';
      continue;
    }
    if (ch === 'ः') {
      out += 'h';
      continue;
    }
    if (ch === NUKTA || ch === VIRAMA) continue;
    if (ch in DEVA_VOWELS) {
      out += DEVA_VOWELS[ch];
      continue;
    }
    if (ch in DEVA_CONSONANTS) {
      // Check known 2-consonant conjuncts (क्ष, ज्ञ, त्र, श्र)
      let base = DEVA_CONSONANTS[ch];
      let step = i;
      if (next === VIRAMA && next2) {
        const pair = ch + VIRAMA + next2;
        const found = SPECIAL_CONJUNCTS.find(([p]) => p === pair);
        if (found) {
          base = found[1];
          step = i + 2;
        }
      }
      out += base;
      i = step;
      const after = chars[i + 1];
      if (after === NUKTA) {
        i++;
      }
      const mod = chars[i + 1];
      if (mod === VIRAMA) {
        i++;
      } else if (mod && mod in DEVA_MATRAS) {
        out += DEVA_MATRAS[mod];
        i++;
      } else {
        // Inherent schwa: drop word-final schwa unless the whole word is a single consonant
        const isLast = i === chars.length - 1;
        if (!isLast || out.length <= 2) {
          out += 'a';
        }
      }
      continue;
    }
    out += ch;
  }
  return titleCaseWord(out);
}

const LATIN_CONSONANT_DIGRAPHS: Array<[string, string]> = [
  ['ksh', 'क्ष'], ['gya', 'ज्ञ'], ['shr', 'श्र'],
  ['chh', 'छ'], ['shh', 'ष'],
  ['kh', 'ख'], ['gh', 'घ'], ['ch', 'च'], ['jh', 'झ'],
  ['th', 'थ'], ['dh', 'ध'], ['ph', 'फ'], ['bh', 'भ'], ['sh', 'श'],
  ['ng', 'ंग'],
];

const LATIN_CONSONANT_SINGLES: Record<string, string> = {
  k: 'क', c: 'क', g: 'ग', j: 'ज', z: 'झ',
  t: 'त', d: 'द', n: 'न', p: 'प', f: 'फ', b: 'ब', m: 'म',
  y: 'य', r: 'र', l: 'ल', v: 'व', w: 'व', s: 'स', h: 'ह', q: 'क', x: 'क्स',
};

const LATIN_VOWEL_STANDALONE: Array<[string, string]> = [
  ['aa', 'आ'], ['ee', 'ई'], ['oo', 'ऊ'], ['ai', 'ऐ'], ['au', 'औ'],
  ['a', 'अ'], ['i', 'इ'], ['u', 'उ'], ['e', 'ए'], ['o', 'ओ'],
];

const LATIN_VOWEL_MATRAS: Array<[string, string]> = [
  ['aa', 'ा'], ['ee', 'ी'], ['oo', 'ू'], ['ai', 'ै'], ['au', 'ौ'],
  ['a', 'ा'], ['i', 'ि'], ['u', 'ु'], ['e', 'े'], ['o', 'ो'],
];

/** Clean rule-based Latin -> Devanagari display transliteration for unseen proper names. */
function latinWordToDevanagari(word: string): string {
  const s = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!s) return word;
  let i = 0;
  let out = '';

  const matchConsonant = (idx: number): { deva: string; len: number } | null => {
    for (const [dig, deva] of LATIN_CONSONANT_DIGRAPHS) {
      if (s.startsWith(dig, idx)) return { deva, len: dig.length };
    }
    const ch = s[idx];
    if (ch && ch in LATIN_CONSONANT_SINGLES) return { deva: LATIN_CONSONANT_SINGLES[ch], len: 1 };
    return null;
  };

  while (i < s.length) {
    // Handle nasal 'n' or 'm' directly before another consonant -> anusvara
    if ((s[i] === 'n' || s[i] === 'm') && i > 0 && i + 1 < s.length && matchConsonant(i + 1) && s[i + 1] !== s[i]) {
      out += ANUSVARA;
      i++;
      continue;
    }

    const cons = matchConsonant(i);
    if (cons) {
      out += cons.deva;
      i += cons.len;
      // Collapse geminate identical consonant letters like "tt" / "ll" safely
      if (i < s.length && s[i] === s[i - 1] && !'aeiou'.includes(s[i])) {
        out += VIRAMA + cons.deva;
        i++;
      }
      // Attach following vowel matra if present
      let matchedVowel = false;
      for (const [vw, matra] of LATIN_VOWEL_MATRAS) {
        if (s.startsWith(vw, i)) {
          // Short medial 'a' is the inherent Devanagari vowel (unless final consonant? Wait: "ram" won't reach here; "kavita" middle 'a' stays inherent)
          if (vw === 'a') {
            const atWordEnd = i + 1 === s.length;
            if (atWordEnd) out += 'ा';
          } else {
            out += matra;
          }
          i += vw.length;
          matchedVowel = true;
          break;
        }
      }
      if (!matchedVowel && i < s.length && matchConsonant(i)) {
        out += VIRAMA;
      }
      continue;
    }

    let matchedV = false;
    for (const [vw, stand] of LATIN_VOWEL_STANDALONE) {
      if (s.startsWith(vw, i)) {
        out += stand;
        i += vw.length;
        matchedV = true;
        break;
      }
    }
    if (!matchedV) {
      out += s[i];
      i++;
    }
  }
  return out;
}

/** Transliterates a personal / family name into clean English display text. */
export function toEnglishName(input: string): string {
  const s = (input || '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  return s
    .split(' ')
    .map((tok) => {
      const clean = tok.replace(/[।.,!?]+$/g, '');
      const key = HAS_DEVANAGARI.test(clean) ? clean : clean.toLowerCase();
      const mapped = EN_NAME_MAP.get(key);
      if (mapped) return mapped;
      if (HAS_DEVANAGARI.test(clean)) return devanagariWordToLatin(clean);
      return /^[a-z]/i.test(clean) ? titleCaseWord(clean) : clean;
    })
    .join(' ');
}

/** Transliterates a personal / family name into clean Marathi Devanagari text. */
export function toMarathiName(input: string): string {
  const s = (input || '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  return s
    .split(' ')
    .map((tok) => {
      const clean = tok.replace(/[.,!?।]+$/g, '');
      const key = HAS_DEVANAGARI.test(clean) ? clean : clean.toLowerCase();
      const mapped = MR_NAME_MAP.get(key);
      if (mapped) return mapped;
      if (HAS_DEVANAGARI.test(clean)) return clean;
      if (/^[a-z]+$/i.test(clean)) return latinWordToDevanagari(clean);
      return clean;
    })
    .join(' ');
}

interface PhraseEntry {
  en: string;
  mr: string;
  forms: ReadonlyArray<string>;
}

const PHRASE_TABLE: ReadonlyArray<PhraseEntry> = [
  // Statuses & visit outcomes
  { en: 'house locked', mr: 'घर बंद', forms: ['house locked', 'घर बंद', 'घर बंद आहे', 'मकान बंद', 'मकान बंद है'] },
  { en: 'follow-up needed', mr: 'पाठपुरावा', forms: ['follow-up needed', 'follow up needed', 'पाठपुरावा', 'फॉलो अप'] },
  { en: 'not available', mr: 'उपलब्ध नाही', forms: ['not available', 'उपलब्ध नाही', 'नहीं मिला', 'उपलब्ध नहीं', 'मिळाले नाही'] },
  { en: 'routine visit', mr: 'नियमित भेट', forms: ['routine visit', 'नियमित भेट', 'सामान्य जांच'] },
  { en: 'drive completed', mr: 'मोहीम पूर्ण', forms: ['drive completed', 'मोहीम पूर्ण', 'अभियान पूरा'] },
  { en: 'survey completed', mr: 'सर्वेक्षण पूर्ण', forms: ['survey completed', 'सर्वेक्षण पूर्ण', 'सर्वे पूरा'] },
  { en: 'counseling given', mr: 'समुपदेशन', forms: ['counseling given', 'समुपदेशन', 'सलाह दी'] },
  { en: 'completed', mr: 'पूर्ण', forms: ['completed', 'complete', 'पूर्ण', 'पूरा', 'पूरी', 'हो गया', 'झाले'] },

  // Relationships
  { en: 'head of family', mr: 'कुटुंबप्रमुख', forms: ['head of family', 'कुटुंबप्रमुख', 'मुखिया'] },
  { en: 'wife', mr: 'पत्नी', forms: ['wife', 'पत्नी', 'बीवी', 'बायको'] },
  { en: 'husband', mr: 'पती', forms: ['husband', 'पती', 'पति', 'नवरा'] },
  { en: 'son', mr: 'मुलगा', forms: ['son', 'मुलगा', 'बेटा', 'पुत्र'] },
  { en: 'daughter', mr: 'मुलगी', forms: ['daughter', 'मुलगी', 'बेटी', 'कन्या'] },
  { en: 'mother', mr: 'आई', forms: ['mother', 'mom', 'आई', 'माँ', 'मां', 'माता'] },
  { en: 'father', mr: 'वडील', forms: ['father', 'dad', 'वडील', 'पिता', 'बाप', 'पापा'] },

  // Symptoms & clinical words
  { en: 'high fever', mr: 'तीव्र ताप', forms: ['high fever', 'तीव्र ताप', 'तेज बुखार', 'तेज़ बुखार'] },
  { en: 'fever', mr: 'ताप', forms: ['fever', 'ताप', 'बुखार', 'तापाची'] },
  { en: 'cough', mr: 'खोकला', forms: ['cough', 'खोकला', 'खांसी', 'खाँसी'] },
  { en: 'headache', mr: 'डोकेदुखी', forms: ['headache', 'डोकेदुखी', 'डोकं दुखतंय', 'सिरदर्द', 'सरदर्द'] },
  { en: 'body pain', mr: 'अंगदुखी', forms: ['body pain', 'body ache', 'अंगदुखी', 'बदन दर्द', 'हाथ पैर में दर्द'] },
  { en: 'weakness', mr: 'अशक्तपणा', forms: ['weakness', 'अशक्तपणा', 'कमजोरी', 'कमज़ोरी'] },
  { en: 'dizziness', mr: 'चक्कर', forms: ['dizziness', 'चक्कर', 'चक्कर आना', 'चक्कर येणे'] },
  { en: 'bleeding', mr: 'रक्तस्त्राव', forms: ['bleeding', 'रक्तस्त्राव', 'खून बहना', 'रक्तस्राव'] },
  { en: 'swelling', mr: 'सूज', forms: ['swelling', 'सूज', 'सूजन'] },
  { en: 'pregnant', mr: 'गरोदर', forms: ['pregnant', 'गरोदर', 'गर्भवती'] },
  { en: 'tablets', mr: 'गोळ्या', forms: ['tablets', 'tablet', 'गोळ्या', 'गोळी', 'गोलियां', 'दवाई'] },
  { en: 'diabetes', mr: 'मधुमेह', forms: ['diabetes', 'sugar', 'मधुमेह', 'शुगर'] },
  { en: 'blood pressure', mr: 'रक्तदाब', forms: ['blood pressure', 'bp', 'रक्तदाब', 'बीपी'] },

  // Places & structure
  { en: 'hospital', mr: 'रुग्णालय', forms: ['hospital', 'रुग्णालय', 'दवाखाना', 'अस्पताल'] },
  { en: 'building', mr: 'इमारत', forms: ['building', 'इमारत', 'बिल्डिंग'] },
  { en: 'village', mr: 'गाव', forms: ['village', 'गाव', 'गांव', 'गाँव'] },
  { en: 'wing', mr: 'विंग', forms: ['wing', 'विंग'] },
  { en: 'floor', mr: 'मजला', forms: ['floor', 'मजला', 'मंजिल', 'मंज़िल'] },
  { en: 'flat', mr: 'फ्लॅट', forms: ['flat', 'फ्लॅट', 'फ्लैट'] },

  // Connectors
  { en: 'and', mr: 'आणि', forms: ['and', 'आणि', 'व', 'और', 'तथा'] },
  { en: 'not', mr: 'नाही', forms: ['not', 'no', 'नाही', 'नहीं', 'नही'] },
  { en: 'yes', mr: 'होय', forms: ['yes', 'होय', 'हाँ', 'हां'] },
  { en: 'is', mr: 'आहे', forms: ['is', 'आहे', 'है', 'हैं'] },
];

// Build flattened replacement pairs sorted longest form first.
const REPLACE_INDEX: Array<{ pattern: string; en: string; mr: string; isAscii: boolean }> = [];
for (const entry of PHRASE_TABLE) {
  for (const form of entry.forms) {
    REPLACE_INDEX.push({
      pattern: form,
      en: entry.en,
      mr: entry.mr,
      isAscii: /^[a-z0-9\s\-]+$/i.test(form),
    });
  }
}
REPLACE_INDEX.sort((a, b) => b.pattern.length - a.pattern.length);

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Translates common Hindi / Marathi / English ASHA clinical & field terms inside
 * free text into the target UI language ('en' or 'mr'), keeping unknown proper nouns/addresses intact.
 */
export function translateVoiceText(input: string, target: TargetLanguage): string {
  const original = (input || '').trim();
  if (!original) return '';

  let working = original;
  // Walk each phrase longest-first using explicit word/Devanagari boundary checks.
  for (const item of REPLACE_INDEX) {
    const replacement = target === 'mr' ? item.mr : item.en;
    const escaped = escapeRegExp(item.pattern);
    const re = item.isAscii
      ? new RegExp(`(?<=^|\\s|[.,;:(])${escaped}(?=$|\\s|[.,;:)])`, 'gi')
      : new RegExp(`(?<=^|\\s|[.,;:।(])${escaped}(?=$|\\s|[.,;:।)])`, 'gu');
    working = working.replace(re, replacement);
  }

  working = working.replace(/\s+/g, ' ').trim();
  if (target === 'en' && /^[a-z]/.test(working)) {
    working = working.charAt(0).toUpperCase() + working.slice(1);
  }
  return working;
}
