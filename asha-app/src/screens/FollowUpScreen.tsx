/**
 * Follow-ups & referrals — referral and follow-up tasks with priority status.
 * Physical referral validation only (CHO-validated = green verified).
 */
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Linking } from 'react-native';
import { Phone, Check, Route, CircleCheck, ShieldCheck, Pill, Clock, Activity } from 'lucide-react-native';
import { useOfflineData } from '../context/OfflineDataContext';
import { FollowUpTask } from '../types/storage';
import { VisitLogSheet, VisitLogTarget } from '../components/VisitLogSheet';
import { deduplicateTasks } from '../services/taskDeduplication';
import { AppBar, Screen, Card, IconBadge, StatusPill, Segmented, EmptyState, SkeletonRows, Tone, color, radius, space, text, touch, useTr } from '../ui';

/** Server/legacy task text can carry English prefixes like "[Hospital Referral Missed]" — never show them. */
const stripLatinPrefix = (s?: string) => (s || '').replace(/^\[[^\]]*\]\s*/, '').trim();
const hasLatinWords = (s?: string) => /[A-Za-z]{3,}/.test(s || '');

export const FollowUpScreen: React.FC<{ onBack?: () => void }> = ({ onBack }) => {
  const tr = useTr();
  const { followUps, families, visitLogs, toggleFollowUp, isLoading } = useOfflineData();
  const [tab, setTab] = useState<'pending' | 'done'>('pending');
  const [visitTarget, setVisitTarget] = useState<VisitLogTarget | null>(null);

  const latestVisitByTaskTarget = useMemo(() => {
    const map = new Map<string, string>();
    const sorted = visitLogs
      .slice()
      .sort((a, b) => String(b.endTime || b.createdAt).localeCompare(String(a.endTime || a.createdAt)));
    for (const v of sorted) {
      if (v.familyMemberId && !map.has(`m:${v.familyMemberId}`)) map.set(`m:${v.familyMemberId}`, v.visitStatus);
      if (v.familyUnitId && !map.has(`f:${v.familyUnitId}`)) map.set(`f:${v.familyUnitId}`, v.visitStatus);
    }
    return map;
  }, [visitLogs]);

  const uniqueFollowUps = useMemo(
    () =>
      deduplicateTasks(
        followUps.map((t) => ({
          ...t,
          patientId: t.familyMemberId || t.familyUnitId,
        }))
      ),
    [followUps]
  );

  const pending = uniqueFollowUps.filter((t) => !t.isCompleted);
  const done = uniqueFollowUps.filter((t) => t.isCompleted);
  const list = tab === 'pending' ? pending : done;

  const statusOf = (t: FollowUpTask): { tone: Tone; label: string } => {
    if (t.isCompleted) return { tone: 'green', label: tr('Done', 'पूर्ण') };
    if (t.choStatus === 'APPROVED_CHO') return { tone: 'green', label: tr('Verified', 'पडताळले') };
    const missed = /missed/i.test(t.taskType) || (t.sourceReferralId != null && !t.referredToCho);
    if (missed) return { tone: 'red', label: tr('Missed referral', 'चुकलेला संदर्भ') };
    if (t.referredToCho) return { tone: 'amber', label: tr('CHO review', 'सीएचओ आढावा') };
    return { tone: 'amber', label: tr('Due', 'देय') };
  };

  return (
    <View style={styles.flex}>
      {onBack ? <AppBar title={tr('Follow-up', 'पाठपुरावा')} onBack={onBack} backLabel={tr('Back', 'मागे')} /> : null}
      <Screen>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { key: 'pending', label: `${tr('Pending', 'बाकी')} ${pending.length}`, icon: Clock },
            { key: 'done', label: `${tr('Done', 'पूर्ण')} ${done.length}`, icon: CircleCheck },
          ]}
        />

        {isLoading && followUps.length === 0 ? (
          <SkeletonRows count={3} />
        ) : list.length === 0 ? (
          <EmptyState
            icon={CircleCheck}
            title={tab === 'pending' ? tr('No pending work', 'बाकी काम नाही') : tr('Nothing completed yet', 'अजून काही पूर्ण नाही')}
          />
        ) : (
          list.map((item) => {
            const st = statusOf(item);
            const reason = stripLatinPrefix(item.referralReason || item.taskType);
            const lastAttempt = !item.isCompleted
              ? (item.familyMemberId ? latestVisitByTaskTarget.get(`m:${item.familyMemberId}`) : undefined) ||
                (item.familyUnitId ? latestVisitByTaskTarget.get(`f:${item.familyUnitId}`) : undefined)
              : undefined;
            return (
              <Card key={item.id} tone={st.tone}>
                <View style={styles.head}>
                  <IconBadge icon={st.tone === 'green' ? CircleCheck : Route} tone={st.tone} />
                  <View style={styles.flex}>
                    <Text style={text.heading} numberOfLines={1}>
                      {item.name}
                    </Text>
                    {item.houseNumber ? (
                      <Text style={text.caption}>
                        {tr('House', 'घर')} {item.houseNumber}
                      </Text>
                    ) : null}
                  </View>
                  <StatusPill tone={st.tone} label={st.label} />
                </View>

                {reason && !hasLatinWords(reason) ? <Text style={[text.body, styles.gapTop]}>{reason}</Text> : null}

                {item.vitals && !hasLatinWords(item.vitals) ? (
                  <View style={styles.meta}>
                    <Activity size={16} color={color.muted} strokeWidth={2} />
                    <Text style={[text.caption, styles.flex]}>{item.vitals}</Text>
                  </View>
                ) : null}

                {item.prescriptionDetails ? (
                  <View style={[styles.meta, styles.rx]}>
                    <Pill size={16} color={color.amber} strokeWidth={2} />
                    <Text style={[text.caption, styles.flex, { color: color.amberText }]}>{item.prescriptionDetails}</Text>
                  </View>
                ) : null}

                {item.choAdvice ? (
                  <View style={styles.meta}>
                    <ShieldCheck size={16} color={color.green} strokeWidth={2} />
                    <Text style={[text.caption, styles.flex, { color: color.greenText }]}>{item.choAdvice}</Text>
                  </View>
                ) : null}

                {lastAttempt && lastAttempt !== 'Completed' ? (
                  <View style={styles.meta}>
                    <Clock size={16} color={color.amber} strokeWidth={2} />
                    <Text style={[text.caption, styles.flex, { color: color.amberText }]}>
                      {tr('Last visit', 'मागील भेट')}:{' '}
                      {lastAttempt === 'House Locked'
                        ? tr('House Locked', 'घर बंद')
                        : lastAttempt === 'Follow-up Needed'
                        ? tr('Follow-up Needed', 'पाठपुरावा')
                        : tr('Not Available', 'उपलब्ध नाही')}
                    </Text>
                  </View>
                ) : null}

                {item.dueDate && !hasLatinWords(item.dueDate) ? (
                  <View style={styles.meta}>
                    <Clock size={16} color={color.muted} strokeWidth={2} />
                    <Text style={text.caption}>
                      {tr('Due date', 'देय तारीख')}: {item.dueDate}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.actions}>
                  {item.phone ? (
                    <Pressable
                      onPress={() => Linking.openURL(`tel:${item.phone}`)}
                      accessibilityRole="button"
                      accessibilityLabel={tr('Call', 'कॉल करा')}
                      style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                    >
                      <Phone size={18} color={color.accent} strokeWidth={2} />
                      <Text style={styles.actionText}>{tr('Call', 'कॉल करा')}</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => {
                      if (item.isCompleted) {
                        toggleFollowUp(item.id);
                        return;
                      }
                      const fam = families.find((f) => f.id === item.familyUnitId);
                      setVisitTarget({
                        familyUnitId: item.familyUnitId,
                        familyMemberId: item.familyMemberId,
                        followUpId: item.id,
                        title: item.name,
                        subtitle: reason,
                        buildingName: fam?.buildingName,
                        wing: fam?.wing,
                        floor: fam?.floor,
                        flatUnitNumber: fam?.flatUnitNumber,
                      });
                    }}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: item.isCompleted }}
                    accessibilityLabel={item.isCompleted ? tr('Remove completed', 'पूर्ण काढा') : tr('Record visit', 'भेटीची नोंद')}
                    style={({ pressed }) => [styles.actionBtn, item.isCompleted && styles.actionDone, pressed && styles.pressed]}
                  >
                    <Check size={18} color={item.isCompleted ? color.white : color.green} strokeWidth={2.4} />
                    <Text style={[styles.actionText, { color: item.isCompleted ? color.white : color.greenText }]}>
                      {item.isCompleted ? tr('Done', 'पूर्ण') : tr('Record visit', 'भेटीची नोंद')}
                    </Text>
                  </Pressable>
                </View>
              </Card>
            );
          })
        )}
      </Screen>
      <VisitLogSheet target={visitTarget} onClose={() => setVisitTarget(null)} />
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md, flexWrap: 'wrap' },
  gapTop: { marginTop: space.md },
  meta: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, marginTop: space.sm },
  rx: { backgroundColor: color.amberSoft, borderRadius: radius.control, padding: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
  actionBtn: {
    flex: 1,
    minWidth: 120,
    minHeight: touch,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: space.sm,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  actionDone: { backgroundColor: color.green, borderColor: color.green },
  actionText: { ...text.label, color: color.accent, flexShrink: 1 },
  pressed: { transform: [{ scale: 0.98 }] },
});
