/**
 * NHM ASHA training (Me → प्रशिक्षण): module list with real progress, a reading view, and
 * offline read-aloud (device TTS) for the whole module or any single point.
 * Progress is stored per worker on the device; nothing is pre-marked complete.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { GraduationCap, Clock, CircleCheck, Circle, Volume2, Square, ChevronRight } from 'lucide-react-native';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { SpeechEngine } from '../voice/speechEngine';
import { Card, Button, StatusPill, Sheet, IconBadge, color, radius, space, text, useTr } from '../ui';

export interface NhmCourseModule {
  id: string;
  moduleNumber: number;
  titleEn: string;
  titleMr: string;
  categoryEn: string;
  categoryMr: string;
  durationMinutes: number;
  descriptionEn: string;
  descriptionMr: string;
  keyPointsEn: string[];
  keyPointsMr: string[];
}

const DEFAULT_MODULES: NhmCourseModule[] = [
  {
    id: 'nhm-mod-1',
    moduleNumber: 1,
    titleEn: 'Maternal Health & Antenatal Care (ANC)',
    titleMr: 'माता आरोग्य आणि प्रसूतीपूर्व काळजी (ANC)',
    categoryEn: 'Maternal & child health',
    categoryMr: 'माता व बाल आरोग्य',
    durationMinutes: 25,
      descriptionEn:
      'Early identification of pregnant women, the 4 mandatory ANC check-ups, IFA tablet distribution and recognising danger signs of high-risk pregnancy (HRP).',
      descriptionMr:
      'गरोदर महिलांची वेळेवर ओळख व नोंदणी, ४ अनिवार्य एएनसी तपासण्या, आयएफए गोळ्यांचे वाटप आणि उच्च जोखमीच्या गरोदरपणाची (HRP) धोक्याची लक्षणे ओळखणे.',
      keyPointsEn: [
        'Mandatory registration in the first trimester (within 12 weeks).',
        'At least 4 ANC check-ups: first trimester, 14–26 weeks, 28–34 weeks, 36 weeks.',
        'Regular intake of 180 days of IFA (red tablet) and 360 calcium tablets.',
        'Danger signs: severe swelling, headache, blurred vision, bleeding — immediate CHC referral.',
      ],
      keyPointsMr: [
        'पहिल्या तिमाहीत (१२ आठवड्यांच्या आत) अनिवार्य नोंदणी करावी.',
        'किमान ४ एएनसी तपासण्या: पहिली तिमाही, १४–२६ आठवडे, २८–३४ आठवडे आणि ३६ आठवडे.',
        '१८० दिवस आयएफए (लाल गोळी) आणि ३६० कॅल्शियम गोळ्यांचे नियमित सेवन करावे.',
        'धोक्याची लक्षणे: तीव्र सूज, डोकेदुखी, अंधुक दिसणे, रक्तस्राव — तातडीने सीएचसीमध्ये संदर्भ द्या.',
      ],
  },
  {
    id: 'nhm-mod-2',
    moduleNumber: 2,
    titleEn: 'Child Immunisation Cycle & Malnutrition Management',
    titleMr: 'बाल लसीकरण चक्र आणि कुपोषण व्यवस्थापन',
    categoryEn: 'Child health & nutrition',
    categoryMr: 'बाल आरोग्य व पोषण',
    durationMinutes: 30,
      descriptionEn:
      'Complete immunisation schedule from birth to 5 years, zero dose (BCG, OPV, HepB), Pentavalent, MR and identification of severe acute malnutrition (SAM).',
      descriptionMr:
      'जन्मापासून ५ वर्षांपर्यंतचे संपूर्ण लसीकरण वेळापत्रक, झिरो डोस (BCG, OPV, HepB), पेंटाव्हॅलेंट, एमआर आणि तीव्र कुपोषण (SAM) ओळखणे.',
      keyPointsEn: [
        'Within 24 hours of birth: BCG, OPV-0, Hepatitis-B birth dose.',
        '6, 10, 14 weeks: Pentavalent (1, 2, 3), Rotavirus, fIPV, PCV.',
        '9–12 months: MR-1, JE-1, first dose of Vitamin A.',
        'Use the MUAC tape for children aged 6 months–5 years; refer to the Nutrition Rehabilitation Centre (NRC) on a red reading.',
      ],
      keyPointsMr: [
        'जन्मानंतर २४ तासांच्या आत: बीसीजी, ओपीव्ही-०, हिपॅटायटीस-बी जन्माचा डोस.',
        '६, १०, १४ आठवडे: पेंटाव्हॅलेंट (१, २, ३), रोटाव्हायरस, एफआयपीव्ही, पीसीव्ही.',
        '९–१२ महिने: एमआर-१, जेई-१, जीवनसत्त्व-ए चा पहिला डोस.',
        '६ महिने ते ५ वर्षे वयोगटातील मुलांसाठी एमयूएसी (MUAC) टेप वापरा; लाल रंगावर पोषण पुनर्वसन केंद्रात (NRC) पाठवा.',
      ],
  },
  {
    id: 'nhm-mod-3',
    moduleNumber: 3,
    titleEn: 'Non-Communicable Diseases (NCD) & CBAC Form Screening',
    titleMr: 'असंसर्गजन्य आजार (NCD) आणि सीबॅक (CBAC) फॉर्म तपासणी',
    categoryEn: 'Public health screening',
    categoryMr: 'सार्वजनिक आरोग्य तपासणी',
    durationMinutes: 20,
      descriptionEn:
      'Filling the CBAC form for every citizen above 30, early detection of hypertension (BP), diabetes (sugar) and oral, breast and cervical cancer.',
      descriptionMr:
      '३० वर्षांवरील प्रत्येक नागरिकाचा सीबॅक (CBAC) फॉर्म भरणे आणि उच्च रक्तदाब, मधुमेह तसेच तोंड, स्तन व गर्भाशय मुख कर्करोगाची प्राथमिक तपासणी करणे.',
      keyPointsEn: [
        'Annual health list of all villagers above 30 years.',
        'If the CBAC score is 4 or more, send to the CHO at the sub-centre for screening.',
        'Ensure medicine continuity for patients with high BP (>140/90 mmHg) or sugar (>200 mg/dl).',
      ],
      keyPointsMr: [
        '३० वर्षांवरील सर्व ग्रामस्थांची वार्षिक आरोग्य यादी तयार करणे.',
        'सीबॅक गुण ४ किंवा त्यापेक्षा जास्त असल्यास प्राथमिक तपासणीसाठी उपकेंद्रातील सीएचओकडे पाठवा.',
        'उच्च रक्तदाब (>140/90 mmHg) किंवा मधुमेह (>200 mg/dl) असलेल्या रुग्णांची औषधे नियमित सुरू राहतील याची खात्री करा.',
      ],
  },
  {
    id: 'nhm-mod-4',
    moduleNumber: 4,
    titleEn: 'Communicable Disease Control — Tuberculosis (TB) & Malaria',
    titleMr: 'संसर्गजन्य आजार नियंत्रण — क्षयरोग (TB) आणि मलेरिया',
    categoryEn: 'National health programmes',
    categoryMr: 'राष्ट्रीय आरोग्य कार्यक्रम',
    durationMinutes: 20,
      descriptionEn:
      'Sputum test for cough over 2 weeks, fever or weight loss, registration on the Nikshay portal, DOTS treatment adherence and Nikshay Poshan Yojana support.',
      descriptionMr:
      '२ आठवड्यांपेक्षा जास्त खोकला, ताप किंवा वजन कमी झाल्यास थुंकी तपासणी, निक्षय पोर्टलवर नोंदणी, डॉट्स (DOTS) उपचार नियमितता आणि निक्षय पोषण योजना मदत.',
      keyPointsEn: [
        'Get an immediate sputum test done for anyone with symptoms.',
        'Record bank details for the ₹500 monthly Nikshay Poshan support for TB patients.',
        'Vector-borne disease: test fever cases with the malaria RDT kit.',
      ],
      keyPointsMr: [
        'लक्षणे असलेल्या व्यक्तीची तातडीने थुंकी तपासणी करून घ्यावी.',
        'क्षयरुग्णांना दरमहा ₹५०० निक्षय पोषण मदतीसाठी बँक खात्याचा तपशील नोंदवा.',
        'कीटकजन्य आजार: ताप असलेल्या रुग्णांची मलेरिया आरडीटी (RDT) किटने तपासणी करा.',
      ],
  },
  {
    id: 'nhm-mod-5',
    moduleNumber: 5,
    titleEn: 'Village Health Sanitation & Nutrition Day (VHND) Coordination',
    titleMr: 'ग्राम आरोग्य, स्वच्छता व पोषण दिवस (VHND) समन्वय',
    categoryEn: 'Community coordination',
    categoryMr: 'समुदाय समन्वय',
    durationMinutes: 15,
      descriptionEn:
      'Organising the monthly VHND session at the Anganwadi centre with the ANM and Anganwadi worker, preparing the due list and the VHSNC meeting.',
      descriptionMr:
      'अंगणवाडी केंद्रात दरमहा एएनएम व अंगणवाडी सेविकेसोबत व्हीएचएनडी (VHND) सत्राचे आयोजन करणे, देय यादी तयार करणे आणि ग्राम आरोग्य स्वच्छता समिती (VHSNC) बैठक घेणे.',
      keyPointsEn: [
        'Prepare the immunisation and pregnancy due list 3 days before the session.',
        'Ensure cleanliness, drinking water, weighing scale and logistics at the session site.',
        'Counsel adolescent girls and lactating mothers on hygiene, sanitary pads and nutrition.',
      ],
      keyPointsMr: [
        'सत्राच्या ३ दिवस आधी लसीकरण व गरोदर महिलांची देय यादी तयार करावी.',
        'सत्राच्या ठिकाणी स्वच्छता, पिण्याचे पाणी, वजन काटा आणि आवश्यक साहित्य उपलब्ध असल्याची खात्री करावी.',
        'किशोरी व स्तनदा मातांना स्वच्छता, सॅनिटरी पॅड आणि पोषणाबाबत समुपदेशन करावे.',
      ],
  },
];

export const NhmCoursesCard: React.FC = () => {
  const { language } = useLanguage();
  const { user } = useAuth();
  const tr = useTr();
  const isMarathi = language === 'mr';
  const locale = isMarathi ? 'mr-IN' : 'en-IN';

  const [done, setDone] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<NhmCourseModule | null>(null);
  /** What is being read aloud: 'all' (whole module), a point index, or null. */
  const [speaking, setSpeaking] = useState<'all' | number | null>(null);
  const speakToken = useRef(0);

  const phone = user?.phone ? user.phone.replace(/[^0-9]/g, '').slice(-10) : 'general';
  const STORAGE_KEY = `@asha_${phone}_nhm_progress_v7`;

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        const ids = raw ? JSON.parse(raw) : [];
        setDone(new Set(Array.isArray(ids) ? ids : []));
      })
      .catch(() => { });
  }, [STORAGE_KEY]);

  // Stop reading when the card unmounts (Me tab collapsed / screen left).
  useEffect(() => () => SpeechEngine.stop(), []);

  const toggleDone = (id: string) => {
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify([...next])).catch(() => { });
      return next;
    });
  };

  const title = (m: NhmCourseModule) => (isMarathi ? m.titleMr : m.titleEn);
  const category = (m: NhmCourseModule) => (isMarathi ? m.categoryMr : m.categoryEn);
  const description = (m: NhmCourseModule) => (isMarathi ? m.descriptionMr : m.descriptionEn);
  const points = (m: NhmCourseModule) => (isMarathi ? m.keyPointsMr : m.keyPointsEn);

  const stopSpeaking = () => {
    speakToken.current++;
    SpeechEngine.stop();
    setSpeaking(null);
  };

  // Manual lesson/key-point playback works regardless of ambient voice-audio toggle.
  const speak = (what: 'all' | number, textToRead: string) => {
    if (speaking === what) {
      stopSpeaking();
      return;
    }
    SpeechEngine.stop();
    const token = ++speakToken.current;
    setSpeaking(what);
    SpeechEngine.speak(textToRead, locale, 0.9, undefined, () => {
      if (speakToken.current === token) setSpeaking(null);
    }).catch(() => setSpeaking(null));
  };

  const readWholeModule = (m: NhmCourseModule) =>
    [
      `${tr('Module', 'मॉड्यूल')} ${m.moduleNumber}. ${title(m)}.`,
      description(m),
      tr('Key points.', 'मुख्य मुद्दे.'),
      ...points(m),
    ].join(' ');

  const closeModule = () => {
    stopSpeaking();
    setOpen(null);
  };

  const completed = DEFAULT_MODULES.filter((m) => done.has(m.id)).length;
  const percent = Math.round((completed / DEFAULT_MODULES.length) * 100);

  return (
    <View style={styles.wrap}>
      <Card>
        <View style={styles.headRow}>
          <IconBadge icon={GraduationCap} tone="accent" />
          <View style={styles.flex}>
            <Text style={text.heading}>{tr('ASHA Training', 'आशा प्रशिक्षण')}</Text>
            <Text style={text.caption}>{tr('National Health Mission', 'राष्ट्रीय आरोग्य अभियान')}</Text>
          </View>
          <StatusPill
            tone={completed === DEFAULT_MODULES.length ? 'green' : 'accent'}
            label={`${completed}/${DEFAULT_MODULES.length}`}
          />
        </View>
        <View
          style={styles.track}
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: 100, now: percent }}
          accessibilityLabel={tr('Training progress', 'प्रशिक्षण प्रगती')}
        >
          <View style={[styles.fill, { width: `${percent}%` }]} />
        </View>
      </Card>

      {DEFAULT_MODULES.map((m) => {
        const isDone = done.has(m.id);
        return (
          <Card key={m.id} tone={isDone ? 'green' : undefined} onPress={() => setOpen(m)} accessibilityLabel={title(m)}>
            <View style={styles.moduleRow}>
              <View style={[styles.number, isDone && styles.numberDone]}>
                {isDone ? (
                  <CircleCheck size={22} color={color.white} strokeWidth={2.2} />
                ) : (
                  <Text style={styles.numberText}>{m.moduleNumber}</Text>
                )}
              </View>
              <View style={styles.flex}>
                <Text style={text.heading} numberOfLines={2}>
                  {title(m)}
                </Text>
                <View style={styles.metaRow}>
                  <Clock size={14} color={color.muted} strokeWidth={2} />
                  <Text style={text.caption}>
                    {m.durationMinutes} {tr('min', 'मिनिटे')} · {category(m)}
                  </Text>
                </View>
              </View>
              <ChevronRight size={20} color={color.faint} strokeWidth={2} />
            </View>
          </Card>
        );
      })}

      <Sheet
        visible={!!open}
        onClose={closeModule}
        title={open ? `${open.moduleNumber}. ${title(open)}` : undefined}
        closeLabel={tr('Close', 'बंद करा')}
      >
        {open ? (
          <ScrollView contentContainerStyle={styles.sheetBody}>
            <View style={styles.metaRow}>
              <StatusPill tone="accent" label={category(open)} />
              <StatusPill tone="neutral" icon={Clock} label={`${open.durationMinutes} ${tr('min', 'मिनिटे')}`} />
            </View>

            <Button
              label={speaking === 'all' ? tr('Stop', 'थांबवा') : tr('Listen to full lesson', 'संपूर्ण पाठ ऐका')}
              icon={speaking === 'all' ? Square : Volume2}
              variant={speaking === 'all' ? 'danger' : 'primary'}
              onPress={() => speak('all', readWholeModule(open))}
            />

            <Text style={text.body}>{description(open)}</Text>

            <Text style={text.label}>{tr('Key points — tap to listen', 'मुख्य मुद्दे — ऐकण्यासाठी टॅप करा')}</Text>
            {points(open).map((pt, i) => {
              const active = speaking === i;
              return (
                <Pressable
                  key={i}
                  onPress={() => speak(i, pt)}
                  accessibilityRole="button"
                  accessibilityLabel={`${tr('Listen', 'ऐका')}: ${pt}`}
                  style={({ pressed }) => [styles.point, active && styles.pointActive, pressed && styles.pressed]}
                >
                  <Text style={[text.body, styles.flex]}>{pt}</Text>
                  {active ? (
                    <Square size={18} color={color.red} fill={color.red} strokeWidth={2} />
                  ) : (
                    <Volume2 size={20} color={color.accent} strokeWidth={2} />
                  )}
                </Pressable>
              );
            })}

            <Button
              label={done.has(open.id) ? tr('Completed — undo', 'पूर्ण झाले — परत घ्या') : tr('Mark completed', 'पूर्ण झाले')}
              icon={done.has(open.id) ? CircleCheck : Circle}
              variant={done.has(open.id) ? 'secondary' : 'primary'}
              onPress={() => toggleDone(open.id)}
            />
          </ScrollView>
        ) : null}
      </Sheet>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  flex: { flex: 1 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  track: { height: 8, borderRadius: radius.pill, backgroundColor: color.lineSoft, overflow: 'hidden', marginTop: space.md },
  fill: { height: 8, borderRadius: radius.pill, backgroundColor: color.accent },
  moduleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  number: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.accentSoft,
  },
  numberDone: { backgroundColor: color.green },
  numberText: { fontSize: 18, fontWeight: '800', color: color.accent },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap', marginTop: space.xs },
  sheetBody: { gap: space.md, paddingBottom: space.xl },
  point: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  pointActive: { borderColor: color.red, backgroundColor: color.redSoft },
  pressed: { transform: [{ scale: 0.98 }] },
});
