/**
 * Smart extraction of a spoken answer into the shape a form field needs.
 *
 *   "मेरा नंबर है 88509 34544"         → phone   → "8850934544"
 *   "my number is 9 8 double 6 543210" → phone   → "9866543210"
 *   "मेरा नाम सुनीता देवी है"           → name    → "सुनीता देवी"
 *   "माझे नाव सुनीता पाटील आहे"          → name    → "सुनीता पाटील"
 *   "वय अठ्ठावीस वर्षे"                → age     → "28"
 *   "एकशे वीस बाय ऐंशी"               → bp      → "120/80"
 *   "हीमोग्लोबिन 6 पॉइंट 8"              → decimal → "6.8"
 *   "घर क्रमांक १२ अ"                  → house   → "12 अ"
 *
 * Works fully offline (pure string rules, no cloud model).
 * Supports Hindi, Marathi, Hinglish, and English phrasing.
 */

export type VoiceKind =
  | 'phone' // 10-digit Indian mobile
  | 'name' // person / head-of-family name
  | 'age' // whole years, 0–120
  | 'number' // whole count (attendees, tablets)
  | 'house' // house number, may carry an English or Devanagari wing/letter (12A, 12 अ)
  | 'decimal' // Hb, weight, measurement
  | 'bp' // systolic/diastolic
  | 'text' // short free text (village, venue, address) — replaced on re-speak
  | 'long'; // comments / notes — appended on re-speak

/** Short fields are replaced when the worker speaks again; comment fields keep growing. */
export const appendsOnRespeak = (kind: VoiceKind) => kind === 'long';

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
};

// Single digits (0–9) in Hindi, Marathi, Hinglish, and English for digit-by-digit phone dictation.
const SINGLE_DIGIT_WORDS: Record<string, string> = {
  zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  shunya: '0', ek: '1', do: '2', teen: '3', char: '4', chaar: '4',
  paanch: '5', panch: '5', chhe: '6', che: '6', saat: '7', aath: '8', nau: '9',
  'शून्य': '0', 'जीरो': '0', 'ज़ीरो': '0', 'झिरो': '0', 'झीरो': '0',
  'एक': '1', 'दो': '2', 'तीन': '3', 'चार': '4', 'पांच': '5', 'पाँच': '5',
  'छह': '6', 'छः': '6', 'छे': '6', 'सात': '7', 'आठ': '8', 'नौ': '9',
  'दोन': '2', 'पाच': '5', 'सहा': '6', 'नऊ': '9',
};

const REPEAT_WORDS: Record<string, number> = {
  double: 2, triple: 3, 'डबल': 2, 'ट्रिपल': 3, 'दुहेरी': 2,
};

const DECIMAL_WORDS = ['point', 'dot', 'पॉइंट', 'पॉईंट', 'प्वाइंट', 'दशमलव', 'दशांश', 'पूर्णांक'];
const AMBIGUOUS_OR_WORDS = new Set(['or', 'किंवा', 'वा', 'या', 'अथवा']);

const EN_UNITS: Record<string, number> = {
  zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4,
  five: 5, six: 6, seven: 7, eight: 8, nine: 9,
};
const EN_TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const EN_TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

// Hindi & Marathi number words (0–100 + common hundreds/fractions).
const HI_MR_NUMBERS: Record<string, number> = {
  'शून्य': 0, 'जीरो': 0, 'ज़ीरो': 0, 'झिरो': 0, 'झीरो': 0,
  'एक': 1, 'दो': 2, 'दोन': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'पाच': 5,
  'छह': 6, 'छः': 6, 'छे': 6, 'सहा': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'नऊ': 9,
  'दस': 10, 'दहा': 10, 'ग्यारह': 11, 'अकरा': 11, 'बारह': 12, 'बारा': 12,
  'तेरह': 13, 'तेरा': 13, 'चौदह': 14, 'चौदा': 14, 'पंद्रह': 15, 'पंधरा': 15,
  'सोलह': 16, 'सोळा': 16, 'सत्रह': 17, 'सतरा': 17, 'अठारह': 18, 'अठरा': 18, 'आठरा': 18,
  'उन्नीस': 19, 'एकोणीस': 19, 'एकोणवीस': 19,
  'बीस': 20, 'वीस': 20, 'इक्कीस': 21, 'एकवीस': 21, 'बाईस': 22, 'बावीस': 22,
  'तेईस': 23, 'तेवीस': 23, 'चौबीस': 24, 'चोवीस': 24, 'पच्चीस': 25, 'पंचवीस': 25, 'पंचेवीस': 25,
  'छब्बीस': 26, 'सव्वीस': 26, 'सविस': 26, 'सत्ताईस': 27, 'सत्तावीस': 27, 'सत्ताविस': 27,
  'अट्ठाईस': 28, 'अठ्ठावीस': 28, 'अठ्ठाविस': 28, 'उनतीस': 29, 'एकोणतीस': 29,
  'तीस': 30, 'इकतीस': 31, 'एकतीस': 31, 'बत्तीस': 32, 'तैंतीस': 33, 'तेहतीस': 33, 'तेहेतीस': 33,
  'चौंतीस': 34, 'चौतीस': 34, 'पैंतीस': 35, 'पस्तीस': 35, 'छत्तीस': 36,
  'सैंतीस': 37, 'सदतीस': 37, 'सदोतीस': 37, 'अड़तीस': 38, 'अडतीस': 38, 'अठतीस': 38,
  'उनतालीस': 39, 'एकोणचाळीस': 39,
  'चालीस': 40, 'चाळीस': 40, 'चाळिस': 40, 'इकतालीस': 41, 'एक्केचाळीस': 41, 'एकचाळीस': 41,
  'बयालीस': 42, 'बेचाळीस': 42, 'तैंतालीस': 43, 'त्रेचाळीस': 43, 'त्रेचाळिस': 43,
  'चौवालीस': 44, 'चव्वेचाळीस': 44, 'चौरेचाळीस': 44, 'पैंतालीस': 45, 'पंचेचाळीस': 45,
  'छियालीस': 46, 'शेहेचाळीस': 46, 'शेचाळीस': 46, 'सैंतालीस': 47, 'सत्तेचाळीस': 47,
  'अड़तालीस': 48, 'अठ्ठेचाळीस': 48, 'उनचास': 49, 'एकोणपन्नास': 49,
  'पचास': 50, 'पन्नास': 50, 'इक्यावन': 51, 'एक्कावन्न': 51, 'एकावन्न': 51,
  'बावन': 52, 'बावन्न': 52, 'तिरपन': 53, 'त्रेपन्न': 53, 'चौवन': 54, 'चोपन्न': 54,
  'पचपन': 55, 'पंचावन्न': 55, 'छप्पन': 56, 'छप्पन्न': 56, 'सत्तावन': 57, 'सत्तावन्न': 57,
  'अट्ठावन': 58, 'अठ्ठावन्न': 58, 'उनसठ': 59, 'एकोणसाठ': 59,
  'साठ': 60, 'इकसठ': 61, 'एकसष्ट': 61, 'बासठ': 62, 'बासष्ट': 62, 'तिरसठ': 63, 'त्रेसष्ट': 63,
  'चौंसठ': 64, 'चौसष्ट': 64, 'पैंसठ': 65, 'पासष्ट': 65, 'छियासठ': 66, 'सहासष्ट': 66,
  'सड़सठ': 67, 'सदुसष्ट': 67, 'अड़सठ': 68, 'अडुसष्ट': 68, 'उनहत्तर': 69, 'एकोणसत्तर': 69,
  'सत्तर': 70, 'इकहत्तर': 71, 'एक्काहत्तर': 71, 'एकाहत्तर': 71, 'बहत्तर': 72, 'बाहत्तर': 72,
  'तिहत्तर': 73, 'त्र्याहत्तर': 73, 'चौहत्तर': 74, 'चौऱ्याहत्तर': 74, 'चौर्याहत्तर': 74,
  'पचहत्तर': 75, 'पंच्याहत्तर': 75, 'पंचाहत्तर': 75, 'छिहत्तर': 76, 'शहात्तर': 76, 'शहाहत्तर': 76,
  'सतहत्तर': 77, 'सत्याहत्तर': 77, 'सत्त्याहत्तर': 77, 'अठहत्तर': 78, 'अठ्ठ्याहत्तर': 78, 'अठ्ठयाहत्तर': 78,
  'उनासी': 79, 'एकोणऐंशी': 79, 'एकोणऐशी': 79,
  'अस्सी': 80, 'ऐंशी': 80, 'ऐशी': 80, 'इक्यासी': 81, 'एक्क्याऐंशी': 81, 'एकाऐंशी': 81, 'एक्याऐंशी': 81,
  'बयासी': 82, 'ब्याऐंशी': 82, 'ब्याऐशी': 82, 'तिरासी': 83, 'त्र्याऐंशी': 83, 'त्र्याऐशी': 83,
  'चौरासी': 84, 'चौऱ्याऐंशी': 84, 'चौर्याऐंशी': 84, 'पचासी': 85, 'पंच्याऐंशी': 85, 'पंच्याऐशी': 85,
  'छियासी': 86, 'शहाऐंशी': 86, 'शहाऐशी': 86, 'सतासी': 87, 'सत्याऐंशी': 87, 'सत्त्याऐंशी': 87,
  'अठासी': 88, 'अठ्ठ्याऐंशी': 88, 'अठ्ठ्याऐशी': 88, 'नवासी': 89, 'एकोणनव्वद': 89,
  'नब्बे': 90, 'नव्वद': 90, 'इक्यानवे': 91, 'एक्क्याण्णव': 91, 'एक्याण्णव': 91,
  'बानवे': 92, 'ब्याण्णव': 92, 'तिरानवे': 93, 'त्र्याण्णव': 93, 'चौरानवे': 94, 'चौऱ्याण्णव': 94, 'चौर्याण्णव': 94,
  'पचानवे': 95, 'पंच्याण्णव': 95, 'छियानवे': 96, 'शहाण्णव': 96, 'सत्तानवे': 97, 'सत्याण्णव': 97, 'सत्त्याण्णव': 97,
  'अट्ठानवे': 98, 'अठ्ठ्याण्णव': 98, 'अठ्ठ्याणव': 98, 'निन्यानवे': 99, 'नव्व्याण्णव': 99, 'नव्याण्णव': 99,
  'सौ': 100, 'शंभर': 100,
};

const MR_HUNDRED_PREFIXES: Record<string, number> = {
  'एकशे': 100, 'दोनशे': 200, 'तीनशे': 300, 'चारशे': 400, 'पाचशे': 500,
};

const FRACTIONS: Record<string, number> = {
  'दीड': 1.5, 'डेढ़': 1.5, 'अडीच': 2.5, 'ढाई': 2.5,
};

/** Devanagari numerals → ASCII, unify spacing. */
export function normalizeDigits(input: string): string {
  return (input || '').replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] || d);
}

const stripEdgePunct = (token: string): string =>
  token.replace(/^[“”"'`.,!?।;:]+|[“”"'`.,!?।;:]+$/g, '');

function parseWordCardinal(token: string): number | undefined {
  if (token in EN_UNITS) return EN_UNITS[token];
  if (token in EN_TEENS) return EN_TEENS[token];
  if (token in EN_TENS) return EN_TENS[token];
  if (token in HI_MR_NUMBERS) return HI_MR_NUMBERS[token];
  if (token in MR_HUNDRED_PREFIXES) return MR_HUNDRED_PREFIXES[token];
  for (const [prefix, hundreds] of Object.entries(MR_HUNDRED_PREFIXES)) {
    if (token.startsWith(prefix) && token.length > prefix.length) {
      const rest = token.slice(prefix.length);
      if (rest in HI_MR_NUMBERS && HI_MR_NUMBERS[rest] < 100) {
        return hundreds + HI_MR_NUMBERS[rest];
      }
    }
  }
  return undefined;
}

/**
 * Converts spoken single digits and multi-digit number words in Hindi/Marathi/English
 * into normalized numeric tokens inside a sentence for measurement/count extraction.
 */
function normalizeSpokenNumbers(input: string): string {
  const rawTokens = normalizeDigits(input)
    .toLowerCase()
    .replace(/\//g, ' / ')
    .replace(/([a-z\u0900-\u097f]+)(\d+)/gi, '$1 $2')
    .split(/\s+/)
    .filter(Boolean);

  const out: string[] = [];

  for (let i = 0; i < rawTokens.length; i++) {
    const t = stripEdgePunct(rawTokens[i]);
    if (!t) continue;

    if (t in FRACTIONS) {
      out.push(String(FRACTIONS[t]));
      continue;
    }
    if ((t === 'साडे' || t === 'साढ़े' || t === 'सव्वा' || t === 'सवा' || t === 'पावणे' || t === 'पौने') && i + 1 < rawTokens.length) {
      const nextTok = stripEdgePunct(rawTokens[i + 1]);
      const baseNum = /^\d+$/.test(nextTok) ? Number(nextTok) : parseWordCardinal(nextTok);
      if (baseNum !== undefined) {
        const val =
          t === 'साडे' || t === 'साढ़े'
            ? baseNum + 0.5
            : t === 'सव्वा' || t === 'सवा'
            ? baseNum + 0.25
            : baseNum - 0.25;
        out.push(String(val));
        i++;
        continue;
      }
    }

    if (DECIMAL_WORDS.includes(t)) {
      out.push('.');
      continue;
    }

    if (t in MR_HUNDRED_PREFIXES) {
      let total = MR_HUNDRED_PREFIXES[t];
      if (i + 1 < rawTokens.length) {
        const nextTok = stripEdgePunct(rawTokens[i + 1]);
        const nextNum = /^\d+$/.test(nextTok) ? Number(nextTok) : parseWordCardinal(nextTok);
        if (nextNum !== undefined && nextNum > 0 && nextNum < 100) {
          total += nextNum;
          i++;
        }
      }
      out.push(String(total));
      continue;
    }

    // Hindi "एक सौ बीस" / "दो सौ दस"
    if ((t === 'एक' || t === 'दो' || t === 'तीन' || t === 'चार' || t === 'पांच' || t === 'पाँच') && i + 1 < rawTokens.length && stripEdgePunct(rawTokens[i + 1]) === 'सौ') {
      const mult = HI_MR_NUMBERS[t] ?? 1;
      let total = mult * 100;
      let j = i + 2;
      if (j < rawTokens.length) {
        const remTok = stripEdgePunct(rawTokens[j]);
        const remNum = /^\d{1,2}$/.test(remTok) ? Number(remTok) : parseWordCardinal(remTok);
        if (remNum !== undefined && remNum > 0 && remNum < 100) {
          total += remNum;
          j++;
        }
      }
      out.push(String(total));
      i = j - 1;
      continue;
    }

    if (t in EN_UNITS) {
      const unit = EN_UNITS[t];
      const nextRaw = i + 1 < rawTokens.length ? stripEdgePunct(rawTokens[i + 1]) : '';
      if (nextRaw === 'hundred' && unit > 0) {
        let total = unit * 100;
        let j = i + 2;
        if (j < rawTokens.length && stripEdgePunct(rawTokens[j]) === 'and') j++;
        if (j < rawTokens.length) {
          const remTok = stripEdgePunct(rawTokens[j]);
          if (/^\d{1,2}$/.test(remTok)) {
            total += Number(remTok);
            j++;
          } else {
            const w1 = parseWordCardinal(remTok);
            if (w1 !== undefined && w1 > 0 && w1 < 100) {
              total += w1;
              j++;
              if (w1 >= 20 && w1 % 10 === 0 && j < rawTokens.length) {
                const w2Tok = stripEdgePunct(rawTokens[j]);
                if (w2Tok in EN_UNITS && EN_UNITS[w2Tok] > 0) {
                  total += EN_UNITS[w2Tok];
                  j++;
                }
              }
            }
          }
        }
        out.push(String(total));
        i = j - 1;
        continue;
      }
      if ((unit === 1 || unit === 2) && nextRaw && (nextRaw in EN_TEENS || nextRaw in EN_TENS)) {
        const second = EN_TEENS[nextRaw] ?? EN_TENS[nextRaw];
        let total = unit * 100 + second;
        let j = i + 2;
        if (nextRaw in EN_TENS && j < rawTokens.length) {
          const w2Tok = stripEdgePunct(rawTokens[j]);
          if (w2Tok in EN_UNITS && EN_UNITS[w2Tok] > 0) {
            total += EN_UNITS[w2Tok];
            j++;
          }
        }
        out.push(String(total));
        i = j - 1;
        continue;
      }
      out.push(String(unit));
      continue;
    }

    if (t === 'hundred' || t === 'सौ') {
      let total = 100;
      let j = i + 1;
      if (j < rawTokens.length && stripEdgePunct(rawTokens[j]) === 'and') j++;
      if (j < rawTokens.length) {
        const remTok = stripEdgePunct(rawTokens[j]);
        const w1 = /^\d{1,2}$/.test(remTok) ? Number(remTok) : parseWordCardinal(remTok);
        if (w1 !== undefined && w1 > 0 && w1 < 100) {
          total += w1;
          j++;
        }
      }
      out.push(String(total));
      i = j - 1;
      continue;
    }

    if (t in EN_TENS) {
      let total = EN_TENS[t];
      if (i + 1 < rawTokens.length) {
        const nextTok = stripEdgePunct(rawTokens[i + 1]);
        if (nextTok in EN_UNITS && EN_UNITS[nextTok] > 0) {
          total += EN_UNITS[nextTok];
          i++;
        }
      }
      out.push(String(total));
      continue;
    }

    const card = parseWordCardinal(t);
    if (card !== undefined) {
      out.push(String(card));
      continue;
    }

    out.push(t);
  }

  return out.join(' ');
}

/** Spoken digits ("double nine", "आठ आठ", "नऊ आठ ...") for digit-by-digit phone dictation. */
function phoneWordsToDigits(input: string): string {
  const tokens = normalizeDigits(input).toLowerCase().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = stripEdgePunct(tokens[i]);
    if (!t) continue;
    const repeat = REPEAT_WORDS[t];
    if (repeat && i + 1 < tokens.length) {
      const next = stripEdgePunct(tokens[i + 1]);
      const digit = SINGLE_DIGIT_WORDS[next] ?? (/^\d$/.test(next) ? next : undefined);
      if (digit !== undefined) {
        out.push(digit.repeat(repeat));
        i++;
        continue;
      }
    }
    if (t in SINGLE_DIGIT_WORDS) {
      out.push(SINGLE_DIGIT_WORDS[t]);
      continue;
    }
    const card = parseWordCardinal(t);
    if (card !== undefined && card >= 10 && card <= 99) {
      if (t in EN_TENS && i + 1 < tokens.length) {
        const u = SINGLE_DIGIT_WORDS[stripEdgePunct(tokens[i + 1])];
        if (u && u !== '0') {
          out.push(String(card + Number(u)));
          i++;
          continue;
        }
      }
      out.push(String(card));
      continue;
    }
    out.push(t);
  }
  return out.join(' ');
}

const clean = (s: string) =>
  (s || '')
    .replace(/[“”"'`]/g, '')
    .replace(/[.,!?।;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function hasAmbiguousMarker(spoken: string): boolean {
  const tokens = normalizeDigits(spoken).toLowerCase().split(/\s+/).map(stripEdgePunct);
  return tokens.some((t) => AMBIGUOUS_OR_WORDS.has(t));
}

export function extractPhone(spoken: string): string {
  if (!spoken || hasAmbiguousMarker(spoken)) return '';
  let digits = phoneWordsToDigits(spoken).replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length !== 10 || /^(\d)\1{9}$/.test(digits)) return '';
  return digits;
}

// Lead-in phrases spoken before a name ("मेरा नाम …", "my name is …", "माझे नाव …").
const NAME_MARKERS = [
  'my name is', 'her name is', 'his name is', 'the name is', 'name is', 'naam hai', 'naam',
  'मुखिया का नाम', 'मेरा नाम', 'मेरी नाम', 'इनका नाम', 'इसका नाम', 'उनका नाम', 'उसका नाम', 'नाम है', 'नाम',
  'माझे नाव', 'माझं नाव', 'त्यांचे नाव', 'त्याचे नाव', 'तिचे नाव', 'याचे नाव', 'नाव आहे', 'नाव',
];
const NAME_LEADING_FILLERS = /^(is|hai|है|हैं|आहे|जी|ji|this is|i am|मैं|मी)\s+/i;
const NAME_TRAILING_FILLERS = /\s+(है|हैं|आहे|हे|जी|ji|hai|hain|है जी)$/i;
const NAME_POSSESSIVE_TAIL = /\s+(मेरा|मेरी|इनका|उनका|माझे|माझं)$/;

/** Last index of `phrase` as whole words (so "नाम" never matches inside "नामदेव"); -1 if absent. */
function findWholePhrase(haystack: string, phrase: string): number {
  let from = haystack.length;
  while (from >= 0) {
    const at = haystack.lastIndexOf(phrase, from);
    if (at < 0) return -1;
    const before = at === 0 ? ' ' : haystack[at - 1];
    const after = haystack[at + phrase.length] ?? ' ';
    if (/\s/.test(before) && /[\s,.:।]/.test(after)) return at;
    from = at - 1;
  }
  return -1;
}

export function extractName(spoken: string): string {
  let s = clean(normalizeDigits(spoken));
  const lower = s.toLowerCase();
  for (const marker of NAME_MARKERS) {
    const at = findWholePhrase(lower, marker);
    if (at < 0) continue;
    const after = s.slice(at + marker.length).trim();
    const before = s.slice(0, at).trim();
    // "मेरा नाम सुनीता है" → after; "सुनीता देवी मेरा नाम है" → before
    const afterStripped = after
      .replace(NAME_LEADING_FILLERS, '')
      .replace(NAME_TRAILING_FILLERS, '')
      .replace(/^(है|आहे|is)$/i, '')
      .trim();
    s = afterStripped || before.replace(NAME_POSSESSIVE_TAIL, '').trim();
    break;
  }
  for (let i = 0; i < 2; i++) s = s.replace(NAME_LEADING_FILLERS, '').replace(NAME_TRAILING_FILLERS, '');
  // Keep letters (any script), combining marks, spaces, dots; drop digits and stray symbols.
  s = s.replace(/[^\p{L}\p{M}\s.]/gu, ' ').replace(/\s+/g, ' ').trim();
  // Title-case Latin words ("sunita devi" → "Sunita Devi"); Devanagari has no case.
  return s.replace(/\b([a-z])([a-z]*)/g, (_m, a: string, b: string) => a.toUpperCase() + b);
}

/** Extract single clear integer when unambiguous; rejects negatives, decimals, and multiple conflicting numbers. */
function singleUnambiguousInteger(spoken: string): number | null {
  if (!spoken || hasAmbiguousMarker(spoken)) return null;
  const normalized = normalizeSpokenNumbers(spoken);
  if (/-\s*\d/.test(normalized)) return null;
  if (/(?:^|\s)\.\s*\d|\d\s*\.\s*\d/.test(normalized)) return null;
  const nums = normalized.match(/\b\d+\b/g);
  if (!nums || nums.length !== 1) return null;
  return Number(nums[0]);
}

export function extractAge(spoken: string): string {
  const n = singleUnambiguousInteger(spoken);
  return n !== null && n >= 0 && n <= 120 ? String(n) : '';
}

const HOUSE_FILLER_WORDS = new Set([
  'house', 'number', 'no', 'घर', 'मकान', 'क्रमांक', 'नंबर', 'आहे', 'हे', 'है',
]);

export function extractHouse(spoken: string): string {
  if (!spoken || hasAmbiguousMarker(spoken)) return '';
  const norm = normalizeSpokenNumbers(spoken).replace(/(\d+)([A-Za-z\u0900-\u097f])/gu, '$1 $2');
  const tokens = norm.split(/\s+/).map(stripEdgePunct).filter(Boolean);
  const meaningful = tokens.filter((t) => !HOUSE_FILLER_WORDS.has(t));

  const slashMatch = norm.match(/(?:^|\s)(\d+)\s*\/\s*([A-Za-z]|[\u0905-\u0939\u0972-\u097f][\u093e-\u094d\u0902\u0903]?)(?=\s|$)/u);
  if (slashMatch) {
    const num = Number(slashMatch[1]);
    if (num <= 0) return '';
    const suffix = /[a-z]/i.test(slashMatch[2]) ? slashMatch[2].toUpperCase() : slashMatch[2];
    return `${num}/${suffix}`;
  }

  const numericTokens = meaningful.filter((t) => /^\d+$/.test(t));
  if (numericTokens.length !== 1) return '';
  const numVal = Number(numericTokens[0]);
  if (numVal <= 0) return '';

  const idx = meaningful.indexOf(numericTokens[0]);
  const next = idx + 1 < meaningful.length ? meaningful[idx + 1] : '';
  if (/^[a-z]$/i.test(next)) {
    return `${numVal}${next.toUpperCase()}`;
  }
  if (/^[\u0905-\u0939\u0972-\u097f][\u093e-\u094d\u0902\u0903]?$/u.test(next)) {
    return `${numVal} ${next}`;
  }
  return String(numVal);
}

export function extractDecimal(spoken: string): string {
  if (!spoken || hasAmbiguousMarker(spoken)) return '';
  let s = normalizeSpokenNumbers(spoken);
  if (/-\s*\d/.test(s)) return '';
  if (/(?:^|[^\d\s])\s*\.\s*\d/.test(s)) return '';
  s = s.replace(/(\d)\s*\.\s*(\d)/g, '$1.$2');
  if (/(?:^|\s)\.\d/.test(s)) return '';
  const matches = s.match(/\d+(?:\.\d+)?/g);
  if (!matches || matches.length !== 1) return '';
  return matches[0];
}

export function extractBp(spoken: string): string {
  if (!spoken || hasAmbiguousMarker(spoken)) return '';
  const s = normalizeSpokenNumbers(spoken);
  if (/-\s*\d/.test(s)) return '';
  if (/\d\s*\.\s*\d/.test(s)) return '';
  const allNums = s.match(/\b\d+\b/g);
  if (!allNums || allNums.length !== 2) return '';
  const sys = Number(allNums[0]);
  const dia = Number(allNums[1]);
  if (sys < 60 || sys > 250 || dia < 30 || dia > 150 || sys <= dia) return '';
  return `${sys}/${dia}`;
}

/** Extract the field value from a transcript; '' when nothing usable or ambiguous. */
export function extractForKind(kind: VoiceKind, spoken: string): string {
  switch (kind) {
    case 'phone':
      return extractPhone(spoken);
    case 'name':
      return extractName(spoken);
    case 'age':
      return extractAge(spoken);
    case 'number': {
      const n = singleUnambiguousInteger(spoken);
      return n !== null && n >= 0 ? String(n) : '';
    }
    case 'house':
      return extractHouse(spoken);
    case 'decimal':
      return extractDecimal(spoken);
    case 'bp':
      return extractBp(spoken);
    case 'text':
    case 'long':
    default:
      return clean(normalizeDigits(spoken));
  }
}

/**
 * New field value after a spoken answer: short fields are overwritten, comment fields append.
 * Returns null when nothing usable was heard (the existing value is kept).
 */
export function applySpokenValue(kind: VoiceKind, current: string, spoken: string): string | null {
  const extracted = extractForKind(kind, spoken);
  if (!extracted) return null;
  if (appendsOnRespeak(kind) && current.trim()) return `${current.trim()} ${extracted}`;
  return extracted;
}

// Command words around a spoken search ("सुनीता का घर ढूंढो", "search Radha family", "राधाचे कुटुंब शोधा").
const SEARCH_FILLERS =
  /(^|\s)(search|find|show|open|family|house|ghar|ka|ki|ke|का|की|के|घर|परिवार|ढूंढो|ढूँढो|ढूंढें|खोजो|खोजें|दिखाओ|खोलो|चे|ची|चा|चं|कुटुंब|शोधा|दाखवा|उघडा|नंबर|number|क्रमांक)(?=\s|$)/gi;

/** Clean a spoken family search: a house number if one was said, otherwise just the name words. */
export function extractSearchQuery(spoken: string): string {
  const s = normalizeSpokenNumbers(spoken);
  const tokens = s.split(/\s+/).filter(Boolean);
  if (tokens.some((t) => /\d/.test(stripEdgePunct(t)))) {
    const house = extractHouse(spoken);
    if (house) return house;
  }
  const normalizedRaw = normalizeDigits(spoken);
  const hasMrSearchCmd = /(कुटुंब|घर|शोधा|दाखवा|उघडा)/.test(normalizedRaw);
  const stripped = normalizedRaw
    .replace(SEARCH_FILLERS, ' ')
    .split(/\s+/)
    .map((w) => (hasMrSearchCmd && w.length >= 4 ? w.replace(/(चे|ची|चा|चं)$/u, '') : w))
    .join(' ');
  const name = extractName(stripped).replace(SEARCH_FILLERS, ' ').replace(/\s+/g, ' ').trim();
  return name || clean(normalizedRaw);
}
