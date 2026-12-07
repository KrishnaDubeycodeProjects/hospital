import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import { Colors } from '../theme/colors';
import { X, Check, Clock, AlertCircle, Volume2, ShieldCheck, Calendar, Hash } from 'lucide-react-native';
import { ChildVaccinationRecord } from '../types/storage';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { SpeechEngine } from '../voice/speechEngine';
import { emitVoiceNotice, getTtsDisabledMessage } from '../voice/voiceFeedback';
import { useTr } from '../ui/useTr';

interface ChildVaccinationModalProps {
  visible: boolean;
  childRecord?: ChildVaccinationRecord | null;
  onClose: () => void;
}

interface VaccineGroup {
  ageLabelEn: string;
  ageLabelMr: string;
  vaccines: { code: string; nameEn: string; nameMr: string }[];
}

const VACCINE_SCHEDULE: VaccineGroup[] = [
  {
    ageLabelEn: 'At Birth',
    ageLabelMr: 'जन्माच्या वेळी',
    vaccines: [
      { code: 'BCG', nameEn: 'BCG', nameMr: 'बीसीजी (BCG)' },
      { code: 'OPV-0', nameEn: 'OPV 0', nameMr: 'ओपीव्ही-० (OPV 0)' },
      { code: 'Hepatitis-B-0', nameEn: 'Hepatitis B 0', nameMr: 'हिपॅटायटीस बी-० (Hep-B 0)' },
    ],
  },
  {
    ageLabelEn: '6 Weeks',
    ageLabelMr: '६ आठवडे',
    vaccines: [
      { code: 'OPV-1', nameEn: 'OPV 1', nameMr: 'ओपीव्ही-१ (OPV 1)' },
      { code: 'Pentavalent-1', nameEn: 'Pentavalent 1', nameMr: 'पेंटाव्हॅलेंट-१ (Penta 1)' },
      { code: 'fIPV-1', nameEn: 'fIPV 1', nameMr: 'एफ-आयपीव्ही १ (fIPV 1)' },
      { code: 'Rotavirus-1', nameEn: 'Rotavirus 1', nameMr: 'रोटाव्हायरस १ (Rota 1)' },
      { code: 'PCV-1', nameEn: 'PCV 1', nameMr: 'पीसीव्ही-१ (PCV 1)' },
    ],
  },
  {
    ageLabelEn: '10 Weeks',
    ageLabelMr: '१० आठवडे',
    vaccines: [
      { code: 'OPV-2', nameEn: 'OPV 2', nameMr: 'ओपीव्ही-२ (OPV 2)' },
      { code: 'Pentavalent-2', nameEn: 'Pentavalent 2', nameMr: 'पेंटाव्हॅलेंट-२ (Penta 2)' },
      { code: 'Rotavirus-2', nameEn: 'Rotavirus 2', nameMr: 'रोटाव्हायरस २ (Rota 2)' },
    ],
  },
  {
    ageLabelEn: '14 Weeks',
    ageLabelMr: '१४ आठवडे',
    vaccines: [
      { code: 'OPV-3', nameEn: 'OPV 3', nameMr: 'ओपीव्ही-३ (OPV 3)' },
      { code: 'Pentavalent-3', nameEn: 'Pentavalent 3', nameMr: 'पेंटाव्हॅलेंट-३ (Penta 3)' },
      { code: 'Rotavirus-3', nameEn: 'Rotavirus 3', nameMr: 'रोटाव्हायरस ३ (Rota 3)' },
      { code: 'fIPV-2', nameEn: 'fIPV 2', nameMr: 'एफ-आयपीव्ही २ (fIPV 2)' },
      { code: 'PCV-2', nameEn: 'PCV 2', nameMr: 'पीसीव्ही-२ (PCV 2)' },
    ],
  },
  {
    ageLabelEn: '9–12 Months',
    ageLabelMr: '९–१२ महिने',
    vaccines: [
      { code: 'MR-1', nameEn: 'MR 1 (Measles-Rubella)', nameMr: 'एमआर-१ गोवर-रुबेला (MR 1)' },
      { code: 'PCV Booster', nameEn: 'PCV Booster', nameMr: 'पीसीव्ही बूस्टर (PCV Booster)' },
      { code: 'JE-1', nameEn: 'JE 1', nameMr: 'जेई-१ (JE 1)' },
      { code: 'Vitamin-A 1', nameEn: 'Vitamin A Dose 1', nameMr: 'जीवनसत्त्व-ए पहिला डोस (Vit-A 1)' },
    ],
  },
  {
    ageLabelEn: '16–24 Months',
    ageLabelMr: '१६–२४ महिने',
    vaccines: [
      { code: 'MR-2', nameEn: 'MR 2', nameMr: 'एमआर-२ (MR 2)' },
      { code: 'DPT Booster-1', nameEn: 'DPT Booster 1', nameMr: 'डीपीटी बूस्टर-१ (DPT B1)' },
      { code: 'OPV Booster', nameEn: 'OPV Booster', nameMr: 'ओपीव्ही बूस्टर (OPV Booster)' },
      { code: 'JE-2', nameEn: 'JE 2', nameMr: 'जेई-२ (JE 2)' },
    ],
  },
  {
    ageLabelEn: '5–6 Years',
    ageLabelMr: '५–६ वर्षे',
    vaccines: [
      { code: 'DPT Booster-2', nameEn: 'DPT Booster 2', nameMr: 'डीपीटी बूस्टर-२ (DPT B2)' },
    ],
  },
];

export const ChildVaccinationModal: React.FC<ChildVaccinationModalProps> = ({
  visible,
  childRecord,
  onClose,
}) => {
  const { language, localeCode, ttsEnabled } = useLanguage();
  const { updateChildVaccine } = useOfflineData();
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [localVaccines, setLocalVaccines] = useState<Record<string, 'Given' | 'Due' | 'Not Given'>>({});
  const tr = useTr();
  const isMr = language === 'mr';
  const ageLabel = (grp: VaccineGroup) => (isMr ? grp.ageLabelMr : grp.ageLabelEn);

  useEffect(() => () => SpeechEngine.stop(), []);

  useEffect(() => {
    if (!visible || !childRecord) return;
    setLocalVaccines({ ...(childRecord.vaccines || {}) });
  }, [visible, childRecord?.childMemberId, childRecord?.vaccines]);

  if (!childRecord) return null;

  const currentVaccines = localVaccines;

  const handleSpeakOverview = () => {
    if (isSpeaking) {
      SpeechEngine.stop();
      setIsSpeaking(false);
      return;
    }
    if (!ttsEnabled) {
      const msg = getTtsDisabledMessage(localeCode);
      emitVoiceNotice(msg.title, msg.message, 'amber', true);
      return;
    }

    let givenCount = 0;
    let dueCount = 0;
    Object.values(currentVaccines).forEach((status) => {
      if (status === 'Given') givenCount++;
      if (status === 'Due') dueCount++;
    });

    let spoken = '';
      if (language === 'mr') {
        spoken = `बाल लसीकरण नोंदवही. बाळाचे नाव ${childRecord.childName}, वडील ${childRecord.fatherName}, वय ${childRecord.ageMonths} महिने. ${givenCount} लसी दिल्या आहेत आणि ${dueCount} लसी देय आहेत.`;
      } else {
        spoken = `Child immunisation register for ${childRecord.childName}, father ${childRecord.fatherName}, age ${childRecord.ageMonths} months. ${givenCount} vaccines given, ${dueCount} currently due.`;
      }

      SpeechEngine.speak(
        spoken,
        localeCode,
        0.9,
        () => setIsSpeaking(true),
        () => setIsSpeaking(false)
      );
    };

    const handleToggleStatus = (vaccineCode: string) => {
      const currentStatus = currentVaccines[vaccineCode] || 'Not Given';
      let nextStatus: 'Given' | 'Due' | 'Not Given' = 'Given';
      if (currentStatus === 'Given') nextStatus = 'Due';
      else if (currentStatus === 'Due') nextStatus = 'Not Given';
      else nextStatus = 'Given';

      setLocalVaccines((prev) => ({ ...prev, [vaccineCode]: nextStatus }));
      updateChildVaccine(childRecord.childMemberId, vaccineCode, nextStatus, {
        familyUnitId: childRecord.familyUnitId,
        childName: childRecord.childName,
        fatherName: childRecord.fatherName,
        gender: childRecord.gender,
        dob: childRecord.dob,
        ageMonths: childRecord.ageMonths,
        phone: childRecord.phone,
      }).catch(() => {});
    };

    return (
      <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            {/* Header */}
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <ShieldCheck size={20} color={Colors.primary} style={{ marginRight: 6 }} />
                  <Text style={styles.modalTitle}>{childRecord.childName}</Text>
                </View>
                <Text style={styles.modalSub}>
                  {tr('Father', 'वडील')}: {childRecord.fatherName} • {childRecord.ageMonths} {tr('months', 'महिने')} •{' '}
                  {childRecord.gender === 'Female' ? tr('Girl', 'मुलगी') : tr('Boy', 'मुलगा')}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.speakBtn}
                onPress={handleSpeakOverview}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={isSpeaking ? tr('Stop', 'थांबवा') : tr('Listen to vaccine schedule', 'लसीकरण वेळापत्रक ऐका')}
              >
                <Volume2 size={18} color={isSpeaking ? '#FFFFFF' : Colors.primary} />
              </TouchableOpacity>

              <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
                <X size={22} color={Colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* MCTS & DOB Metadata Card */}
            <View style={styles.metaCard}>
              <View style={styles.metaItem}>
                <Hash size={13} color={Colors.textSecondary} style={{ marginRight: 4 }} />
                <Text style={styles.metaLabel}>MCTS / RCH: </Text>
                <Text style={styles.metaValue}>{childRecord.mctsCode || tr('Not available', 'उपलब्ध नाही')}</Text>
              </View>
              <View style={styles.metaItem}>
                <Calendar size={13} color={Colors.textSecondary} style={{ marginRight: 4 }} />
                <Text style={styles.metaLabel}>{tr('Born', 'जन्म')}: </Text>
                <Text style={styles.metaValue}>{childRecord.dob}</Text>
              </View>
            </View>

            {/* Quick instructions banner */}
            <View style={styles.instructionBanner}>
              <Text style={styles.instructionText}>
                💡{' '}
                {tr(
                  'Tap any vaccine to change its status (Given ➔ Due ➔ Not given)',
                  'स्थिती बदलण्यासाठी कोणत्याही लसीवर टॅप करा (दिली ➔ देय ➔ दिली नाही)'
                )}
              </Text>
            </View>

            {/* Vaccines Schedule by Age Group */}
            <ScrollView contentContainerStyle={styles.scheduleList}>
              {VACCINE_SCHEDULE.map((grp) => (
                  <View key={grp.ageLabelEn} style={styles.stageBlock}>
                    <View style={styles.stageHeader}>
                      <Text style={styles.stageTitle}>{ageLabel(grp)}</Text>
                    </View>

                    {grp.vaccines.map((v) => {
                      const status = currentVaccines[v.code] || 'Not Given';
                      const isGiven = status === 'Given';
                      const isDue = status === 'Due';

                      return (
                        <TouchableOpacity
                          key={v.code}
                          style={[
                            styles.vaccineRow,
                            isGiven && styles.vaccineRowGiven,
                            isDue && styles.vaccineRowDue,
                          ]}
                          onPress={() => handleToggleStatus(v.code)}
                          activeOpacity={0.7}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={styles.vaccineName}>
                              {isMr ? v.nameMr : v.nameEn}
                            </Text>
                            <Text style={styles.vaccineCodeText}>{v.code}</Text>
                          </View>

                          {/* Status Pill */}
                          <View
                            style={[
                              styles.statusPill,
                              isGiven && styles.statusPillGiven,
                              isDue && styles.statusPillDue,
                              !isGiven && !isDue && styles.statusPillNotGiven,
                            ]}
                          >
                            {isGiven ? (
                              <>
                                <Check size={12} color="#15803D" style={{ marginRight: 4 }} />
                                <Text style={styles.statusTextGiven}>{tr('Given', 'दिली')}</Text>
                              </>
                            ) : isDue ? (
                              <>
                                <Clock size={12} color="#B45309" style={{ marginRight: 4 }} />
                                <Text style={styles.statusTextDue}>{tr('Due', 'देय')}</Text>
                              </>
                            ) : (
                              <>
                                <AlertCircle size={12} color="#B91C1C" style={{ marginRight: 4 }} />
                                <Text style={styles.statusTextNotGiven}>{tr('Not given', 'दिली नाही')}</Text>
                              </>
                            )}
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
            ))}
                </ScrollView>

          {/* Close CTA */ }
                < TouchableOpacity style = { styles.doneBtn } onPress = { onClose } activeOpacity = { 0.85} >
            <Text style={styles.doneBtnText}>{tr('Done (Close)', 'पूर्ण (बंद करा)')}</Text>
          </TouchableOpacity>
          </View>
        </View>
      </Modal>
    );
  };

  const styles = StyleSheet.create({
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.5)',
      justifyContent: 'flex-end',
    },
    modalContent: {
      backgroundColor: '#FFFFFF',
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingTop: 18,
      paddingHorizontal: 16,
      paddingBottom: 28,
      maxHeight: '90%',
    },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 10,
    },
    modalTitle: {
      fontSize: 17,
      fontWeight: '700',
      color: Colors.textPrimary,
    },
    modalSub: {
      fontSize: 12,
      color: Colors.textSecondary,
      marginTop: 2,
    },
    speakBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: Colors.primaryLight,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 8,
    },
    closeBtn: {
      padding: 6,
    },
    metaCard: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      backgroundColor: '#F9FAFB',
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: Colors.border,
      marginBottom: 10,
    },
    metaItem: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    metaLabel: {
      fontSize: 12,
      color: Colors.textSecondary,
    },
    metaValue: {
      fontSize: 12,
      fontWeight: '700',
      color: Colors.textPrimary,
    },
    instructionBanner: {
      backgroundColor: '#EFF6FF',
      borderRadius: 8,
      padding: 8,
      marginBottom: 10,
    },
    instructionText: {
      fontSize: 11,
      color: '#1E40AF',
      lineHeight: 15,
    },
    scheduleList: {
      paddingBottom: 16,
    },
    stageBlock: {
      marginBottom: 12,
    },
    stageHeader: {
      backgroundColor: '#F3F4F6',
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 6,
      marginBottom: 6,
    },
    stageTitle: {
      fontSize: 12,
      fontWeight: '700',
      color: Colors.textSecondary,
    },
    vaccineRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: '#FFFFFF',
      borderWidth: 1,
      borderColor: Colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginBottom: 6,
    },
    vaccineRowGiven: {
      backgroundColor: '#F0FDF4',
      borderColor: '#BBF7D0',
    },
    vaccineRowDue: {
      backgroundColor: '#FFFBEB',
      borderColor: '#FDE68A',
    },
    vaccineName: {
      fontSize: 13,
      fontWeight: '600',
      color: Colors.textPrimary,
    },
    vaccineCodeText: {
      fontSize: 10,
      color: Colors.textMuted,
      marginTop: 1,
    },
    statusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
      backgroundColor: '#F3F4F6',
    },
    statusPillGiven: {
      backgroundColor: '#DCFCE7',
    },
    statusPillDue: {
      backgroundColor: '#FEF3C7',
    },
    statusPillNotGiven: {
      backgroundColor: '#FEE2E2',
    },
    statusTextGiven: {
      fontSize: 11,
      fontWeight: '700',
      color: '#15803D',
    },
    statusTextDue: {
      fontSize: 11,
      fontWeight: '700',
      color: '#B45309',
    },
    statusTextNotGiven: {
      fontSize: 11,
      fontWeight: '700',
      color: '#B91C1C',
    },
    doneBtn: {
      backgroundColor: Colors.primary,
      paddingVertical: 12,
      borderRadius: 10,
      alignItems: 'center',
      marginTop: 6,
    },
    doneBtnText: {
      color: '#FFFFFF',
      fontSize: 14,
      fontWeight: '700',
    },
  });
