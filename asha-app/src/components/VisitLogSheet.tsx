/**
 * Smart Visit Logging Modal (Subtask #5 Feature 3).
 *
 * Bilingual English + Marathi UI (`tr(en, mr)`):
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
import { validateVisitLogInput } from '../services/syncValidation';
import {
  FamilyProximityResult,
  validateOrCaptureFamilyLocation,
  warmUpLocationCache,
} from '../services/locationService';
import { LocationGateBanner } from './LocationGateBanner';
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
  const { families, logVisit } = useOfflineData();
  const targetFamily = React.useMemo(
    () => (target?.familyUnitId ? families.find((f) => f.id === target.familyUnitId) || null : null),
    [families, target?.familyUnitId]
  );
  const [proximity, setProximity] = useState<FamilyProximityResult | null>(null);
  const [visitStatus, setVisitStatus] = useState<VisitStatus>('Completed');
  const [outcome, setOutcome] = useState<string>('Routine Visit');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const startIsoRef = useRef<string>(new Date().toISOString());

  useEffect(() => {
    if (!target) return;
    startIsoRef.current = new Date().toISOString();
    setVisitStatus(target.defaultStatus || 'Completed');
    setOutcome(target.broadcastId ? 'Drive Completed' : 'Routine Visit');
    setNotes('');
    setError(null);
    setSaving(false);
    warmUpLocationCache(true).catch(() => {});
  }, [target]);

  const handleSubmit = async () => {
    if (!target || saving) return;
    setError(null);
    const validationErr = validateVisitLogInput(
      {
        familyMemberId: target.familyMemberId,
        visitStatus,
        buildingName: target.buildingName,
        wing: target.wing,
        floor: target.floor,
        flatUnitNumber: target.flatUnitNumber,
        notes: notes.trim() || undefined,
      },
      tr
    );
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setSaving(true);
    try {
      // Always perform a fresh per-mutation GPS validation (never reuse cached mount proximity)
      const locCheck =
        targetFamily != null
          ? await validateOrCaptureFamilyLocation(targetFamily.location)
          : target.familyUnitId
          ? await validateOrCaptureFamilyLocation(null)
          : null;
      if (locCheck) setProximity(locCheck);
      if (locCheck && !locCheck.valid) {
        setError(locCheck.message);
        return;
      }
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
        latitude: locCheck?.evidence?.latitude,
        longitude: locCheck?.evidence?.longitude,
        locationAccuracy: locCheck?.evidence?.accuracy,
        distanceMeters: locCheck?.evidence?.distanceMeters,
        locationMocked: locCheck?.evidence?.mocked,
        locationEvidence: locCheck?.evidence,
      });
      onLogged?.(visitStatus);
      onClose();
    } catch (e: any) {
      setError(
        e?.message ||
          tr('Could not save visit. Please check entries.', 'भेट जतन करता आली नाही. कृपया माहिती तपासा.')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    if (saving) return;
    setNotes('');
    setError(null);
    onClose();
  };

  const addrLine = [
    target?.buildingName,
    target?.wing ? `${tr('Wing', 'विंग')} ${target.wing}` : null,
    target?.floor ? `${tr('Floor', 'मजला')} ${target.floor}` : null,
    target?.flatUnitNumber ? `${tr('Flat', 'फ्लॅट')} ${target.flatUnitNumber}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Sheet
      inline
      visible={!!target}
      onClose={handleClose}
      title={tr('Record visit', 'भेटीची नोंद')}
      closeLabel={tr('Close', 'बंद करा')}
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
                label={`${tr('Started', 'सुरुवात')}: ${formatClock(startIsoRef.current)}`}
              />
            </View>
          </Card>
        ) : null}

        {targetFamily ? (
          <LocationGateBanner family={targetFamily} onStatusChange={setProximity} />
        ) : null}

        <Text style={text.label}>{tr('Visit status', 'भेटीची स्थिती')}</Text>
        <Chips
          value={visitStatus}
          onChange={setVisitStatus}
          options={[
            { key: 'Completed', label: tr('Completed', 'पूर्ण'), tone: 'green' },
            { key: 'House Locked', label: tr('House Locked', 'घर बंद'), tone: 'amber' },
            { key: 'Follow-up Needed', label: tr('Follow-up Needed', 'पाठपुरावा'), tone: 'red' },
            { key: 'Not Available', label: tr('Not Available', 'उपलब्ध नाही'), tone: 'amber' },
          ]}
        />

        {visitStatus === 'Completed' ? (
          <>
            <Text style={text.label}>{tr('Outcome', 'काम / सर्वेक्षण परिणाम')}</Text>
            <Chips
              value={outcome}
              onChange={setOutcome}
              options={[
                { key: 'Routine Visit', label: tr('Routine Visit', 'नियमित भेट'), tone: 'accent' },
                { key: 'Drive Completed', label: tr('Drive Completed', 'मोहीम पूर्ण'), tone: 'green' },
                { key: 'Survey Completed', label: tr('Survey Completed', 'सर्वेक्षण पूर्ण'), tone: 'green' },
                { key: 'Counseling Given', label: tr('Counseling Given', 'समुपदेशन'), tone: 'accent' },
              ]}
            />
          </>
        ) : (
          <Card tone="amber">
            <Text style={[text.caption, { color: color.amberText }]}>
              {tr(
                'If the house is locked or the person is away, your visit is saved without marking it completed.',
                'घर बंद असल्यास किंवा व्यक्ती घरी नसल्यास भेट नोंदवली जाईल पण काम पूर्ण मानले जाणार नाही.'
              )}
            </Text>
          </Card>
        )}

        <Field
          label={tr('Visit notes', 'टीप / तपशील (ऐच्छिक)')}
          value={notes}
          onChangeText={(v) => { setNotes(v); setError(null); }}
          maxLength={500}
          multiline
          voice="long"
          placeholder={tr('e.g. Verified card or reason house locked', 'उदा. लसीकरण समजावले, पुढील तारीख दिली')}
        />

        {error ? (
          <Card tone="red">
            <Text style={[text.label, { color: color.redText }]}>{error}</Text>
          </Card>
        ) : null}

        <Button
          label={tr('Save visit', 'भेट सेव्ह करा')}
          icon={CheckCircle2}
          loading={saving}
          onPress={handleSubmit}
        />
      </ScrollView>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  body: { gap: space.md, paddingBottom: space.xxl },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1, minWidth: 0 },
  timeRow: { marginTop: space.sm, alignItems: 'flex-start' },
});
