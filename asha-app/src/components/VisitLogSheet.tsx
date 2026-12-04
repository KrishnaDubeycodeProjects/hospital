/**
 * Smart Visit Logging Modal (Subtask #5 Feature 3).
 *
 * Replaces instant "Visit done" / "Mark done" taps cleanly:
 *  - Auto-captures `startTime` when opened
 *  - Collects outcome (`Completed`, `House Locked`, `Follow-up Needed`, `Not Available`),
 *    optional drive/survey outcome chip, and voice-capable notes
 *  - Auto-captures `endTime` + `durationMins` on submit
 *  - Only `Completed` updates household completed status / reduces remaining count
 */
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Building2, Clock, CheckCircle2, Home } from 'lucide-react-native';
import { VisitStatus } from '../types/storage';
import { useOfflineData } from '../context/OfflineDataContext';
import { Button, Card, Chips, Field, Sheet, StatusPill, color, space, text, useTr } from '../ui';

export interface VisitLogTarget {
  familyUnitId?: string;
  familyMemberId?: string;
  broadcastId?: number;
  followUpId?: string;
  title: string;
  subtitle?: string;
  buildingName?: string;
  wing?: string;
  floor?: string;
  flatUnitNumber?: string;
  defaultStatus?: VisitStatus;
}

const formatClock = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export const VisitLogSheet: React.FC<{
  target: VisitLogTarget | null;
  onClose: () => void;
  onLogged?: (visitStatus: VisitStatus) => void;
}> = ({ target, onClose, onLogged }) => {
  const tr = useTr();
  const { logVisit } = useOfflineData();
  const [visitStatus, setVisitStatus] = useState<VisitStatus>('Completed');
  const [outcome, setOutcome] = useState<string>('Routine Visit');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const startIsoRef = useRef<string>(new Date().toISOString());

  useEffect(() => {
    if (!target) return;
    startIsoRef.current = new Date().toISOString();
    setVisitStatus(target.defaultStatus || 'Completed');
    setOutcome(target.broadcastId ? 'Drive Completed' : 'Routine Visit');
    setNotes('');
    setSaving(false);
  }, [target]);

  const handleSubmit = async () => {
    if (!target || saving) return;
    setSaving(true);
    try {
      const endIso = new Date().toISOString();
      const startMs = Date.parse(startIsoRef.current) || Date.now();
      const durationMins = Math.max(1, Math.round((Date.now() - startMs) / 60000));
      await logVisit({
        familyUnitId: target.familyUnitId,
        familyMemberId: target.familyMemberId,
        broadcastId: target.broadcastId,
        followUpId: target.followUpId,
        buildingName: target.buildingName,
        wing: target.wing,
        floor: target.floor,
        flatUnitNumber: target.flatUnitNumber,
        startTime: startIsoRef.current,
        endTime: endIso,
        durationMins,
        visitStatus,
        outcome: visitStatus === 'Completed' ? outcome : undefined,
        notes: notes.trim() || undefined,
      });
      onLogged?.(visitStatus);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    if (saving) return;
    setNotes('');
    onClose();
  };

  const addrLine = [
    target?.buildingName,
    target?.wing ? `${tr('विंग', 'विंग', 'Wing')} ${target.wing}` : null,
    target?.floor ? `${tr('मंजिल', 'मजला', 'Floor')} ${target.floor}` : null,
    target?.flatUnitNumber ? `${tr('फ्लैट', 'फ्लॅट', 'Flat')} ${target.flatUnitNumber}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Sheet
      visible={!!target}
      onClose={handleClose}
      title={tr('भेंट दर्ज करें', 'भेट नोंदवा', 'Log field visit')}
      closeLabel={tr('बंद करें', 'बंद करा', 'Close')}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {target ? (
          <Card>
            <View style={styles.row}>
              {target.buildingName ? (
                <Building2 size={18} color={color.accent} strokeWidth={2} />
              ) : (
                <Home size={18} color={color.accent} strokeWidth={2} />
              )}
              <View style={styles.flex}>
                <Text style={text.heading} numberOfLines={2}>
                  {target.title}
                </Text>
                {addrLine || target.subtitle ? (
                  <Text style={text.caption} numberOfLines={2}>
                    {addrLine || target.subtitle}
                  </Text>
                ) : null}
              </View>
            </View>
            <View style={styles.timeRow}>
              <StatusPill
                tone="accent"
                icon={Clock}
                label={`${tr('शुरू', 'सुरुवात', 'Started')}: ${formatClock(startIsoRef.current)}`}
              />
            </View>
          </Card>
        ) : null}

        <Text style={text.label}>{tr('भेंट की स्थिति', 'भेटीची स्थिती', 'Visit status')}</Text>
        <Chips
          value={visitStatus}
          onChange={setVisitStatus}
          options={[
            { key: 'Completed', label: tr('पूर्ण हुई', 'पूर्ण', 'Completed'), tone: 'green' },
            { key: 'House Locked', label: tr('ताला बंद', 'घर बंद', 'House Locked'), tone: 'amber' },
            { key: 'Follow-up Needed', label: tr('फॉलो-अप', 'पाठपुरावा', 'Follow-up Needed'), tone: 'red' },
            { key: 'Not Available', label: tr('उपलब्ध नहीं', 'उपलब्ध नाही', 'Not Available'), tone: 'amber' },
          ]}
        />

        {visitStatus === 'Completed' ? (
          <>
            <Text style={text.label}>{tr('कार्य / सर्वेक्षण परिणाम', 'काम / सर्वेक्षण परिणाम', 'Outcome')}</Text>
            <Chips
              value={outcome}
              onChange={setOutcome}
              options={[
                { key: 'Routine Visit', label: tr('नियमित भेंट', 'नियमित भेट', 'Routine Visit'), tone: 'accent' },
                { key: 'Drive Completed', label: tr('अभियान पूर्ण', 'मोहीम पूर्ण', 'Drive Completed'), tone: 'green' },
                { key: 'Survey Completed', label: tr('सर्वेक्षण पूर्ण', 'सर्वेक्षण पूर्ण', 'Survey Completed'), tone: 'green' },
                { key: 'Counseling Given', label: tr('परामर्श दिया', 'समुपदेशन', 'Counseling Given'), tone: 'accent' },
              ]}
            />
          </>
        ) : (
          <Card tone="amber">
            <Text style={[text.caption, { color: color.amberText }]}>
              {tr(
                'अधूरी भेंट उपस्थिति दर्ज करेगी पर पूर्ण फ्लैट संख्या में नहीं जुड़ेगी।',
                'अपूर्ण भेटीमुळे हजेरी नोंदवली जाईल पण पूर्ण फ्लॅट संख्येत वाढ होणार नाही.',
                'Incomplete status records attendance but will not increment Completed flats.'
              )}
            </Text>
          </Card>
        )}

        <Field
          label={tr('टिप्पणी / विवरण (वैकल्पिक)', 'टीप / तपशील (ऐच्छिक)', 'Visit notes')}
          value={notes}
          onChangeText={setNotes}
          maxLength={500}
          multiline
          voice="long"
          placeholder={tr('जैसे: टीकाकरण समझाया, अगली तारीख बताई', 'उदा. लसीकरण समजावले, पुढील तारीख दिली', 'e.g. Verified card or reason house locked')}
        />

        <Button
          label={tr('भेंट सेव करें', 'भेट सेव्ह करा', 'Save visit')}
          icon={CheckCircle2}
          loading={saving}
          onPress={handleSubmit}
        />
      </ScrollView>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  body: { gap: space.md, paddingBottom: space.xl },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
  timeRow: { marginTop: space.sm, alignItems: 'flex-start' },
});
