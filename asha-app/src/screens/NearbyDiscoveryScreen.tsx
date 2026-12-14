/**
 * Nearby Location Discovery (Section 29):
 *  - Triggered from the bottom-nav location button (replacing +).
 *  - Captures current GPS, retrieves buildings/families within 500m radius.
 *  - Sorts primarily by healthcare priority (Urgent -> Due -> Routine), then distance, then due date.
 *  - Supports text + EN/MR voice search and drill-down: Nearby -> Area -> Street/Cluster -> Building -> Family.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ArrowLeft,
  Building2,
  ChevronRight,
  Compass,
  Layers,
  MapPin,
  Mic,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react-native';
import { SpeakButton } from '../components/SpeakButton';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { HealthcarePriorityLevel, PriorityWorkItem } from '../services/clinicalPriority';
import { formatBuildingLabel } from '../services/locationHeatmap';
import {
  acquireCurrentLocation,
  getCachedLocationPoint,
  haversineMeters,
  LocationAcquisitionResult,
  NEARBY_DISCOVERY_RADIUS_METERS,
  openDeviceLocationSettings,
} from '../services/locationService';
import { extractSearchQuery } from '../voice/smartExtract';
import { VoiceRecognition } from '../voice/speechEngine';
import { AppBar, IconButton, color, useTr } from '../ui';

interface NearbyDiscoveryScreenProps {
  onBack: () => void;
  onSelectFamily: (houseNo: number, familyName: string) => void;
}

interface NearbyFamilyItem {
  familyId: string;
  buildingKey: string;
  houseNo: number;
  headName: string;
  areaName: string;
  clusterName: string;
  buildingLabel: string;
  distanceMeters: number;
  priorityLevel: HealthcarePriorityLevel;
  priorityRank: number;
  dueDateIso: string | null;
  reasonEn: string;
  reasonMr: string;
}

interface NearbyBuildingGroup {
  key: string;
  buildingLabel: string;
  areaName: string;
  clusterName: string;
  minDistanceMeters: number;
  highestPriorityLevel: HealthcarePriorityLevel;
  highestPriorityRank: number;
  familyCount: number;
  urgentCount: number;
  dueCount: number;
  families: NearbyFamilyItem[];
}

const PRIORITY_RANK: Record<string, number> = {
  Urgent: 0,
  Due: 1,
  Upcoming: 2,
  Routine: 3,
};

export const NearbyDiscoveryScreen: React.FC<NearbyDiscoveryScreenProps> = ({
  onBack,
  onSelectFamily,
}) => {
  const tr = useTr();
  const { language, localeCode } = useLanguage();
  const { buildings, families, priorities } = useOfflineData();

  const initialCached = getCachedLocationPoint();
  const [gpsState, setGpsState] = useState<LocationAcquisitionResult | null>(() =>
    initialCached ? { ok: true, permissionStatus: 'granted', gpsEnabled: true, point: initialCached } : null
  );
  const [loadingGps, setLoadingGps] = useState(!initialCached);
  const [searchQuery, setSearchQuery] = useState('');
  const [isListening, setIsListening] = useState(false);

  const [drillArea, setDrillArea] = useState<string | null>(null);
  const [drillCluster, setDrillCluster] = useState<string | null>(null);
  const [drillBuilding, setDrillBuilding] = useState<string | null>(null);
  const [selectedBuildingKey, setSelectedBuildingKey] = useState<string | null>(null);

  const refreshLocation = useCallback(async () => {
    if (!getCachedLocationPoint()) {
      setLoadingGps(true);
    }
    try {
      const res = await acquireCurrentLocation({ requireHighAccuracy: false, promptPermission: true });
      setGpsState(res);
    } catch {
      if (!getCachedLocationPoint()) {
        setGpsState({
          ok: false,
          permissionStatus: 'denied',
          gpsEnabled: false,
          errorCode: 'unavailable',
          message: tr('Allow location permission to see nearby families.', 'जवळपासची कुटुंबे पाहण्यासाठी लोकेशन परवानगी द्या.'),
        });
      }
    } finally {
      setLoadingGps(false);
    }
  }, [tr]);

  useEffect(() => {
    refreshLocation().catch(() => {});
  }, [refreshLocation]);

  const startVoiceSearch = () => {
    if (isListening) {
      VoiceRecognition.stop();
      setIsListening(false);
      return;
    }
    setIsListening(true);
    VoiceRecognition.start(
      localeCode,
      (transcript) => {
        setSearchQuery(extractSearchQuery(transcript, language));
        setIsListening(false);
      },
      () => setIsListening(false)
    );
  };

  const prioritiesByFamily = useMemo(() => {
    const map = new Map<string, PriorityWorkItem>();
    for (const item of priorities) {
      const existing = map.get(item.familyUnitId);
      if (!existing || PRIORITY_RANK[item.priorityLevel] < PRIORITY_RANK[existing.priorityLevel]) {
        map.set(item.familyUnitId, item);
      }
    }
    return map;
  }, [priorities]);

  const nearbyFamilies = useMemo<NearbyFamilyItem[]>(() => {
    const pt = gpsState?.ok ? gpsState.point : null;
    if (!pt) return [];

    const bldgMap = new Map(buildings.map((b) => [b.id, b]));
    const items: NearbyFamilyItem[] = [];

    for (const f of families) {
      const linkedBldg = f.buildingId ? bldgMap.get(f.buildingId) : undefined;
      const refPt = f.location || f.buildingLocation || linkedBldg?.location;
      if (!refPt) continue;
      const dist = haversineMeters(pt.latitude, pt.longitude, refPt.latitude, refPt.longitude);
      if (dist > NEARBY_DISCOVERY_RADIUS_METERS) continue;

      const prio = prioritiesByFamily.get(f.id);
      const priorityLevel: HealthcarePriorityLevel = prio?.priorityLevel || 'Routine';
      const areaName = f.areaName || linkedBldg?.areaName || f.villageName || tr('Area', 'परिसर');
      const clusterName =
        f.clusterName || linkedBldg?.clusterName || f.buildingName || linkedBldg?.buildingName || tr('Cluster', 'वस्ती/रस्ता');
      const buildingLabel =
        formatBuildingLabel(linkedBldg ? { buildingName: linkedBldg.buildingName, wing: linkedBldg.wing } : f) ||
        `${tr('House', 'घर')} ${f.houseNumber}`;
      const buildingKey = linkedBldg?.id
        ? `b:${linkedBldg.id}`
        : `k:${areaName.toLowerCase()}::${buildingLabel.toLowerCase()}`;
      items.push({
        familyId: f.id,
        buildingKey,
        houseNo: Number(f.houseNumber) || f.sequentialNumber,
        headName: f.headName,
        areaName,
        clusterName,
        buildingLabel,
        distanceMeters: dist,
        priorityLevel,
        priorityRank: PRIORITY_RANK[priorityLevel],
        dueDateIso: prio?.dueDateIso || null,
        reasonEn: prio?.reasonEn || 'Registered nearby household',
        reasonMr: prio?.reasonMr || 'जवळपासचे नोंदणीकृत कुटुंब',
      });
    }

    items.sort((a, b) => {
      if (a.priorityRank !== b.priorityRank) return a.priorityRank - b.priorityRank;
      if (Math.abs(a.distanceMeters - b.distanceMeters) > 5) return a.distanceMeters - b.distanceMeters;
      return String(a.dueDateIso || '9999').localeCompare(String(b.dueDateIso || '9999'));
    });

    const q = searchQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (drillArea && it.areaName !== drillArea) return false;
      if (drillCluster && it.clusterName !== drillCluster) return false;
      if (drillBuilding && it.buildingLabel !== drillBuilding) return false;
      if (!q) return true;
      return (
        it.headName.toLowerCase().includes(q) ||
        it.buildingLabel.toLowerCase().includes(q) ||
        it.areaName.toLowerCase().includes(q) ||
        it.clusterName.toLowerCase().includes(q) ||
        String(it.houseNo).includes(q)
      );
    });
  }, [gpsState, buildings, families, prioritiesByFamily, searchQuery, drillArea, drillCluster, drillBuilding, tr]);

  const nearbyBuildings = useMemo<NearbyBuildingGroup[]>(() => {
    const pt = gpsState?.ok ? gpsState.point : null;
    if (!pt) return [];

    const groupMap = new Map<string, NearbyBuildingGroup>();

    // Seed registered buildings within radius (so newly created buildings show first even with 0 families)
    for (const b of buildings) {
      if (!b.location) continue;
      const dist = haversineMeters(pt.latitude, pt.longitude, b.location.latitude, b.location.longitude);
      if (dist > NEARBY_DISCOVERY_RADIUS_METERS) continue;
      const buildingLabel = formatBuildingLabel({ buildingName: b.buildingName, wing: b.wing }) || b.buildingName;
      const areaName = b.areaName || tr('Area', 'परिसर');
      const clusterName = b.clusterName || b.buildingName || tr('Cluster', 'वस्ती/रस्ता');
      const key = `b:${b.id}`;
      groupMap.set(key, {
        key,
        buildingLabel,
        areaName,
        clusterName,
        minDistanceMeters: dist,
        highestPriorityLevel: 'Routine',
        highestPriorityRank: PRIORITY_RANK.Routine,
        familyCount: 0,
        urgentCount: 0,
        dueCount: 0,
        families: [],
      });
    }

    for (const fam of nearbyFamilies) {
      let grp = groupMap.get(fam.buildingKey);
      if (!grp) {
        grp = {
          key: fam.buildingKey,
          buildingLabel: fam.buildingLabel,
          areaName: fam.areaName,
          clusterName: fam.clusterName,
          minDistanceMeters: fam.distanceMeters,
          highestPriorityLevel: fam.priorityLevel,
          highestPriorityRank: fam.priorityRank,
          familyCount: 0,
          urgentCount: 0,
          dueCount: 0,
          families: [],
        };
        groupMap.set(fam.buildingKey, grp);
      }
      grp.families.push(fam);
      grp.familyCount = grp.families.length;
      if (fam.distanceMeters < grp.minDistanceMeters) grp.minDistanceMeters = fam.distanceMeters;
      if (fam.priorityRank < grp.highestPriorityRank) {
        grp.highestPriorityRank = fam.priorityRank;
        grp.highestPriorityLevel = fam.priorityLevel;
      }
      if (fam.priorityLevel === 'Urgent') grp.urgentCount += 1;
      else if (fam.priorityLevel === 'Due') grp.dueCount += 1;
    }

    const q = searchQuery.trim().toLowerCase();
    return Array.from(groupMap.values())
      .filter((g) => {
        if (drillArea && g.areaName !== drillArea) return false;
        if (drillCluster && g.clusterName !== drillCluster) return false;
        if (drillBuilding && g.buildingLabel !== drillBuilding) return false;
        if (!q) return true;
        return (
          g.buildingLabel.toLowerCase().includes(q) ||
          g.areaName.toLowerCase().includes(q) ||
          g.clusterName.toLowerCase().includes(q) ||
          g.families.length > 0
        );
      })
      .sort((a, b) => {
        if (a.highestPriorityRank !== b.highestPriorityRank) {
          return a.highestPriorityRank - b.highestPriorityRank;
        }
        if (Math.abs(a.minDistanceMeters - b.minDistanceMeters) > 5) {
          return a.minDistanceMeters - b.minDistanceMeters;
        }
        return a.buildingLabel.localeCompare(b.buildingLabel);
      });
  }, [gpsState, buildings, nearbyFamilies, searchQuery, drillArea, drillCluster, drillBuilding, tr]);

  const selectedBuilding = useMemo(
    () => (selectedBuildingKey ? nearbyBuildings.find((b) => b.key === selectedBuildingKey) || null : null),
    [nearbyBuildings, selectedBuildingKey]
  );

  const visibleFamilies = useMemo(() => {
    if (!selectedBuildingKey) return nearbyFamilies;
    return selectedBuilding ? selectedBuilding.families : [];
  }, [selectedBuildingKey, selectedBuilding, nearbyFamilies]);

  const uniqueAreas = useMemo(
    () => Array.from(new Set(nearbyFamilies.map((f) => f.areaName))),
    [nearbyFamilies]
  );

  const uniqueClusters = useMemo(
    () => (drillArea ? Array.from(new Set(nearbyFamilies.map((f) => f.clusterName))) : []),
    [nearbyFamilies, drillArea]
  );

  const uniqueBuildings = useMemo(
    () => (drillArea && drillCluster ? Array.from(new Set(nearbyFamilies.map((f) => f.buildingLabel))) : []),
    [nearbyFamilies, drillArea, drillCluster]
  );

  const badgeStyle = (level: string) => {
    if (level === 'Urgent') return { bg: color.redSoft, text: color.redText, label: tr('Urgent', 'तातडीचे') };
    if (level === 'Due') return { bg: color.amberSoft, text: color.amberText, label: tr('Due', 'देय') };
    if (level === 'Upcoming') return { bg: color.infoSoft, text: color.infoText, label: tr('Upcoming', 'लवकरच') };
    return { bg: color.canvasAlt, text: color.muted, label: tr('Routine', 'नियमित') };
  };

  return (
    <View style={styles.container}>
      <AppBar
        title={
          selectedBuilding
            ? selectedBuilding.buildingLabel
            : tr('Nearby Buildings', 'जवळपासच्या इमारती')
        }
        subtitle={
          gpsState?.ok && gpsState.point
            ? selectedBuilding
              ? `${selectedBuilding.families.length} ${tr('families inside', 'इमारतीतील कुटुंबे')}`
              : `${nearbyBuildings.length} ${tr('nearby buildings', 'जवळपासच्या इमारती')}`
            : undefined
        }
        onBack={selectedBuildingKey ? () => setSelectedBuildingKey(null) : onBack}
        backLabel={selectedBuildingKey ? tr('Buildings', 'इमारती') : tr('Back', 'मागे')}
        right={<IconButton icon={RefreshCw} label={tr('Refresh', 'रीफ्रेश')} onPress={refreshLocation} />}
      />

      <View style={styles.topPanel}>
        <View style={styles.searchRow}>
          <Search size={18} color={color.muted} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={
              isListening
                ? tr('Listening...', 'ऐकत आहे...')
                : tr('Search nearby area, building or name', 'जवळपासचे नाव, इमारत किंवा परिसर शोधा')
            }
            placeholderTextColor={color.muted}
            style={styles.searchInput}
          />
          {searchQuery ? (
            <IconButton icon={X} label={tr('Clear', 'साफ करा')} onPress={() => setSearchQuery('')} />
          ) : null}
          <IconButton
            icon={Mic}
            tone="accent"
            filled={isListening}
            label={tr('Voice Search', 'बोलून शोधा')}
            onPress={startVoiceSearch}
          />
        </View>

        {uniqueAreas.length > 0 && !drillArea ? (
          <View style={styles.areaChips}>
            {uniqueAreas.map((a) => (
              <TouchableOpacity key={a} onPress={() => setDrillArea(a)} style={styles.areaChip}>
                <MapPin size={13} color={color.accent} />
                <Text style={styles.areaChipText}>{a}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : drillArea ? (
          <>
            <TouchableOpacity
              onPress={() => {
                if (drillBuilding) setDrillBuilding(null);
                else if (drillCluster) setDrillCluster(null);
                else setDrillArea(null);
              }}
              style={styles.crumbBar}
            >
              <ArrowLeft size={14} color={color.accent} />
              <Text style={styles.crumbText}>
                {[drillArea, drillCluster, drillBuilding].filter(Boolean).join(' › ')}
              </Text>
            </TouchableOpacity>
            {!drillCluster && uniqueClusters.length > 0 ? (
              <View style={styles.areaChips}>
                {uniqueClusters.map((c) => (
                  <TouchableOpacity key={c} onPress={() => setDrillCluster(c)} style={styles.areaChip}>
                    <Layers size={13} color={color.accent} />
                    <Text style={styles.areaChipText}>{c}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : drillCluster && !drillBuilding && uniqueBuildings.length > 0 ? (
              <View style={styles.areaChips}>
                {uniqueBuildings.map((b) => (
                  <TouchableOpacity key={b} onPress={() => setDrillBuilding(b)} style={styles.areaChip}>
                    <Building2 size={13} color={color.accent} />
                    <Text style={styles.areaChipText}>{b}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </View>

      {loadingGps ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={color.accent} />
          <Text style={styles.loadingText}>{tr('Loading nearby families...', 'जवळपासची कुटुंबे शोधत आहे...')}</Text>
        </View>
      ) : !gpsState?.ok ? (
        <View style={styles.center}>
          <ShieldAlert size={36} color={color.accent} />
          <Text style={styles.errMsg}>
            {gpsState?.message || tr('Location permission is needed to filter nearby families.', 'जवळपासची कुटुंबे पाहण्यासाठी लोकेशन परवानगी आवश्यक आहे.')}
          </Text>
          <View style={styles.errBtns}>
            <TouchableOpacity onPress={refreshLocation} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>{tr('Allow Location', 'लोकेशन परवानगी द्या')}</Text>
            </TouchableOpacity>
            {gpsState?.errorCode === 'permission_blocked' ? (
              <TouchableOpacity onPress={() => openDeviceLocationSettings()} style={styles.secondaryBtn}>
                <Settings size={15} color={color.ink} />
                <Text style={styles.secondaryBtnText}>{tr('Open Settings', 'सेटिंग्ज उघडा')}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : !selectedBuildingKey && !searchQuery.trim() ? (
        <FlatList
          data={nearbyBuildings}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.listPad}
          renderItem={({ item }) => {
            const b = badgeStyle(item.highestPriorityLevel);
            const spoken =
              language === 'mr'
                ? `${item.buildingLabel}, ${item.areaName}, अंतर ${Math.round(item.minDistanceMeters)} मीटर, ${item.familyCount} कुटुंबे`
                : `${item.buildingLabel}, ${item.areaName}, distance ${Math.round(item.minDistanceMeters)} metres, ${item.familyCount} families`;

            return (
              <Pressable
                onPress={() => setSelectedBuildingKey(item.key)}
                style={styles.card}
              >
                <View style={styles.cardTop}>
                  <View style={[styles.prioPill, { backgroundColor: b.bg }]}>
                    <Text style={[styles.prioText, { color: b.text }]}>{b.label}</Text>
                  </View>
                  <Text style={styles.distText}>{Math.round(item.minDistanceMeters)} m</Text>
                  <SpeakButton id={`nearby-bldg-${item.key}`} text={spoken} size="sm" />
                  <ChevronRight size={18} color={color.muted} />
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
                  <Building2 size={16} color={color.accent} />
                  <Text style={[styles.cardHead, { marginTop: 0, flex: 1 }]} numberOfLines={1}>
                    {item.buildingLabel}
                  </Text>
                </View>
                <Text style={styles.cardLoc}>
                  {item.clusterName} · {item.areaName}
                </Text>
                <Text style={styles.cardReason}>
                  {item.familyCount} {tr('families', 'कुटुंबे')}
                  {item.urgentCount > 0 ? ` · ${item.urgentCount} ${tr('urgent', 'तातडीची')}` : ''}
                  {item.dueCount > 0 ? ` · ${item.dueCount} ${tr('due', 'देय')}` : ''}
                </Text>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View style={styles.center}>
              <Compass size={34} color={color.muted} />
              <Text style={styles.loadingText}>
                {tr(
                  'No mapped buildings found nearby.',
                  'जवळपास कोणत्याही नोंदवलेल्या इमारती सापडल्या नाहीत.'
                )}
              </Text>
            </View>
          }
        />
      ) : (
        <FlatList
          data={visibleFamilies}
          keyExtractor={(item) => item.familyId}
          contentContainerStyle={styles.listPad}
          ListHeaderComponent={
            selectedBuilding ? (
              <TouchableOpacity
                onPress={() => setSelectedBuildingKey(null)}
                style={[styles.crumbBar, { marginBottom: 4 }]}
              >
                <ArrowLeft size={15} color={color.accent} />
                <Text style={styles.crumbText}>
                  {tr('All Nearby Buildings', 'सर्व जवळपासच्या इमारती')} › {selectedBuilding.buildingLabel}
                </Text>
              </TouchableOpacity>
            ) : null
          }
          renderItem={({ item }) => {
            const b = badgeStyle(item.priorityLevel);
            const spoken =
              language === 'mr'
                ? `${item.headName}, ${item.buildingLabel}, अंतर ${Math.round(item.distanceMeters)} मीटर, प्राधान्य ${b.label}. ${item.reasonMr}`
                : `${item.headName}, ${item.buildingLabel}, distance ${Math.round(item.distanceMeters)} metres, priority ${b.label}. ${item.reasonEn}`;

            return (
              <Pressable
                onPress={() => onSelectFamily(item.houseNo, item.headName)}
                style={styles.card}
              >
                <View style={styles.cardTop}>
                  <View style={[styles.prioPill, { backgroundColor: b.bg }]}>
                    <Text style={[styles.prioText, { color: b.text }]}>{b.label}</Text>
                  </View>
                  <Text style={styles.distText}>{Math.round(item.distanceMeters)} m</Text>
                  <SpeakButton id={`nearby-${item.familyId}`} text={spoken} size="sm" />
                </View>

                <Text style={styles.cardHead}>{item.headName}</Text>
                <Text style={styles.cardLoc}>
                  {tr('House', 'घर')} {item.houseNo} · {item.buildingLabel} · {item.areaName}
                </Text>
                <Text style={styles.cardReason}>{tr(item.reasonEn, item.reasonMr)}</Text>
                {item.dueDateIso ? (
                  <Text style={styles.dueText}>
                    {tr('Due date:', 'देय तारीख:')} {item.dueDateIso}
                  </Text>
                ) : null}
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View style={styles.center}>
              <Compass size={34} color={color.muted} />
              <Text style={styles.loadingText}>
                {tr(
                  'No families registered inside this building yet.',
                  'या इमारतीमध्ये अद्याप कोणतीही कुटुंबे नोंदवलेली नाहीत.'
                )}
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.canvas },
  topPanel: { padding: 14, backgroundColor: color.surface, borderBottomWidth: 1, borderBottomColor: color.line, gap: 8 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 10,
    backgroundColor: color.canvas,
    paddingLeft: 12,
    paddingRight: 4,
    minHeight: 46,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 14, color: color.ink },
  areaChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  areaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: color.accentSoft,
    borderWidth: 1,
    borderColor: color.accentLine,
  },
  areaChipText: { fontSize: 12, fontWeight: '700', color: color.accent },
  crumbBar: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4, flexWrap: 'wrap' },
  crumbText: { fontSize: 12, fontWeight: '700', color: color.accent },
  ruleHint: { fontSize: 12, color: color.muted, lineHeight: 18 },
  listPad: { padding: 14, gap: 10, paddingBottom: 100 },
  card: {
    backgroundColor: color.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.line,
    padding: 14,
    gap: 4,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  prioPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  prioText: { fontSize: 12, fontWeight: '800' },
  distText: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '700', color: color.accent },
  cardHead: { fontSize: 16, fontWeight: '800', color: color.ink, marginTop: 2 },
  cardLoc: { fontSize: 12, color: color.muted, fontWeight: '600' },
  cardReason: { fontSize: 13, color: color.ink, lineHeight: 18, marginTop: 2 },
  dueText: { fontSize: 12, color: color.muted, marginTop: 2 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
  loadingText: { fontSize: 14, color: color.muted, textAlign: 'center', lineHeight: 20 },
  errMsg: { fontSize: 14, color: color.redText, textAlign: 'center', fontWeight: '600', lineHeight: 20 },
  errBtns: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10 },
  primaryBtn: {
    minHeight: 44,
    justifyContent: 'center',
    backgroundColor: color.accent,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  primaryBtnText: { color: '#FFF', fontWeight: '700', fontSize: 13 },
  secondaryBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: color.line,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: color.surface,
  },
  secondaryBtnText: { color: color.ink, fontWeight: '700', fontSize: 13 },
});
