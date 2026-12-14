/**
 * Smart extraction of a spoken answer into the shape a form field needs.
 *
 *   "my number is 9 8 double 6 543210" → phone   → "9866543210"
 *   "माझे नाव सुनीता पाटील आहे"          → name    → "सुनीता पाटील"
 *   "वय अठ्ठावीस वर्षे"                → age     → "28"
 *   "एकशे वीस बाय ऐंशी"               → bp      → "120/80"
 *   "दहा पॉईंट पाच"                    → decimal → "10.5"
 *   "घर क्रमांक १२ अ"                  → house   → "12 अ"
 *
 * Works fully offline (pure string rules, no cloud model). Supports English, Marathi, and Hindi.
 */

import {
  detectSpokenLanguage,
  SpokenLanguage,
  TargetLanguage,
  toEnglishName,
  toMarathiName,
  translateVoiceText,
} from './voiceTransliterate';

export type { SpokenLanguage, TargetLanguage };

export interface VoiceExtractionResult {
  value: string;
  detectedLanguage: SpokenLanguage;
  englishText?: string;
  marathiText?: string;
}

export type VoiceKind =
  | 'phone' // 10-digit Indian mobile
  | 'name' // person / head-of-family name
  | 'age' // whole years, 0–120
  | 'number' // whole count (attendees, tablets)
  | 'house' // house number, may carry an English or Marathi wing/letter (12A, 12 अ)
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

// Single digits (0–9) in English, Marathi, Hindi, and Romanized HI/MR for digit-by-digit phone dictation.
const SINGLE_DIGIT_WORDS: Record<string, string> = {
  zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  shunya: '0', ek: '1', don: '2', do: '2', teen: '3', tin: '3', char: '4',
  paanch: '5', panch: '5', chhah: '6', chhe: '6', saha: '6',
  saat: '7', aath: '8', aat: '8', nau: '9', nav: '9', naoo: '9',
  'शून्य': '0', 'शुन्य': '0', 'शुण्य': '0', 'सुन्ना': '0', 'झिरो': '0', 'झीरो': '0', 'जीरो': '0', 'सिफर': '0', 'सिफ़र': '0', 'ओ': '0',
  'एक': '1', 'एक्': '1', 'वन': '1',
  'दोन': '2', 'दो': '2', 'टू': '2',
  'तीन': '3', 'तिन': '3', 'थ्री': '3',
  'चार': '4', 'फोर': '4',
  'पाच': '5', 'पांच': '5', 'पाँच': '5', 'फाईव्ह': '5', 'फाइव': '5',
  'सहा': '6', 'साहा': '6', 'छह': '6', 'छे': '6', 'छः': '6', 'सिक्स': '6',
  'सात': '7', 'सात्': '7', 'सेव्हन': '7', 'सेवन': '7',
  'आठ': '8', 'आट': '8', 'एट': '8', 'एईट': '8',
  'नऊ': '9', 'नव': '9', 'नौ': '9', 'नाईन': '9', 'नाइन': '9',
};

const REPEAT_WORDS: Record<string, number> = {
  double: 2, triple: 3, 'डबल': 2, 'डब्बल': 2, 'ट्रिपल': 3, 'ट्रीपल': 3,
  'दुहेरी': 2, 'दुप्पट': 2, 'दोहरा': 2, 'दुगुना': 2, 'तिहरा': 3, 'तिहेरी': 3, 'तिप्पट': 3,
};

const DECIMAL_WORDS = ['point', 'dot', 'पॉइंट', 'पॉईंट', 'प्वाइंट', 'दशांश', 'पूर्णांक', 'दशमलव'];
const AMBIGUOUS_OR_WORDS = new Set(['or', 'किंवा', 'वा', 'या', 'अथवा']);

// Cardinal numbers in English and Marathi (0–100 + common Marathi hundreds prefixes).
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

const MR_NUMBERS: Record<string, number> = {
  'शून्य': 0, 'शुन्य': 0, 'शुण्य': 0, 'झिरो': 0, 'झीरो': 0,
  'एक': 1, 'दोन': 2, 'तीन': 3, 'तिन': 3, 'चार': 4, 'पाच': 5, 'सहा': 6, 'साहा': 6, 'सात': 7, 'आठ': 8, 'आट': 8, 'नऊ': 9, 'नव': 9,
  'दहा': 10, 'अकरा': 11, 'बारा': 12, 'तेरा': 13, 'चौदा': 14, 'पंधरा': 15, 'सोळा': 16, 'सतरा': 17, 'अठरा': 18, 'आठरा': 18, 'एकोणीस': 19, 'एकोणवीस': 19,
  'वीस': 20, 'एकवीस': 21, 'बावीस': 22, 'तेवीस': 23, 'चोवीस': 24, 'पंचवीस': 25, 'पंचेवीस': 25, 'सव्वीस': 26, 'सविस': 26, 'सत्तावीस': 27, 'सत्ताविस': 27, 'अठ्ठावीस': 28, 'अठ्ठाविस': 28, 'एकोणतीस': 29,
  'तीस': 30, 'एकतीस': 31, 'बत्तीस': 32, 'तेहतीस': 33, 'तेहेतीस': 33, 'चौतीस': 34, 'पस्तीस': 35, 'छत्तीस': 36, 'सदतीस': 37, 'सदोतीस': 37, 'अडतीस': 38, 'अठतीस': 38, 'एकोणचाळीस': 39,
  'चाळीस': 40, 'चाळिस': 40, 'एक्केचाळीस': 41, 'एकचाळीस': 41, 'बेचाळीस': 42, 'त्रेचाळीस': 43, 'त्रेचाळिस': 43, 'चव्वेचाळीस': 44, 'चौरेचाळीस': 44, 'पंचेचाळीस': 45, 'शेहेचाळीस': 46, 'शेचाळीस': 46, 'सत्तेचाळीस': 47, 'अठ्ठेचाळीस': 48, 'एकोणपन्नास': 49,
  'पन्नास': 50, 'एक्कावन्न': 51, 'एकावन्न': 51, 'बावन्न': 52, 'त्रेपन्न': 53, 'चोपन्न': 54, 'पंचावन्न': 55, 'छप्पन्न': 56, 'सत्तावन्न': 57, 'अठ्ठावन्न': 58, 'एकोणसाठ': 59,
  'साठ': 60, 'एकसष्ट': 61, 'बासष्ट': 62, 'त्रेसष्ट': 63, 'चौसष्ट': 64, 'पासष्ट': 65, 'सहासष्ट': 66, 'सदुसष्ट': 67, 'अडुसष्ट': 68, 'एकोणसत्तर': 69,
  'सत्तर': 70, 'एक्काहत्तर': 71, 'एकाहत्तर': 71, 'बाहत्तर': 72, 'त्र्याहत्तर': 73, 'चौऱ्याहत्तर': 74, 'चौर्याहत्तर': 74, 'पंच्याहत्तर': 75, 'पंचाहत्तर': 75, 'शहात्तर': 76, 'शहाहत्तर': 76, 'सत्याहत्तर': 77, 'सत्त्याहत्तर': 77, 'अठ्ठ्याहत्तर': 78, 'अठ्ठयाहत्तर': 78, 'एकोणऐंशी': 79, 'एकोणऐशी': 79,
  'ऐंशी': 80, 'ऐशी': 80, 'एक्क्याऐंशी': 81, 'एकाऐंशी': 81, 'एक्याऐंशी': 81, 'ब्याऐंशी': 82, 'ब्याऐशी': 82, 'त्र्याऐंशी': 83, 'त्र्याऐशी': 83, 'चौऱ्याऐंशी': 84, 'चौर्याऐंशी': 84, 'पंच्याऐंशी': 85, 'पंच्याऐशी': 85, 'शहाऐंशी': 86, 'शहाऐशी': 86, 'सत्याऐंशी': 87, 'सत्त्याऐंशी': 87, 'अठ्ठ्याऐंशी': 88, 'अठ्ठ्याऐशी': 88, 'एकोणनव्वद': 89,
  'नव्वद': 90, 'एक्क्याण्णव': 91, 'एक्याण्णव': 91, 'एक्यान्नव': 91, 'ब्याण्णव': 92, 'ब्यान्नव': 92, 'त्र्याण्णव': 93, 'त्र्यान्नव': 93, 'चौऱ्याण्णव': 94, 'चौर्याण्णव': 94, 'चौरयान्नव': 94, 'पंच्याण्णव': 95, 'पंच्यान्नव': 95, 'शहाण्णव': 96, 'शहान्नव': 96, 'सत्याण्णव': 97, 'सत्त्याण्णव': 97, 'सत्त्यान्नव': 97, 'अठ्ठ्याण्णव': 98, 'अठ्ठ्याणव': 98, 'अठ्ठ्यानव': 98, 'नव्व्याण्णव': 99, 'नव्याण्णव': 99, 'नव्व्यान्नव': 99, 'नव्यान्नव': 99,
  'शंभर': 100,
};

const MR_HUNDRED_PREFIXES: Record<string, number> = {
  'एकशे': 100,
  'दोनशे': 200,
  'तीनशे': 300,
  'चारशे': 400,
  'पाचशे': 500,
};

const MR_FRACTIONS: Record<string, number> = {
  'दीड': 1.5,
  'अडीच': 2.5,
  'डेढ़': 1.5,
  'ढाई': 2.5,
  'अढ़ाई': 2.5,
};

// Hindi cardinal numbers (0–100) for spoken age/counts/BP/house numbers.
const HI_NUMBERS: Record<string, number> = {
  'जीरो': 0, 'सिफर': 0, 'सिफ़र': 0,
  'दो': 2, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छे': 6, 'छः': 6, 'नौ': 9,
  'दस': 10, 'ग्यारह': 11, 'बारह': 12, 'तेरह': 13, 'चौदह': 14, 'पंद्रह': 15, 'पन्द्रह': 15,
  'सोलह': 16, 'सत्रह': 17, 'अठारह': 18, 'उन्नीस': 19,
  'बीस': 20, 'इक्कीस': 21, 'बाईस': 22, 'तेईस': 23, 'चौबीस': 24, 'पच्चीस': 25, 'छब्बीस': 26, 'सत्ताईस': 27, 'अट्ठाईस': 28, 'उनतीस': 29,
  'तीस': 30, 'इकतीस': 31, 'बत्तीस': 32, 'तैंतीस': 33, 'चौंतीस': 34, 'पैंतीस': 35, 'छत्तीस': 36, 'सैंतीस': 37, 'अड़तीस': 38, 'उनतालीस': 39,
  'चालीस': 40, 'इकतालीस': 41, 'बयालीस': 42, 'तैंतालीस': 43, 'चवालीस': 44, 'पैंतालीस': 45, 'छियालीस': 46, 'सैंतालीस': 47, 'अड़तालीस': 48, 'उनचास': 49,
  'पचास': 50, 'इक्यावन': 51, 'बावन': 52, 'तिरेपन': 53, 'तिरपन': 53, 'चौवन': 54, 'पचपन': 55, 'छप्पन': 56, 'सत्तावन': 57, 'अट्ठावन': 58, 'उनसठ': 59,
  'साठ': 60, 'इकसठ': 61, 'बासठ': 62, 'तिरेसठ': 63, 'तिरसठ': 63, 'चौंसठ': 64, 'पैंसठ': 65, 'छियासठ': 66, 'सड़सठ': 67, 'अड़सठ': 68, 'उनहत्तर': 69,
  'सत्तर': 70, 'इकहत्तर': 71, 'बहत्तर': 72, 'तिहत्तर': 73, 'चौहत्तर': 74, 'पचहत्तर': 75, 'छिहत्तर': 76, 'सतहत्तर': 77, 'अठहत्तर': 78, 'उनासी': 79,
  'अस्सी': 80, 'इक्यासी': 81, 'बयासी': 82, 'तिरासी': 83, 'चौरासी': 84, 'पचासी': 85, 'छियासी': 86, 'सत्तासी': 87, 'अट्ठासी': 88, 'नवासी': 89,
  'नब्बे': 90, 'इक्यानवे': 91, 'बानवे': 92, 'तिरानवे': 93, 'चौरानवे': 94, 'पचानवे': 95, 'छियानवे': 96, 'सत्तानवे': 97, 'अट्ठानवे': 98, 'निन्यानवे': 99,
  'सौ': 100, 'एकसौ': 100,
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
  if (token in MR_NUMBERS) return MR_NUMBERS[token];
  if (token in HI_NUMBERS) return HI_NUMBERS[token];
  if (token in MR_HUNDRED_PREFIXES) return MR_HUNDRED_PREFIXES[token];
  // Handle compound Marathi without spaces e.g. "एकशेवीस"
  for (const [prefix, hundreds] of Object.entries(MR_HUNDRED_PREFIXES)) {
    if (token.startsWith(prefix) && token.length > prefix.length) {
      const rest = token.slice(prefix.length);
      if (rest in MR_NUMBERS && MR_NUMBERS[rest] < 100) {
        return hundreds + MR_NUMBERS[rest];
      }
    }
  }
  return undefined;
}

/**
 * Converts spoken single digits and multi-digit number words in English/Marathi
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

    // Marathi/Hindi compound fractions: "दीड"/"डेढ़" (1.5), "अडीच"/"ढाई" (2.5), "साडे"/"साढ़े <n>" (+0.5), "सव्वा"/"सवा <n>" (+0.25), "पावणे"/"पौने <n>" (-0.25)
    if (t in MR_FRACTIONS) {
      out.push(String(MR_FRACTIONS[t]));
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

    // Decimal separator words ("point", "पॉईंट", "दशमलव", ...)
    if (DECIMAL_WORDS.includes(t)) {
      out.push('.');
      continue;
    }

    // Hindi hundreds ("एक सौ बीस" -> 120, "दो सौ पचास" -> 250, "सौ बीस" -> 120)
    if (t === 'सौ' || ((t === 'एक' || t === 'दो' || t === 'तीन' || t === 'चार' || t === 'पांच' || t === 'पाँच') && i + 1 < rawTokens.length && stripEdgePunct(rawTokens[i + 1]) === 'सौ')) {
      const isPrefix = t !== 'सौ';
      const mult = !isPrefix ? 1 : t === 'एक' ? 1 : t === 'दो' ? 2 : t === 'तीन' ? 3 : t === 'चार' ? 4 : 5;
      let total = mult * 100;
      let nextIdx = isPrefix ? i + 2 : i + 1;
      if (nextIdx < rawTokens.length) {
        const nextTok = stripEdgePunct(rawTokens[nextIdx]);
        const nextNum = /^\d{1,2}$/.test(nextTok) ? Number(nextTok) : parseWordCardinal(nextTok);
        if (nextNum !== undefined && nextNum > 0 && nextNum < 100) {
          total += nextNum;
          nextIdx++;
        }
      }
      out.push(String(total));
      i = nextIdx - 1;
      continue;
    }

    // Marathi hundreds prefixes ("एकशे वीस" → 120)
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

    // English units (possibly followed by "hundred [and] <n>" or "twenty" as in "one twenty")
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
      // Spoken Indian English shorthand: "one twenty" (120), "two ten" (210)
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

    // Standalone English "hundred [and] <n>"
    if (t === 'hundred') {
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

    // English tens ("twenty five" → 25)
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

const PHONE_LEAD_IN =
  /^.*?(?:मोबाईल|मोबाइल|फोन|संपर्क|mobile|phone|contact)\s*(?:नंबर|क्रमांक|number|no\.?)\s*(?:आहे|is|:|-)*\s*/iu;

/** Spoken digits ("double nine", "नऊ आठ ...") for digit-by-digit phone dictation. */
function phoneWordsToDigits(input: string): string {
  const normalized = normalizeDigits(input)
    .toLowerCase()
    .replace(PHONE_LEAD_IN, '')
    .replace(/(डबल|डब्बल|ट्रिपल|ट्रीपल|double|triple)(\d)/giu, '$1 $2')
    .replace(/(\d)[-–](\d)/g, '$1 $2');
  const tokens = normalized.split(/\s+/).filter(Boolean);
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
    // Accept two-digit English/Marathi number words inside phone groups ("ninety eight" or "अठ्ठ्याण्णव")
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

// Lead-in phrases spoken before a name ("my name is …", "माझे नाव …", "मेरा नाम …").
const NAME_MARKERS = [
  'my name is', 'her name is', 'his name is', 'the name is', 'name is',
  'माझे नाव', 'माझं नाव', 'त्यांचे नाव', 'त्याचे नाव', 'तिचे नाव', 'याचे नाव', 'नाव आहे',
  'मेरा नाम है', 'उसका नाम है', 'उनका नाम है', 'मेरा नाम', 'उनका नाम', 'उसका नाम', 'नाम है',
  'mera naam', 'mera nam', 'majhe naav', 'नाव', 'नाम',
];
const NAME_LEADING_FILLERS = /^(is|आहे|है|हैं|this is|i am|मी|मैं)\s+/i;
const NAME_TRAILING_FILLERS = /\s+(आहे|हे|है|हैं|जी|hai|aahe)$/i;
const NAME_POSSESSIVE_TAIL = /\s+(माझे|माझं|मेरा|मेरी|उनका|उसका)$/;

/** Last index of `phrase` as whole words (so "नाव" never matches inside another word); -1 if absent. */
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

export function extractName(spoken: string, targetLanguage?: TargetLanguage): string {
  let s = clean(normalizeDigits(spoken));
  const lower = s.toLowerCase();
  for (const marker of NAME_MARKERS) {
    const at = findWholePhrase(lower, marker);
    if (at < 0) continue;
    const after = s.slice(at + marker.length).trim();
    const before = s.slice(0, at).trim();
    const afterStripped = after
      .replace(NAME_LEADING_FILLERS, '')
      .replace(NAME_TRAILING_FILLERS, '')
      .replace(/^(आहे|है|हैं|is)$/i, '')
      .trim();
    s = afterStripped || before.replace(NAME_POSSESSIVE_TAIL, '').trim();
    break;
  }
  for (let i = 0; i < 2; i++) s = s.replace(NAME_LEADING_FILLERS, '').replace(NAME_TRAILING_FILLERS, '');
  // Keep letters (any script), combining marks, spaces, dots; drop digits and stray symbols.
  s = s.replace(/[^\p{L}\p{M}\s.]/gu, ' ').replace(/\s+/g, ' ').trim();
  // Title-case Latin words ("sunita patil" → "Sunita Patil"); Devanagari has no case.
  const base = s.replace(/\b([a-z])([a-z]*)/g, (_m, a: string, b: string) => a.toUpperCase() + b);
  if (!base) return '';
  if (targetLanguage === 'en') return toEnglishName(base);
  if (targetLanguage === 'mr') return toMarathiName(base);
  return base;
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
  // Separate attached wing letters (e.g. "42B", "१२अ") safely before token inspection.
  const norm = normalizeSpokenNumbers(spoken).replace(/(\d+)([A-Za-z\u0900-\u097f])/gu, '$1 $2');
  const tokens = norm.split(/\s+/).map(stripEdgePunct).filter(Boolean);
  const meaningful = tokens.filter((t) => !HOUSE_FILLER_WORDS.has(t));

  // Support slash notation e.g. "12/A" or "12/अ" (JS \b does not match Devanagari boundaries).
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
  // Single Devanagari base letter (akshara without spaces, e.g. अ, ब, क, ड)
  if (/^[\u0905-\u0939\u0972-\u097f][\u093e-\u094d\u0902\u0903]?$/u.test(next)) {
    return `${numVal} ${next}`;
  }
  return String(numVal);
}

export function extractDecimal(spoken: string): string {
  if (!spoken || hasAmbiguousMarker(spoken)) return '';
  let s = normalizeSpokenNumbers(spoken);
  if (/-\s*\d/.test(s)) return '';
  // Prevent orphan ". 5" (e.g. "bleh point 5") from being coerced into "5"
  if (/(?:^|[^\d\s])\s*\.\s*\d/.test(s)) return '';
  s = s.replace(/(\d)\s*\.\s*(\d)/g, '$1.$2');
  // Reject stray dot without a whole-number prefix
  if (/(?:^|\s)\.\d/.test(s)) return '';
  const matches = s.match(/\d+(?:\.\d+)?/g);
  if (!matches || matches.length !== 1) return '';
  return matches[0];
}

export function extractBp(spoken: string): string {
  if (!spoken || hasAmbiguousMarker(spoken)) return '';
  const s = normalizeSpokenNumbers(spoken);
  if (/-\s*\d/.test(s)) return '';
  // Do not coerce decimal numbers (e.g. "12.5/80") into BP
  if (/\d\s*\.\s*\d/.test(s)) return '';
  const allNums = s.match(/\b\d+\b/g);
  if (!allNums || allNums.length !== 2) return '';
  const sys = Number(allNums[0]);
  const dia = Number(allNums[1]);
  if (sys < 60 || sys > 250 || dia < 30 || dia > 150 || sys <= dia) return '';
  return `${sys}/${dia}`;
}

/** Extract the field value from a transcript; '' when nothing usable or ambiguous. */
export function extractForKind(
  kind: VoiceKind,
  spoken: string,
  targetLanguage?: TargetLanguage
): string {
  switch (kind) {
    case 'phone':
      return extractPhone(spoken);
    case 'name':
      return extractName(spoken, targetLanguage);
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
    default: {
      const cleaned = clean(normalizeDigits(spoken));
      return targetLanguage ? translateVoiceText(cleaned, targetLanguage) : cleaned;
    }
  }
}

/**
 * Extracts a field value alongside spoken-language detection and bilingual
 * English/Marathi display variants (used by VoiceMic to pop up Marathi/English alternates).
 */
export function extractVoiceResult(
  kind: VoiceKind,
  spoken: string,
  targetLanguage?: TargetLanguage
): VoiceExtractionResult {
  const detectedLanguage = detectSpokenLanguage(spoken);
  if (kind === 'name') {
    const baseName = extractName(spoken);
    if (!baseName) return { value: '', detectedLanguage };
    const englishText = toEnglishName(baseName);
    const marathiText = toMarathiName(baseName);
    const value =
      targetLanguage === 'en' ? englishText : targetLanguage === 'mr' ? marathiText : baseName;
    return { value, detectedLanguage, englishText, marathiText };
  }
  const value = extractForKind(kind, spoken, targetLanguage);
  return { value, detectedLanguage };
}

/**
 * New field value after a spoken answer: short fields are overwritten, comment fields append.
 * Returns null when nothing usable was heard (the existing value is kept).
 */
export function applySpokenValue(
  kind: VoiceKind,
  current: string,
  spoken: string,
  targetLanguage?: TargetLanguage
): string | null {
  const extracted = extractForKind(kind, spoken, targetLanguage);
  if (!extracted) return null;
  if (appendsOnRespeak(kind) && current.trim()) return `${current.trim()} ${extracted}`;
  return extracted;
}

/** Same as applySpokenValue, plus bilingual alternate suggestions for name fields. */
export function applySpokenValueWithMeta(
  kind: VoiceKind,
  current: string,
  spoken: string,
  targetLanguage?: TargetLanguage
): VoiceExtractionResult | null {
  const res = extractVoiceResult(kind, spoken, targetLanguage);
  if (!res.value) return null;
  const value = appendsOnRespeak(kind) && current.trim() ? `${current.trim()} ${res.value}` : res.value;
  return { ...res, value };
}

// Command words around a spoken search ("search Radha family", "राधाचे कुटुंब शोधा", "कृष्णा का परिवार खोजो").
const SEARCH_FILLERS =
  /(^|\s)(search|find|show|open|family|house|घर|मकान|कुटुंब|परिवार|शोधा|दाखवा|उघडा|खोजो|दिखाओ|खोलो|ढूंढो|चे|ची|चा|चं|का|की|के|नंबर|number|क्रमांक|है|आहे)(?=\s|$)/gi;

/** Clean a spoken family search: a house number or phone if said, otherwise the name/place words. */
export function extractSearchQuery(spoken: string, targetLanguage?: TargetLanguage): string {
  const phone = extractPhone(spoken);
  if (phone) return phone;
  const s = normalizeSpokenNumbers(spoken);
  const tokens = s.split(/\s+/).filter(Boolean);
  if (tokens.some((t) => /^\d+$/.test(stripEdgePunct(t)))) {
    const hasHouseKeyword = /(house|flat|room|floor|wing|building|ghar|घर|फ्लॅट|मकान|क्रमांक|number|no\.?)/i.test(spoken);
    const house = extractHouse(spoken);
    if (house && (hasHouseKeyword || tokens.length <= 2)) return house;
    // Mixed building/person + number (e.g. "Shanti Sadan 204"): keep full normalized search query
    const cleanedMixed = clean(
      s.replace(SEARCH_FILLERS, ' ').replace(/\s+/g, ' ')
    );
    if (cleanedMixed) return cleanedMixed;
  }
  const normalizedRaw = normalizeDigits(spoken);
  const hasSearchCmd = /(कुटुंब|परिवार|घर|मकान|शोधा|दाखवा|उघडा|खोजो|दिखाओ|खोलो|ढूंढो)/.test(normalizedRaw);
  const stripped = normalizedRaw
    .replace(SEARCH_FILLERS, ' ')
    .split(/\s+/)
    .map((w) => (hasSearchCmd && w.length >= 4 ? w.replace(/(चे|ची|चा|चं)$/u, '') : w))
    .join(' ');
  const name = extractName(stripped, targetLanguage).replace(SEARCH_FILLERS, ' ').replace(/\s+/g, ' ').trim();
  return name || clean(normalizedRaw);
}
