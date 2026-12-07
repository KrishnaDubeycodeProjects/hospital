/**
 * परिवार (Families) — searchable household list (big house number · members · R/A/G status).
 * From the ＋ sheet: `autoOpenCreate` opens the new-family form; `intent` shows members inline
 * so one tap reaches the member (to start a survey or a referral).
 */
import {
  normalizePhone,
  validateBuildingName,
  validateFlatUnitNumber,
  validateFloor,
  validateHouseNumber,
  validateName,
  validatePhone,
  validateWing,
} from '../services/formValidation';
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, TextInput, Modal, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { Search, Mic, X, Plus, Users, ClipboardPlus, Route, HousePlus, ChevronRight, UserRound } from 'lucide-react-native';
import { StatusBadge } from '../components/StatusBadge';
import { VoiceRecognition } from '../voice/speechEngine';
import { extractSearchQuery } from '../voice/smartExtract';
import { useOfflineData } from '../context/OfflineDataContext';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { FamilyMember, FamilyUnit } from '../types/storage';
import { fuzzySearchFamilies, SearchMatchResult } from '../services/fuzzySearch';
import { formatLocationBreadcrumb, formatTileLabel } from '../services/locationHeatmap';
import { getStorageWorkerPhone } from '../storage/OfflineStorageService';
import {
  Button,
  Card,
  Chips,
  EmptyState,
  Field,
  IconButton,
  SkeletonRows,
  StatusPill,
  color,
  monoCode,
  radius,
  space,
  tabularNum,
  text,
  tonePalette,
  touch,
  useTr,
  elevation,
} from '../ui';

interface FamiliesScreenProps {
  onSelectFamily: (houseNo: number, familyName: string) => void;
  onSelectMember?: (member: FamilyMember, houseNo: number, familyName: string) => void;
  /** From the ＋ sheet: highlight "choose a member" for a survey or a referral. */
  intent?: 'survey' | 'referral' | null;
  /** From the ＋ sheet: open the "new family" form immediately. */
  autoOpenCreate?: boolean;
}

type Filter = 'all' | 'due' | 'visited' | 'new';

const houseNoOf = (f: FamilyUnit) => Number(f.houseNumber) || f.sequentialNumber;

export const FamiliesScreen: React.FC<FamiliesScreenProps> = ({ onSelectFamily, onSelectMember, intent = null, autoOpenCreate = false }) => {
  const tr = useTr();
  const { families, members, addFamily, isLoading } = useOfflineData();
  const { language, localeCode } = useLanguage();
  const { user } = useAuth();

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [isListening, setIsListening] = useState(false);

  // New family form
  const [showAddModal, setShowAddModal] = useState(false);
  const [newHeadName, setNewHeadName] = useState('');
  const [newHouseNo, setNewHouseNo] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newBuildingName, setNewBuildingName] = useState('');
  const [newWing, setNewWing] = useState('');
  const [newFloor, setNewFloor] = useState('');
  const [newFlatUnitNumber, setNewFlatUnitNumber] = useState('');
  const [newToiletType, setNewToiletType] = useState<FamilyUnit['toiletType'] | undefined>(undefined);
  const [newWaterSource, setNewWaterSource] = useState<FamilyUnit['waterSource'] | undefined>(undefined);
  const [newRationCardType, setNewRationCardType] = useState<FamilyUnit['rationCardType'] | undefined>(undefined);
  const [newRationCardNumber, setNewRationCardNumber] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (autoOpenCreate) setShowAddModal(true);
  }, [autoOpenCreate]);

  const startVoiceSearch = () => {
    if (isListening) {
      VoiceRecognition.stop();
      setIsListening(false);
      return;
    }
    setIsListening(true);
    VoiceRecognition.start(
      localeCode,
      (spoken) => {
        setSearchQuery(extractSearchQuery(spoken, language));
        setIsListening(false);
      },
      () => setIsListening(false)
    );
  };

  const closeForm = () => {
    setShowAddModal(false);
    setFormError(null);
  };

  const handleCreateFamily = async () => {
    const head = newHeadName.trim().replace(/\s+/g, ' ');
    const house = newHouseNo.trim();
    const phoneDigits = normalizePhone(newPhone);
    const error =
      validateName(head, tr) ||
      validateHouseNumber(house, tr) ||
      validatePhone(newPhone, tr) ||
      validateBuildingName(newBuildingName, tr) ||
      validateWing(newWing, tr) ||
      validateFloor(newFloor, tr) ||
      validateFlatUnitNumber(newFlatUnitNumber, tr);
    if (error) {
      setFormError(error);
      return;
    }
    setSaving(true);
    try {
      await addFamily({
        // Next free number (families.length + 1 collided with existing numbers after a delete)
        sequentialNumber: families.reduce((max, f) => Math.max(max, Number(f.sequentialNumber) || 0), 0) + 1,
        houseNumber: Number(house) || house,
        headName: head,
        primaryPhone: phoneDigits, // optional — members share the head's phone
        villageName: user?.village || '',
        buildingName: newBuildingName.trim().replace(/\s+/g, ' ') || undefined,
        wing: newWing.trim().replace(/\s+/g, ' ') || undefined,
        floor: newFloor.trim().replace(/\s+/g, ' ') || undefined,
        flatUnitNumber: newFlatUnitNumber.trim().replace(/\s+/g, ' ') || undefined,
        toiletType: newToiletType,
        waterSource: newWaterSource,
        rationCardType: newRationCardType,
        rationCardNumber: newRationCardNumber.trim() || undefined,
        bplCard: newRationCardType ? newRationCardType === 'BPL' || newRationCardType === 'AAY' : undefined,
        visitIntervalDays: 15,
        nextVisitDate: new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0],
        lastVisitedAt: null,
        ashaWorkerPhone: getStorageWorkerPhone(),
        status: '15days',
        totalMembers: 0,
        hasPregnancy: false,
        hasDisease: false,
        hasChild: false,
        markedForHomeVisit: true,
      });
      setNewHeadName('');
      setNewHouseNo('');
      setNewPhone('');
      setNewBuildingName('');
      setNewWing('');
      setNewFloor('');
      setNewFlatUnitNumber('');
      setNewToiletType(undefined);
      setNewWaterSource(undefined);
      setNewRationCardType(undefined);
      setNewRationCardNumber('');
      closeForm();
    } catch (e: any) {
      setFormError(e?.message || tr('Could not save family. Please check entries.', 'कुटुंब जतन करता आले नाही. कृपया माहिती तपासा.'));
    } finally {
      setSaving(false);
    }
  };

  const searchResults: SearchMatchResult[] = fuzzySearchFamilies(searchQuery, families, members);
  const filtered = searchResults.filter(({ family }) => {
    if (filter === 'due') return family.status === '7days' || family.status === '15days' || family.status === '30days';
    if (filter === 'visited') return family.status === 'visited';
    if (filter === 'new') return family.status === 'noData';
    return true;
  });

  const counts = useMemo(
    () => ({
      due: families.filter((f) => f.status === '7days' || f.status === '15days' || f.status === '30days').length,
      visited: families.filter((f) => f.status === 'visited').length,
      fresh: families.filter((f) => f.status === 'noData').length,
    }),
    [families]
  );

  const membersOf = (familyId: string) => members.filter((m) => m.familyUnitId === familyId);

  const pickMember = (m: FamilyMember, f: FamilyUnit) => {
    if (onSelectMember) onSelectMember(m, houseNoOf(f), f.headName);
    else onSelectFamily(houseNoOf(f), f.headName);
  };

  const intentTone = intent === 'referral' ? 'red' : 'green';
  const intentPalette = tonePalette(intentTone);

  const renderFamily = ({ item }: { item: SearchMatchResult }) => {
    const { family, matchedMember } = item;
    const house = houseNoOf(family);
    const fm = membersOf(family.id);
    const statusTone = tonePalette(family.status === '7days' ? 'red' : family.status === '15days' ? 'amber' : family.status === 'visited' ? 'green' : 'neutral');
    return (
      <View style={styles.cardWrap}>
        <Pressable
          onPress={() => onSelectFamily(house, family.headName)}
          accessibilityRole="button"
          accessibilityLabel={`${tr('House', 'घर')} ${house}, ${family.headName}`}
          style={({ pressed }) => [styles.familyCard, pressed && styles.pressed]}
        >
          <View style={[styles.houseNo, { backgroundColor: statusTone.bg }]}>
            {(() => {
              const tileLabel = formatTileLabel({ flatUnitNumber: family.flatUnitNumber, houseNo: house });
              return (
                <Text
                  style={[
                    tileLabel.length > 3 ? styles.houseNoCompact : styles.houseNoDisplay,
                    { color: statusTone.text },
                  ]}
                  numberOfLines={1}
                >
                  {tileLabel}
                </Text>
              );
            })()}
          </View>
          <View style={styles.familyText}>
            <Text style={text.heading} numberOfLines={1}>
              {family.headName}
            </Text>
            {family.buildingName || family.flatUnitNumber ? (
              <Text style={text.caption} numberOfLines={1}>
                {formatLocationBreadcrumb(
                  {
                    buildingName: family.buildingName,
                    wing: family.wing,
                    floor: family.floor,
                    flatUnitNumber: family.flatUnitNumber,
                    houseNo: house,
                    villageName: family.villageName,
                  },
                  {
                    wingPrefix: tr('Wing', 'विंग'),
                    floorPrefix: tr('Floor', 'मजला'),
                    flatPrefix: tr('Flat', 'फ्लॅट'),
                    housePrefix: tr('House', 'घर'),
                  }
                )}
              </Text>
            ) : null}
            <View style={styles.metaRow}>
              <Users size={14} color={color.muted} strokeWidth={2} />
              <Text style={[text.caption, tabularNum]}>
                {fm.length || family.totalMembers} {tr('Members', 'सदस्य')}
              </Text>
            </View>
            <StatusBadge type={family.status} />
          </View>
          <ChevronRight size={20} color={color.faint} strokeWidth={2} />
        </Pressable>

        {/* Intent mode (＋ sheet): members inline, one tap to the member */}
        {intent && fm.length > 0 ? (
          <View style={styles.memberChips}>
            {fm.map((m) => (
              <Pressable
                key={m.id}
                onPress={() => pickMember(m, family)}
                accessibilityRole="button"
                accessibilityLabel={m.name}
                style={({ pressed }) => [styles.memberChip, { borderColor: intentPalette.line }, pressed && styles.pressed]}
              >
                <UserRound size={16} color={intentPalette.fg} strokeWidth={2} />
                <Text style={styles.memberChipText} numberOfLines={1}>
                  {m.name}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {!intent && matchedMember ? (
          <Pressable
            onPress={() => pickMember(matchedMember, family)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.matchRow, pressed && styles.pressed]}
          >
            <UserRound size={16} color={color.accent} strokeWidth={2} />
            <Text style={[text.label, styles.flex]} numberOfLines={1}>
              {matchedMember.name}
            </Text>
            {matchedMember.relationship ? <StatusPill tone="neutral" label={matchedMember.relationship} /> : null}
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.top}>
        {intent ? (
          <View style={[styles.intentBanner, { backgroundColor: intentPalette.bg, borderColor: intentPalette.line }]}>
            {intent === 'referral' ? (
              <Route size={20} color={intentPalette.fg} strokeWidth={2} />
            ) : (
              <ClipboardPlus size={20} color={intentPalette.fg} strokeWidth={2} />
            )}
            <Text style={[text.label, { color: intentPalette.text }]}>
              {intent === 'referral' ? tr('Choose member — referral', 'सदस्य निवडा — संदर्भ') : tr('Choose member — check', 'सदस्य निवडा — तपासणी')}
            </Text>
          </View>
        ) : null}

        <View style={styles.searchRow}>
          <Search size={20} color={color.muted} strokeWidth={2} />
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={
              isListening
                ? tr('Listening…', 'ऐकत आहे…')
                : tr('Name, building, flat, or house no.', 'नाव, इमारत, फ्लॅट किंवा घर क्रमांक')
            }
            placeholderTextColor={color.faint}
            accessibilityLabel={tr('Search', 'शोधा')}
          />
          {searchQuery ? <IconButton icon={X} label={tr('Clear', 'साफ करा')} onPress={() => setSearchQuery('')} /> : null}
          <IconButton icon={Mic} tone="accent" filled={isListening} label={tr('Search by voice', 'बोलून शोधा')} onPress={startVoiceSearch} />
        </View>

        <View style={styles.filterRow}>
          <View style={styles.flex}>
            <Chips
              value={filter}
              onChange={setFilter}
              options={[
                { key: 'all', label: tr('All', 'सर्व'), count: families.length },
                { key: 'due', label: tr('Due', 'देय'), count: counts.due, tone: 'amber' },
                { key: 'visited', label: tr('Done', 'पूर्ण'), count: counts.visited, tone: 'green' },
                { key: 'new', label: tr('New', 'नवीन'), count: counts.fresh, tone: 'neutral' },
              ]}
            />
          </View>
          <Pressable
            onPress={() => setShowAddModal(true)}
            accessibilityRole="button"
            accessibilityLabel={tr('New family', 'नवीन कुटुंब')}
            style={({ pressed }) => [styles.addBtn, pressed && styles.pressed]}
          >
            <Plus size={24} color={color.white} strokeWidth={2.4} />
          </Pressable>
        </View>
      </View>

      {isLoading && families.length === 0 ? (
        <View style={styles.listPad}>
          <SkeletonRows count={5} />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.family.id}
          renderItem={renderFamily}
          contentContainerStyle={styles.listPad}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <EmptyState
              icon={searchQuery ? Search : HousePlus}
              tone={searchQuery ? 'neutral' : 'accent'}
              title={searchQuery ? tr('No family found', 'कुटुंब सापडले नाही') : tr('No families yet', 'अद्याप कुटुंब नाही')}
              action={
                searchQuery ? undefined : (
                  <Button label={tr('New family', 'नवीन कुटुंब')} icon={Plus} full={false} onPress={() => setShowAddModal(true)} />
                )
              }
            />
          }
        />
      )}

      {/* New family form */}
      <Modal visible={showAddModal} transparent animationType="slide" onRequestClose={closeForm}>
        <Pressable style={styles.scrim} onPress={closeForm} accessibilityLabel={tr('Close', 'बंद करा')} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.sheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={text.title}>{tr('New family', 'नवीन कुटुंब')}</Text>
              <IconButton icon={X} label={tr('Close', 'बंद करा')} onPress={closeForm} />
            </View>
            <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
              <Field label={tr('Head of family name', 'कुटुंबप्रमुखाचे नाव')} voice="name" value={newHeadName} onChangeText={(v) => { setNewHeadName(v); setFormError(null); }} autoFocus />
              <Field label={tr('House number', 'घर क्रमांक')} voice="house" value={newHouseNo} onChangeText={(v) => { setNewHouseNo(v.replace(/[^0-9A-Za-z/-]/g, '')); setFormError(null); }} keyboardType="number-pad" maxLength={6} />
              <Field
                label={tr('Mobile (optional)', 'मोबाईल (ऐच्छिक)')} voice="phone"
                value={newPhone}
                onChangeText={(v) => { setNewPhone(v.replace(/[^0-9]/g, '')); setFormError(null); }}
                keyboardType="phone-pad"
                maxLength={10}
                helper={tr('All members will use this number', 'सर्व सदस्य हाच क्रमांक वापरतील')}
              />
              <Field
                label={tr('Building name (optional)', 'इमारतीचे नाव (ऐच्छिक)')}
                voice="text"
                value={newBuildingName}
                onChangeText={(v) => { setNewBuildingName(v); setFormError(null); }}
                maxLength={100}
              />
              <View style={styles.twoCol}>
                <View style={styles.flex}>
                  <Field
                    label={tr('Wing (optional)', 'विंग (ऐच्छिक)')}
                    voice="text"
                    value={newWing}
                    onChangeText={(v) => { setNewWing(v); setFormError(null); }}
                    maxLength={20}
                  />
                </View>
                <View style={styles.flex}>
                  <Field
                    label={tr('Floor (optional)', 'मजला (ऐच्छिक)')}
                    voice="text"
                    value={newFloor}
                    onChangeText={(v) => { setNewFloor(v); setFormError(null); }}
                    maxLength={15}
                  />
                </View>
              </View>
              <Field
                label={tr('Flat / unit number (optional)', 'फ्लॅट / युनिट क्रमांक (ऐच्छिक)')}
                voice="text"
                value={newFlatUnitNumber}
                onChangeText={(v) => { setNewFlatUnitNumber(v); setFormError(null); }}
                maxLength={20}
              />
              <Text style={text.label}>{tr('Toilet / sanitation', 'शौचालय सुविधा')}</Text>
              <Chips
                value={newToiletType || ''}
                onChange={(v) => setNewToiletType((v === newToiletType ? undefined : v) as FamilyUnit['toiletType'])}
                options={[
                  { key: 'Septic Tank', label: tr('Septic Tank', 'सेप्टिक टँक') },
                  { key: 'Soak Pit', label: tr('Soak Pit', 'शोष खड्डा') },
                  { key: 'Open Defecation', label: tr('Open', 'उघड्यावर') },
                  { key: 'Other', label: tr('Other', 'इतर') },
                ]}
              />
              <Text style={text.label}>{tr('Drinking water', 'पिण्याचे पाणी')}</Text>
              <Chips
                value={newWaterSource || ''}
                onChange={(v) => setNewWaterSource((v === newWaterSource ? undefined : v) as FamilyUnit['waterSource'])}
                options={[
                  { key: 'Tap Water', label: tr('Tap Water', 'नळ पाणी') },
                  { key: 'Handpump', label: tr('Handpump', 'हातपंप') },
                  { key: 'India Mark-II', label: 'India Mark-II' },
                  { key: 'Well', label: tr('Well', 'विहीर') },
                  { key: 'Other', label: tr('Other', 'इतर') },
                ]}
              />
              <Text style={text.label}>{tr('Ration card', 'रेशन कार्ड')}</Text>
              <Chips
                value={newRationCardType || ''}
                onChange={(v) => setNewRationCardType((v === newRationCardType ? undefined : v) as FamilyUnit['rationCardType'])}
                options={[
                  { key: 'BPL', label: 'BPL' },
                  { key: 'AAY', label: 'AAY' },
                  { key: 'APL', label: 'APL' },
                  { key: 'None', label: tr('None', 'नाही') },
                ]}
              />
              {newRationCardType && newRationCardType !== 'None' ? (
                <Field
                  label={tr('Ration card number (optional)', 'रेशन कार्ड क्रमांक (ऐच्छिक)')}
                  value={newRationCardNumber}
                  onChangeText={(v) => setNewRationCardNumber(v.replace(/[^0-9A-Za-z/-]/g, ''))}
                  maxLength={30}
                />
              ) : null}
              {formError ? (
                <Card tone="red">
                  <Text style={[text.label, { color: color.redText }]}>{formError}</Text>
                </Card>
              ) : null}
              <Button label={tr('Save', 'जतन करा')} icon={HousePlus} loading={saving} onPress={handleCreateFamily} />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.canvas },
  flex: { flex: 1 },
  top: { paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  intentBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch,
    paddingHorizontal: space.lg,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 56,
    paddingLeft: space.md,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: color.surface,
  },
  searchInput: { flex: 1, fontSize: 17, fontWeight: '600', color: color.ink, paddingVertical: space.sm, marginLeft: space.sm },
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  addBtn: {
    width: touch,
    height: touch,
    borderRadius: radius.control,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listPad: { padding: space.lg, gap: space.md, paddingBottom: space.xxl * 2 },
  cardWrap: { gap: space.sm },
  familyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    ...elevation.card,
  },
  pressed: { transform: [{ scale: 0.98 }], opacity: 0.92 },
  houseNo: { width: 64, height: 64, paddingHorizontal: 4, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  houseNoDisplay: { ...monoCode, fontSize: 24, fontWeight: '800', textAlign: 'center' },
  houseNoCompact: { ...monoCode, fontSize: 15, fontWeight: '800', textAlign: 'center' },
  familyText: { flex: 1, gap: 4 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  memberChips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingLeft: space.sm },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touch,
    maxWidth: '100%',
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    backgroundColor: color.surface,
  },
  memberChipText: { ...text.label },
  matchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch,
    paddingHorizontal: space.lg,
    marginLeft: space.lg,
    borderRadius: radius.control,
    backgroundColor: color.accentSoft,
  },
  scrim: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: {
    backgroundColor: color.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: space.lg,
    paddingBottom: space.xl,
    maxHeight: 620,
  },
  sheetHandle: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: color.line, marginTop: space.sm },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: space.sm },
  form: { gap: space.lg, paddingBottom: space.lg },
  twoCol: { flexDirection: 'row', gap: space.md },
});
