/**
 * Families & Hierarchical Geography Screen:
 *  - Hierarchy drill-down: Area -> Street / Slum Cluster -> Building -> Family -> Members
 *  - Simplified building labels (`A Wing 161` without fake wings or address repetition)
 *  - Structured Family Creation Workflow with separate mandatory Building GPS + Family GPS capture
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { setBackGuard } from '../navigation/backGuard';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  ChevronRight,
  HousePlus,
  Layers,
  List,
  MapPin,
  Mic,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  UserRound,
  Users,
  X,
} from 'lucide-react-native';
import { StatusBadge } from '../components/StatusBadge';
import { SpeakButton } from '../components/SpeakButton';
import { MetricStrip, StepProgressTrack } from '../components/VisualCharts';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { fuzzySearchFamilies, SearchMatchResult } from '../services/fuzzySearch';
import {
  formatBuildingLabel,
  formatTileLabel,
} from '../services/locationHeatmap';
import {
  acquireCurrentLocation,
  getCachedLocationPoint,
  haversineMeters,
  LocationAcquisitionResult,
  NEARBY_DISCOVERY_RADIUS_METERS,
  openDeviceLocationSettings,
  validateProximityToFamily,
  warmUpLocationCache,
} from '../services/locationService';
import {
  validateBuildingName,
  validateFlatUnitNumber,
  validateFloor,
  validateHouseNumber,
  validateName,
  validatePhone,
  validateWing,
} from '../services/formValidation';
import { getStorageWorkerPhone } from '../storage/OfflineStorageService';
import {
  BuildingRecord,
  ClusterType,
  FamilyMember,
  FamilyUnit,
  GeoPointRecord,
} from '../types/storage';
import { VoiceRecognition } from '../voice/speechEngine';
import { extractSearchQuery } from '../voice/smartExtract';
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
  radius,
  space,
  tabularNum,
  text,
  tonePalette,
  useTr,
} from '../ui';

interface FamiliesScreenProps {
  onSelectFamily: (houseNo: number, familyName: string) => void;
  onSelectMember?: (member: FamilyMember, houseNo: number, familyName: string) => void;
  intent?: 'survey' | 'referral' | null;
  autoOpenCreate?: boolean;
}

type ViewMode = 'hierarchy' | 'flat';
type Filter = 'all' | 'nearby' | 'due' | 'visited' | 'new';

const houseNoOf = (f: FamilyUnit) => Number(f.houseNumber) || f.sequentialNumber;

export const FamiliesScreen: React.FC<FamiliesScreenProps> = ({
  onSelectFamily,
  onSelectMember,
  intent = null,
  autoOpenCreate = false,
}) => {
  const tr = useTr();
  const { buildings, families, members, addBuilding, addFamily, isLoading } = useOfflineData();
  const { language, localeCode } = useLanguage();
  const { user } = useAuth();

  const [viewMode, setViewMode] = useState<ViewMode>(intent ? 'flat' : 'hierarchy');
  const [selectedArea, setSelectedArea] = useState<string | null>(null);
  const [selectedCluster, setSelectedCluster] = useState<string | null>(null);
  const [selectedBuildingKey, setSelectedBuildingKey] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [isListening, setIsListening] = useState(false);
  const [nearbyPoint, setNearbyPoint] = useState<GeoPointRecord | null>(() => getCachedLocationPoint());

  useEffect(() => {
    let cancelled = false;
    warmUpLocationCache(true)
      .then((res) => {
        if (!cancelled && res.ok && res.point) {
          setNearbyPoint(res.point);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Structured Family Creation Wizard
  const [showAddModal, setShowAddModal] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2>(1);
  const [selectedExistingBuildingId, setSelectedExistingBuildingId] = useState<string>('');
  const [newAreaName, setNewAreaName] = useState('');
  const [newClusterType, setNewClusterType] = useState<ClusterType>('BUILDING');
  const [newClusterName, setNewClusterName] = useState('');
  const [newBuildingName, setNewBuildingName] = useState('');
  const [newWing, setNewWing] = useState('');
  const [buildingGpsState, setBuildingGpsState] = useState<LocationAcquisitionResult | null>(null);
  const [capturingBuildingGps, setCapturingBuildingGps] = useState(false);
  const [capturedBuildingGps, setCapturedBuildingGps] = useState<GeoPointRecord | null>(null);

  const [familyGpsState, setFamilyGpsState] = useState<LocationAcquisitionResult | null>(null);
  const [capturingFamilyGps, setCapturingFamilyGps] = useState(false);
  const [capturedFamilyGps, setCapturedFamilyGps] = useState<GeoPointRecord | null>(null);

  const [newHeadName, setNewHeadName] = useState('');
  const [newHouseNo, setNewHouseNo] = useState('');
  const [newFloor, setNewFloor] = useState('');
  const [newFlatUnitNumber, setNewFlatUnitNumber] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newToiletType, setNewToiletType] = useState<FamilyUnit['toiletType'] | undefined>(undefined);
  const [newWaterSource, setNewWaterSource] = useState<FamilyUnit['waterSource'] | undefined>(undefined);
  const [newRationCardType, setNewRationCardType] = useState<FamilyUnit['rationCardType'] | undefined>(undefined);
  const [newRationCardNumber, setNewRationCardNumber] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [buildingSavedNotice, setBuildingSavedNotice] = useState<string | null>(null);
  const [savingBuildingOnly, setSavingBuildingOnly] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (autoOpenCreate) {
      setShowAddModal(true);
    }
  }, [autoOpenCreate]);

  useEffect(() => {
    if (!showAddModal) {
      setBackGuard(null);
      return;
    }
    setBackGuard(() => {
      setShowAddModal(false);
      return true;
    });
    return () => setBackGuard(null);
  }, [showAddModal]);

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

  const resetWizard = () => {
    setWizardStep(1);
    setSelectedExistingBuildingId('');
    setNewAreaName(selectedArea || '');
    setNewClusterType('BUILDING');
    setNewClusterName(selectedCluster || '');
    setNewBuildingName('');
    setNewWing('');
    setBuildingGpsState(null);
    setCapturedBuildingGps(null);
    setFamilyGpsState(null);
    setCapturedFamilyGps(null);
    setNewHeadName('');
    setNewHouseNo('');
    setNewFloor('');
    setNewFlatUnitNumber('');
    setNewPhone('');
    setNewToiletType(undefined);
    setNewWaterSource(undefined);
    setNewRationCardType(undefined);
    setNewRationCardNumber('');
    setFormError(null);
    setBuildingSavedNotice(null);
  };

  const openWizard = () => {
    resetWizard();
    setShowAddModal(true);
    // Silently pre-capture location in background as soon as wizard opens
    captureBuildingLocation().catch(() => {});
    captureFamilyLocation().catch(() => {});
  };

  const captureBuildingLocation = async () => {
    setFormError(null);
    setBuildingSavedNotice(null);
    setCapturingBuildingGps(true);
    try {
      let res = await acquireCurrentLocation({ requireHighAccuracy: true, promptPermission: true });
      if (
        (!res.ok || !res.point || !Number.isFinite(res.point.accuracy) || (res.point.accuracy ?? 0) > 150) &&
        res.errorCode !== 'permission_denied' &&
        res.errorCode !== 'permission_blocked' &&
        res.errorCode !== 'gps_disabled' &&
        !res.point?.mocked
      ) {
        const balanced = await acquireCurrentLocation({ requireHighAccuracy: false, promptPermission: true });
        if (balanced.ok && balanced.point && !balanced.point.mocked) {
          res = balanced;
        }
      }
      const pt = res.point;
      const poorAcc =
        !pt ||
        pt.accuracy == null ||
        !Number.isFinite(pt.accuracy) ||
        pt.accuracy <= 0 ||
        pt.accuracy > 150;
      if (!res.ok || !pt || pt.mocked || poorAcc) {
        const msg = pt?.mocked
          ? tr('Mock GPS detected. Disable fake location apps and retry.', 'बनावट GPS आढळले. ते बंद करून पुन्हा प्रयत्न करा.')
          : poorAcc && res.ok
          ? tr(
              'GPS accuracy must be ≤ 150m to pinpoint the building. Step outside and retry.',
              'इमारतीचे ठिकाण निश्चित करण्यासाठी GPS अचूकता ≤ १५० मी असणे आवश्यक आहे. बाहेर जाऊन पुन्हा प्रयत्न करा.'
            )
          : res.message || tr('Location unavailable. Please enable GPS and retry.', 'ठिकाण उपलब्ध नाही. कृपया GPS सुरू करून पुन्हा प्रयत्न करा.');
        setBuildingGpsState({ ...res, ok: false, message: msg });
        setCapturedBuildingGps(null);
        setFormError(msg);
      } else {
        setBuildingGpsState(res);
        setCapturedBuildingGps(pt);
      }
    } catch (e: any) {
      const msg = e?.message || tr('Could not acquire building location.', 'इमारतीचे ठिकाण मिळवता आले नाही.');
      setBuildingGpsState({ ok: false, permissionStatus: 'denied', gpsEnabled: false, errorCode: 'unavailable', message: msg });
      setCapturedBuildingGps(null);
      setFormError(msg);
    } finally {
      setCapturingBuildingGps(false);
    }
  };

  const captureFamilyLocation = async () => {
    setFormError(null);
    setCapturingFamilyGps(true);
    try {
      const res = await acquireCurrentLocation({ requireHighAccuracy: true, promptPermission: true });
      const pt = res.point;
      const poorAcc = !pt || pt.accuracy == null || !Number.isFinite(pt.accuracy) || pt.accuracy <= 0 || pt.accuracy > 35;
      if (!res.ok || !pt || pt.mocked || poorAcc) {
        const msg = pt?.mocked
          ? tr('Mock GPS detected. Disable fake location apps and retry.', 'बनावट GPS आढळले. ते बंद करून पुन्हा प्रयत्न करा.')
          : poorAcc && res.ok
          ? tr('GPS accuracy must be ≤ 35m. Step outside and retry.', 'GPS अचूकता ≤ ३५ मी असणे आवश्यक आहे. मोकळ्या जागेत जाऊन पुन्हा प्रयत्न करा.')
          : res.message || tr('Location failed', 'ठिकाण मिळाले नाही');
        setFamilyGpsState({ ...res, ok: false, message: msg });
        setCapturedFamilyGps(null);
        setFormError(msg);
      } else {
        setFamilyGpsState(res);
        setCapturedFamilyGps(pt);
      }
    } catch (e: any) {
      const msg = e?.message || tr('Could not acquire household location.', 'घराचे ठिकाण मिळवता आले नाही.');
      setFamilyGpsState({ ok: false, permissionStatus: 'denied', gpsEnabled: false, errorCode: 'unavailable', message: msg });
      setCapturedFamilyGps(null);
      setFormError(msg);
    } finally {
      setCapturingFamilyGps(false);
    }
  };

  const selectedExistingBuilding = useMemo(
    () => buildings.find((b) => b.id === selectedExistingBuildingId) || null,
    [buildings, selectedExistingBuildingId]
  );

  const validateNewBuildingInputs = (): string | null => {
    const area = newAreaName.trim();
    const bldg = newBuildingName.trim();
    if (!area) {
      return tr('Please enter an Area / Locality name', 'कृपया परिसर / क्षेत्राचे नाव लिहा');
    }
    const bErr = validateBuildingName(bldg, tr);
    if (bErr) return bErr;
    if (!bldg) {
      return newClusterType === 'SLUM_CLUSTER'
        ? tr('Please enter slum cluster / chawl name', 'कृपया वस्ती गट / चाळीचे नाव लिहा')
        : newClusterType === 'STREET'
        ? tr('Please enter street / lane name', 'कृपया गल्ली / रस्त्याचे नाव लिहा')
        : tr('Please enter building / wing identifier', 'कृपया इमारत / घर क्रमांक लिहा');
    }
    const wErr = validateWing(newWing, tr);
    if (wErr) return wErr;
    if (!capturedBuildingGps) {
      return tr(
        'Please capture the building GPS location first.',
        'कृपया आधी इमारतीचे GPS ठिकाण घ्या.'
      );
    }
    return null;
  };

  const handleSaveBuildingOnly = async () => {
    setFormError(null);
    setBuildingSavedNotice(null);
    if (selectedExistingBuilding) {
      if (!capturedBuildingGps) {
        if (selectedExistingBuilding.location) {
          setBuildingSavedNotice(
            tr('Building location is already saved.', 'इमारतीचे ठिकाण आधीपासून जतन आहे.')
          );
          return;
        }
        setFormError(tr('Capture building GPS before saving.', 'जतन करण्यापूर्वी इमारतीचे GPS घ्या.'));
        return;
      }
      setSavingBuildingOnly(true);
      try {
        const updated = await addBuilding({
          id: selectedExistingBuilding.id,
          areaName: selectedExistingBuilding.areaName,
          clusterType: selectedExistingBuilding.clusterType,
          clusterName: selectedExistingBuilding.clusterName,
          buildingName: selectedExistingBuilding.buildingName,
          wing: selectedExistingBuilding.wing,
          location: capturedBuildingGps,
          ashaWorkerPhone: selectedExistingBuilding.ashaWorkerPhone || user?.phone || getStorageWorkerPhone(),
        });
        setSelectedExistingBuildingId(updated.id);
        setBuildingSavedNotice(
          tr(
            'Building location saved! You can close or add families inside.',
            'इमारतीचे ठिकाण जतन झाले! आता तुम्ही बंद करू शकता किंवा कुटुंबे जोडू शकता.'
          )
        );
      } catch (e: any) {
        setFormError(e?.message || tr('Could not save building location.', 'इमारतीचे ठिकाण जतन करता आले नाही.'));
      } finally {
        setSavingBuildingOnly(false);
      }
      return;
    }

    const err = validateNewBuildingInputs();
    if (err) {
      setFormError(err);
      return;
    }
    setSavingBuildingOnly(true);
    try {
      const saved = await addBuilding({
        areaName: newAreaName.trim(),
        clusterType: newClusterType,
        clusterName: newClusterName.trim() || newBuildingName.trim(),
        buildingName: newBuildingName.trim(),
        wing: newWing.trim() || undefined,
        location: capturedBuildingGps!,
        ashaWorkerPhone: user?.phone || getStorageWorkerPhone(),
      });
      setSelectedExistingBuildingId(saved.id);
      setBuildingSavedNotice(
        tr(
          'Building saved! You can close or tap Next to add families.',
          'इमारत जतन झाली! आता बंद करा किंवा कुटुंब जोडण्यासाठी पुढे जा.'
        )
      );
    } catch (e: any) {
      setFormError(e?.message || tr('Could not save building.', 'इमारत जतन करता आली नाही.'));
    } finally {
      setSavingBuildingOnly(false);
    }
  };

  const handleStep1Continue = () => {
    setFormError(null);
    if (selectedExistingBuilding) {
      if (!selectedExistingBuilding.location && !capturedBuildingGps) {
        setFormError(
          tr(
            'Selected building has no saved location yet. Capture its GPS before continuing.',
            'निवडलेल्या इमारतीचे ठिकाण अजून नोंदवलेले नाही. पुढे जाण्यापूर्वी GPS ठिकाण घ्या.'
          )
        );
        return;
      }
      setWizardStep(2);
      return;
    }

    const err = validateNewBuildingInputs();
    if (err) {
      setFormError(err);
      return;
    }
    setWizardStep(2);
  };

  const handleSaveFamilyWizard = async () => {
    setFormError(null);
    const head = newHeadName.trim().replace(/\s+/g, ' ');
    const phoneErr = validatePhone(newPhone, tr, false);
    const nameErr = validateName(head, tr, true);
    const houseErr = validateHouseNumber(newHouseNo, tr);
    const floorErr = validateFloor(newFloor, tr);
    const flatErr = validateFlatUnitNumber(newFlatUnitNumber, tr);
    const firstErr = nameErr || houseErr || phoneErr || floorErr || flatErr;
    if (firstErr) {
      setFormError(firstErr);
      return;
    }

    if (!capturedFamilyGps) {
      setFormError(
        tr(
          'Please save this household location before saving the family.',
          'जतन करण्यापूर्वी या घराचे ठिकाण जतन करा.'
        )
      );
      return;
    }

    setSaving(true);
    try {
      // Fresh per-mutation GPS validation at exact submit time (rejects stale/mocked/>35m/out-of-range)
      const locCheck = await validateProximityToFamily(capturedFamilyGps);
      const pt = locCheck.currentPoint;
      const poorAcc =
        !pt ||
        pt.accuracy == null ||
        !Number.isFinite(pt.accuracy) ||
        pt.accuracy <= 0 ||
        pt.accuracy > 35;
      if (!locCheck.valid || locCheck.mockDetected || poorAcc) {
        setFormError(
          locCheck.message ||
            tr(
              'Could not verify household location. Please retry.',
              'घराचे ठिकाण पडताळता आले नाही. कृपया पुन्हा प्रयत्न करा.'
            )
        );
        return;
      }

      let buildingRecord = selectedExistingBuilding;
      if (buildingRecord && !buildingRecord.location && capturedBuildingGps) {
        buildingRecord = await addBuilding({
          id: buildingRecord.id,
          areaName: buildingRecord.areaName,
          clusterType: buildingRecord.clusterType,
          clusterName: buildingRecord.clusterName,
          buildingName: buildingRecord.buildingName,
          wing: buildingRecord.wing,
          location: capturedBuildingGps,
          ashaWorkerPhone: buildingRecord.ashaWorkerPhone || user?.phone || getStorageWorkerPhone(),
        });
      }
      if (!buildingRecord) {
        if (!capturedBuildingGps) {
          setFormError(
            tr(
              'Building location is required.',
              'इमारतीचे ठिकाण आवश्यक आहे.'
            )
          );
          return;
        }
        buildingRecord = await addBuilding({
          areaName: newAreaName.trim(),
          clusterType: newClusterType,
          clusterName: newClusterName.trim() || newBuildingName.trim(),
          buildingName: newBuildingName.trim(),
          wing: newWing.trim() || undefined,
          location: capturedBuildingGps,
          ashaWorkerPhone: user?.phone || getStorageWorkerPhone(),
        });
      }

      const houseNumberNumericOrRaw = /^\d+$/.test(newHouseNo.trim())
        ? Number(newHouseNo.trim())
        : newHouseNo.trim();
      const maxSeq = families.reduce((mx, f) => Math.max(mx, f.sequentialNumber || 0), 0);

      await addFamily(
        {
          sequentialNumber: maxSeq + 1,
          houseNumber: houseNumberNumericOrRaw,
          headName: head,
          primaryPhone: newPhone.trim(),
          villageName: buildingRecord.areaName,
          areaName: buildingRecord.areaName,
          clusterType: buildingRecord.clusterType,
          clusterName: buildingRecord.clusterName,
          buildingId: buildingRecord.id,
          buildingName: buildingRecord.buildingName,
          wing: buildingRecord.wing,
          floor: newFloor.trim() || undefined,
          flatUnitNumber: newFlatUnitNumber.trim() || undefined,
          location: pt,
          buildingLocation: buildingRecord.location,
          toiletType: newToiletType,
          waterSource: newWaterSource,
          rationCardType: newRationCardType,
          rationCardNumber: newRationCardNumber.trim() || undefined,
          bplCard: newRationCardType === 'BPL' || newRationCardType === 'AAY',
          visitIntervalDays: null,
          nextVisitDate: '',
          lastVisitedAt: null,
          ashaWorkerPhone: user?.phone || getStorageWorkerPhone(),
          status: 'noData',
          totalMembers: 0,
          hasPregnancy: false,
          hasDisease: false,
          hasChild: false,
        },
        locCheck.evidence
      );

      resetWizard();
      setShowAddModal(false);
    } catch (e: any) {
      // Preserve form draft when duplicate or validation error occurs!
      setFormError(
        e?.message ||
          tr(
            'Could not save family. Please check entries and retry.',
            'कुटुंब जतन करता आले नाही. कृपया माहिती तपासा आणि पुन्हा प्रयत्न करा.'
          )
      );
    } finally {
      setSaving(false);
    }
  };

  // Hierarchy data builders
  const areasList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const areaMap = new Map<string, { name: string; clusterCount: number; familyCount: number }>();
    const clustersByArea = new Map<string, Set<string>>();

    const touchArea = (area: string, cluster?: string) => {
      const a = (area || tr('Unassigned Area', 'इतर परिसर')).trim();
      if (!areaMap.has(a)) areaMap.set(a, { name: a, clusterCount: 0, familyCount: 0 });
      if (cluster) {
        if (!clustersByArea.has(a)) clustersByArea.set(a, new Set());
        clustersByArea.get(a)!.add(cluster.trim());
      }
      return a;
    };

    for (const b of buildings) {
      touchArea(b.areaName, b.clusterName || b.buildingName);
    }
    for (const f of families) {
      const a = touchArea(
        f.areaName || f.villageName || tr('Unassigned Area', 'इतर परिसर'),
        f.clusterName || f.buildingName || tr('Houses', 'घरे')
      );
      areaMap.get(a)!.familyCount += 1;
    }
    for (const [a, set] of clustersByArea.entries()) {
      const entry = areaMap.get(a);
      if (entry) entry.clusterCount = set.size;
    }

    return Array.from(areaMap.values())
      .filter((a) => !q || a.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [buildings, families, searchQuery, tr]);

  const clustersInArea = useMemo(() => {
    if (!selectedArea) return [];
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<string, { name: string; clusterType: ClusterType; familyCount: number }>();

    for (const b of buildings) {
      if ((b.areaName || tr('Unassigned Area', 'इतर परिसर')).trim() !== selectedArea) continue;
      const cname = (b.clusterName || b.buildingName || tr('Houses', 'घरे')).trim();
      if (!map.has(cname)) map.set(cname, { name: cname, clusterType: b.clusterType, familyCount: 0 });
    }
    for (const f of families) {
      const a = (f.areaName || f.villageName || tr('Unassigned Area', 'इतर परिसर')).trim();
      if (a !== selectedArea) continue;
      const cname = (f.clusterName || f.buildingName || tr('Houses', 'घरे')).trim();
      if (!map.has(cname)) {
        map.set(cname, {
          name: cname,
          clusterType: f.clusterType || 'BUILDING',
          familyCount: 0,
        });
      }
      map.get(cname)!.familyCount += 1;
    }
    return Array.from(map.values())
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [selectedArea, buildings, families, searchQuery, tr]);

  const buildingsInCluster = useMemo(() => {
    if (!selectedArea || !selectedCluster) return [];
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<
      string,
      { key: string; label: string; familyCount: number; hasGps: boolean }
    >();

    for (const b of buildings) {
      if (b.areaName.trim() !== selectedArea) continue;
      if ((b.clusterName || b.buildingName).trim() !== selectedCluster) continue;
      const lbl = formatBuildingLabel({ buildingName: b.buildingName, wing: b.wing });
      const key = `${b.buildingName}::${b.wing || ''}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: lbl,
          familyCount: 0,
          hasGps: Boolean(b.location),
        });
      }
    }

    for (const f of families) {
      const a = (f.areaName || f.villageName || tr('Unassigned Area', 'इतर परिसर')).trim();
      const c = (f.clusterName || f.buildingName || tr('Houses', 'घरे')).trim();
      if (a !== selectedArea || c !== selectedCluster) continue;
      const lbl = formatBuildingLabel(f);
      const key = `${f.buildingName || tr('House', 'घर')}::${f.wing || ''}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: lbl || `${tr('House', 'घर')} ${f.houseNumber}`,
          familyCount: 0,
          hasGps: Boolean(f.buildingLocation || f.location),
        });
      }
      map.get(key)!.familyCount += 1;
    }

    return Array.from(map.values())
      .filter((b) => !q || b.label.toLowerCase().includes(q))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [selectedArea, selectedCluster, buildings, families, searchQuery, tr]);

  const searchResults: SearchMatchResult[] = useMemo(() => {
    const base = fuzzySearchFamilies(searchQuery, families, members);
    if (viewMode === 'hierarchy' && selectedArea && selectedCluster && selectedBuildingKey) {
      return base.filter(({ family }) => {
        const a = (family.areaName || family.villageName || tr('Unassigned Area', 'इतर परिसर')).trim();
        const c = (family.clusterName || family.buildingName || tr('Houses', 'घरे')).trim();
        const k = `${family.buildingName || tr('House', 'घर')}::${family.wing || ''}`;
        return a === selectedArea && c === selectedCluster && k === selectedBuildingKey;
      });
    }
    return base;
  }, [searchQuery, families, members, viewMode, selectedArea, selectedCluster, selectedBuildingKey, tr]);

  const nearbyDistanceById = useMemo(() => {
    const map = new Map<string, number>();
    if (!nearbyPoint) return map;
    const bldgMap = new Map(buildings.map((b) => [b.id, b]));
    for (const f of families) {
      const refPt =
        f.location || f.buildingLocation || (f.buildingId ? bldgMap.get(f.buildingId)?.location : undefined);
      if (!refPt) continue;
      const dist = haversineMeters(nearbyPoint.latitude, nearbyPoint.longitude, refPt.latitude, refPt.longitude);
      if (dist <= NEARBY_DISCOVERY_RADIUS_METERS) {
        map.set(f.id, dist);
      }
    }
    return map;
  }, [nearbyPoint, buildings, families]);

  const filtered = useMemo(() => {
    const list = searchResults.filter(({ family }) => {
      if (filter === 'nearby') return nearbyDistanceById.has(family.id);
      if (filter === 'due') return family.status === '7days' || family.status === '15days' || family.status === '30days';
      if (filter === 'visited') return family.status === 'visited';
      if (filter === 'new') return family.status === 'noData';
      return true;
    });
    if (filter === 'nearby') {
      return [...list].sort(
        (a, b) => (nearbyDistanceById.get(a.family.id) ?? 999999) - (nearbyDistanceById.get(b.family.id) ?? 999999)
      );
    }
    return list;
  }, [searchResults, filter, nearbyDistanceById]);

  const counts = useMemo(
    () => ({
      nearby: nearbyDistanceById.size,
      due: families.filter((f) => f.status === '7days' || f.status === '15days' || f.status === '30days').length,
      visited: families.filter((f) => f.status === 'visited').length,
      fresh: families.filter((f) => f.status === 'noData').length,
    }),
    [families, nearbyDistanceById]
  );

  const membersOf = (familyId: string) => members.filter((m) => m.familyUnitId === familyId);

  const pickMember = (m: FamilyMember, f: FamilyUnit) => {
    if (onSelectMember) onSelectMember(m, houseNoOf(f), f.headName);
    else onSelectFamily(houseNoOf(f), f.headName);
  };

  const renderFamily = ({ item }: { item: SearchMatchResult }) => {
    const { family, matchedMember } = item;
    const house = houseNoOf(family);
    const fm = membersOf(family.id);
    const statusTone = tonePalette(
      family.status === '7days' ? 'red' : family.status === '15days' ? 'amber' : family.status === 'visited' ? 'green' : 'neutral'
    );
    const buildingLabel = formatBuildingLabel(family);
    const flatLine = family.flatUnitNumber
      ? `${tr('Flat', 'फ्लॅट')} ${family.flatUnitNumber}`
      : `${tr('House', 'घर')} ${house}`;

    return (
      <View style={styles.cardWrap}>
        <Pressable
          onPress={() => onSelectFamily(house, family.headName)}
          accessibilityRole="button"
          accessibilityLabel={`${family.headName}, ${buildingLabel || flatLine}`}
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
            <Text style={text.caption} numberOfLines={1}>
              {[buildingLabel || null, flatLine].filter(Boolean).join(' · ')}
            </Text>
            <View style={styles.metaRow}>
              <Users size={14} color={color.muted} strokeWidth={2} />
              <Text style={[text.caption, tabularNum]}>
                {fm.length || family.totalMembers} {tr('Members', 'सदस्य')}
              </Text>
            </View>
            <StatusBadge type={family.status} />
          </View>
          <SpeakButton
            id={`fam-card-${family.id}`}
            size="sm"
            text={
              language === 'mr'
                ? `${family.headName}, ${buildingLabel || flatLine}, सदस्य ${fm.length || family.totalMembers}`
                : `${family.headName}, ${buildingLabel || flatLine}, ${fm.length || family.totalMembers} members`
            }
          />
          <ChevronRight size={20} color={color.faint} strokeWidth={2} />
        </Pressable>

        {intent && fm.length > 0 ? (
          <View style={styles.memberChips}>
            {fm.map((m) => (
              <Pressable
                key={m.id}
                onPress={() => pickMember(m, family)}
                style={({ pressed }) => [styles.memberChip, pressed && styles.pressed]}
              >
                <UserRound size={16} color={color.accent} strokeWidth={2} />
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

  const renderHierarchyContent = () => {
    if (!selectedArea) {
      return (
        <FlatList
          data={areasList}
          keyExtractor={(item) => item.name}
          contentContainerStyle={styles.listPad}
          ListHeaderComponent={
            <View style={{ marginBottom: 4 }}>
              <MetricStrip
                items={[
                  { key: 'areas', value: areasList.length, label: tr('Areas', 'परिसर'), icon: MapPin, tone: 'accent' },
                  { key: 'bldgs', value: buildings.length, label: tr('Buildings', 'इमारती'), icon: Building2, tone: 'neutral' },
                  { key: 'fams', value: families.length, label: tr('Families', 'कुटुंबे'), icon: Users, tone: 'green' },
                  { key: 'due', value: counts.due, label: tr('Due', 'देय'), icon: Layers, tone: counts.due > 0 ? 'amber' : 'neutral' },
                ]}
              />
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => setSelectedArea(item.name)}
              style={({ pressed }) => [styles.hierCard, pressed && styles.pressed]}
            >
              <MapPin size={20} color={color.accent} />
              <View style={styles.flex}>
                <Text style={text.heading}>{item.name}</Text>
                <Text style={text.caption}>
                  {item.clusterCount} {tr('Clusters', 'वस्त्या')}
                </Text>
              </View>
              <StatusPill tone="accent" label={`${item.familyCount}`} />
              <ChevronRight size={20} color={color.faint} />
            </Pressable>
          )}
          ListEmptyComponent={
            <EmptyState
              icon={HousePlus}
              tone="accent"
              title={tr('No areas or buildings yet', 'अद्याप कोणतेही क्षेत्र नोंदवलेले नाही')}
              action={
                <Button label={tr('Create Family & Building', 'नवीन इमारत व कुटुंब जोडा')} icon={Plus} full={false} onPress={openWizard} />
              }
            />
          }
        />
      );
    }

    if (!selectedCluster) {
      return (
        <FlatList
          data={clustersInArea}
          keyExtractor={(item) => item.name}
          contentContainerStyle={styles.listPad}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => setSelectedCluster(item.name)}
              style={({ pressed }) => [styles.hierCard, pressed && styles.pressed]}
            >
              <Layers size={20} color={color.accent} />
              <View style={styles.flex}>
                <Text style={text.heading}>{item.name}</Text>
                <Text style={text.caption}>
                  {item.clusterType === 'SLUM_CLUSTER'
                    ? tr('Slum Cluster', 'वस्ती गट')
                    : item.clusterType === 'STREET'
                    ? tr('Street / Lane', 'रस्ता / गल्ली')
                    : tr('Building Complex', 'इमारत')}{' '}
                  · {item.familyCount} {tr('families', 'कुटुंबे')}
                </Text>
              </View>
              <ChevronRight size={20} color={color.faint} />
            </Pressable>
          )}
        />
      );
    }

    if (!selectedBuildingKey) {
      return (
        <FlatList
          data={buildingsInCluster}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.listPad}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => setSelectedBuildingKey(item.key)}
              style={({ pressed }) => [styles.hierCard, pressed && styles.pressed]}
            >
              <Building2 size={20} color={color.accent} />
              <View style={styles.flex}>
                <Text style={text.heading}>{item.label}</Text>
                <Text style={text.caption}>
                  {item.familyCount} {tr('families', 'कुटुंबे')}
                  {item.hasGps ? ` · GPS ${tr('saved', 'नोंदवलेले')}` : ''}
                </Text>
              </View>
              <ChevronRight size={20} color={color.faint} />
            </Pressable>
          )}
        />
      );
    }

    return (
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.family.id}
        renderItem={renderFamily}
        contentContainerStyle={styles.listPad}
      />
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.top}>
        {/* Toggle Hierarchy vs All Families */}
        <View style={styles.modeRow}>
          <Pressable
            onPress={() => setViewMode('hierarchy')}
            style={[styles.modeBtn, viewMode === 'hierarchy' && styles.modeBtnActive]}
          >
            <Layers size={15} color={viewMode === 'hierarchy' ? color.white : color.ink} />
            <Text style={[styles.modeBtnText, viewMode === 'hierarchy' && { color: color.white }]}>
              {tr('Areas & Buildings', 'परिसर व इमारती')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setViewMode('flat')}
            style={[styles.modeBtn, viewMode === 'flat' && styles.modeBtnActive]}
          >
            <List size={15} color={viewMode === 'flat' ? color.white : color.ink} />
            <Text style={[styles.modeBtnText, viewMode === 'flat' && { color: color.white }]}>
              {tr('All Families', 'सर्व कुटुंबे')}
            </Text>
          </Pressable>
          <Pressable onPress={openWizard} style={styles.addBtn} accessibilityLabel={tr('New family', 'नवीन कुटुंब')}>
            <Plus size={22} color={color.white} />
          </Pressable>
        </View>

        {viewMode === 'hierarchy' && selectedArea ? (
          <View style={styles.crumbRow}>
            <TouchableOpacity
              onPress={() => {
                if (selectedBuildingKey) setSelectedBuildingKey(null);
                else if (selectedCluster) setSelectedCluster(null);
                else setSelectedArea(null);
              }}
              style={styles.crumbBack}
            >
              <ArrowLeft size={15} color={color.accent} />
              <Text style={styles.crumbBackText}>{tr('Up level', 'मागे')}</Text>
            </TouchableOpacity>
            <Text style={styles.crumbPath} numberOfLines={1}>
              {[selectedArea, selectedCluster, selectedBuildingKey ? selectedBuildingKey.replace('::', ' ').trim() : null]
                .filter(Boolean)
                .join(' › ')}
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
                : tr('Search area, building, house no. or name', 'परिसर, इमारत, घर क्रमांक किंवा नाव शोधा')
            }
            placeholderTextColor={color.faint}
          />
          {searchQuery ? <IconButton icon={X} label={tr('Clear', 'साफ करा')} onPress={() => setSearchQuery('')} /> : null}
          <IconButton icon={Mic} tone="accent" filled={isListening} label={tr('Search by voice', 'बोलून शोधा')} onPress={startVoiceSearch} />
        </View>

        {viewMode === 'flat' ? (
          <Chips
            value={filter}
            onChange={(next) => {
              const f = next as Filter;
              setFilter(f);
              if (f === 'nearby') {
                acquireCurrentLocation({ requireHighAccuracy: false, promptPermission: true })
                  .then((res) => {
                    if (res.ok && res.point) setNearbyPoint(res.point);
                  })
                  .catch(() => {});
              }
            }}
            options={[
              { key: 'all', label: tr('All', 'सर्व'), count: families.length },
              { key: 'nearby', label: tr('Nearby', 'जवळपास'), count: counts.nearby, tone: 'accent' },
              { key: 'due', label: tr('Due', 'देय'), count: counts.due, tone: 'amber' },
              { key: 'visited', label: tr('Done', 'पूर्ण'), count: counts.visited, tone: 'green' },
              { key: 'new', label: tr('New', 'नवीन'), count: counts.fresh, tone: 'neutral' },
            ]}
          />
        ) : null}
      </View>

      {isLoading && families.length === 0 ? (
        <View style={styles.listPad}>
          <SkeletonRows count={5} />
        </View>
      ) : viewMode === 'hierarchy' ? (
        renderHierarchyContent()
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.family.id}
          renderItem={renderFamily}
          contentContainerStyle={styles.listPad}
          keyboardShouldPersistTaps="handled"
        />
      )}

      {/* Structured Family & Building Creation Overlay (in-tree to prevent Android Dialog crashes) */}
      {showAddModal ? (
        <View style={styles.modalOverlay}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.modalWrap}
          >
            <Pressable style={styles.scrim} onPress={() => setShowAddModal(false)} />
            <View style={styles.sheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={[text.title, styles.sheetTitleText]}>
                {wizardStep === 1
                  ? tr('Step 1 · Place Location', 'पायरी १ · इमारतीचे ठिकाण')
                  : tr('Step 2 · Family Location', 'पायरी २ · कुटुंबाचे ठिकाण')}
              </Text>
              <IconButton icon={X} label={tr('Close', 'बंद करा')} onPress={() => setShowAddModal(false)} />
            </View>
            <View style={{ paddingHorizontal: space.lg, paddingTop: 6 }}>
              <StepProgressTrack
                steps={[
                  {
                    key: 's1',
                    label: tr('Building Location', 'इमारतीचे ठिकाण'),
                    status: wizardStep === 2 ? 'done' : 'active',
                    onPress: () => setWizardStep(1),
                  },
                  {
                    key: 's2',
                    label: tr('Family Location', 'कुटुंबाचे ठिकाण'),
                    status: wizardStep === 2 ? 'active' : 'pending',
                  },
                ]}
              />
            </View>

            <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
              {wizardStep === 1 ? (
                <>
                  {buildings.length > 0 ? (
                    <View style={styles.gpsBox}>
                      <Text style={text.label}>{tr('Select Existing Building (or create new below)', 'नोंदवलेली इमारत निवडा (किंवा नवीन जोडा)')}</Text>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                        {buildings.map((b) => {
                          const active = selectedExistingBuildingId === b.id;
                          return (
                            <TouchableOpacity
                              key={b.id}
                              onPress={() => {
                                setSelectedExistingBuildingId(active ? '' : b.id);
                                setCapturedBuildingGps(null);
                                setBuildingGpsState(null);
                                setBuildingSavedNotice(null);
                                setFormError(null);
                              }}
                              style={[styles.bldgPickChip, active && styles.bldgPickChipOn]}
                            >
                              <Text style={[styles.bldgPickText, active && { color: color.white }]}>
                                {formatBuildingLabel({ buildingName: b.buildingName, wing: b.wing })} ({b.areaName})
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                    </View>
                  ) : null}

                  {!selectedExistingBuilding ? (
                    <>
                      <Field
                        label={tr('Area / Locality', 'परिसर / भाग')}
                        voice="text"
                        value={newAreaName}
                        onChangeText={(v) => { setNewAreaName(v); setFormError(null); }}
                        placeholder={tr('e.g. Ward 04 / Sector 2', 'उदा. प्रभाग ०४')}
                      />

                      <Text style={text.label}>{tr('Location Type', 'ठिकाणाचा प्रकार')}</Text>
                      <Chips
                        value={newClusterType}
                        onChange={(v) => setNewClusterType(v as ClusterType)}
                        options={[
                          { key: 'BUILDING', label: tr('Building', 'इमारत') },
                          { key: 'STREET', label: tr('Street', 'रस्ता / गल्ली') },
                          { key: 'SLUM_CLUSTER', label: tr('Slum Cluster', 'वस्ती गट') },
                        ]}
                      />

                      <Field
                        label={
                          newClusterType === 'SLUM_CLUSTER'
                            ? tr('Slum cluster name / number', 'वस्ती गटाचे नाव / क्रमांक')
                            : newClusterType === 'STREET'
                            ? tr('Street / lane name', 'रस्त्याचे / गल्लीचे नाव')
                            : tr('Complex / colony name (optional)', 'संकुल / कॉलनी नाव (ऐच्छिक)')
                        }
                        value={newClusterName}
                        onChangeText={(v) => { setNewClusterName(v); setFormError(null); }}
                      />

                      <View style={styles.twoCol}>
                        <View style={styles.flex}>
                          <Field
                            label={tr('Building / House Group', 'इमारत / घर क्रमांक')}
                            voice="text"
                            value={newBuildingName}
                            onChangeText={(v) => { setNewBuildingName(v); setFormError(null); }}
                            placeholder="161"
                          />
                        </View>
                        <View style={styles.flex}>
                          <Field
                            label={tr('Wing (optional)', 'विंग (ऐच्छिक)')}
                            voice="text"
                            value={newWing}
                            onChangeText={(v) => { setNewWing(v); setFormError(null); }}
                            placeholder="A Wing"
                          />
                        </View>
                      </View>

                      <View style={styles.gpsBox}>
                        <View style={styles.gpsHeader}>
                          <MapPin size={18} color={capturedBuildingGps ? '#15803D' : color.accent} />
                          <Text style={[text.label, styles.flex]}>
                            {tr('Building Location', 'इमारतीचे ठिकाण')}
                          </Text>
                        </View>
                        <Text style={text.caption}>
                          {tr(
                            'Automatically captured in the background for nearby household grouping.',
                            'जवळपासची घरे एकत्र दाखवण्यासाठी ठिकाण आपोआप नोंदवले जाते.'
                          )}
                        </Text>
                        {capturedBuildingGps ? (
                          <View style={styles.gpsCaptured}>
                            <CheckCircle2 size={16} color="#15803D" />
                            <Text style={styles.gpsOkText}>
                              {capturedBuildingGps.latitude.toFixed(5)}, {capturedBuildingGps.longitude.toFixed(5)} (
                              {Math.round(capturedBuildingGps.accuracy || 0)}m)
                            </Text>
                          </View>
                        ) : null}
                        {buildingGpsState && !buildingGpsState.ok ? (
                          <View style={styles.gpsErr}>
                            <ShieldAlert size={16} color="#B91C1C" />
                            <Text style={styles.gpsErrText}>
                              {buildingGpsState.message || tr('Location unavailable', 'ठिकाण उपलब्ध नाही')}
                            </Text>
                          </View>
                        ) : null}
                        <View style={styles.twoCol}>
                          <TouchableOpacity
                            onPress={captureBuildingLocation}
                            disabled={capturingBuildingGps}
                            style={styles.gpsBtn}
                          >
                            {capturingBuildingGps ? (
                              <ActivityIndicator size="small" color={color.white} />
                            ) : (
                              <RefreshCw size={15} color={color.white} />
                            )}
                            <Text style={styles.gpsBtnText}>
                              {capturedBuildingGps
                                ? tr('Update Building GPS', 'इमारतीचे GPS पुन्हा घ्या')
                                : tr('Capture Building GPS', 'इमारतीचे GPS घ्या')}
                            </Text>
                          </TouchableOpacity>
                          {buildingGpsState?.errorCode === 'permission_denied' ||
                          buildingGpsState?.errorCode === 'permission_blocked' ||
                          buildingGpsState?.errorCode === 'gps_disabled' ? (
                            <TouchableOpacity onPress={() => openDeviceLocationSettings()} style={styles.settingsBtn}>
                              <Settings size={15} color={color.ink} />
                              <Text style={styles.settingsText}>{tr('Settings', 'सेटिंग्ज')}</Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      </View>
                    </>
                  ) : (
                    <View style={styles.gpsBox}>
                      <Text style={text.label}>
                        {formatBuildingLabel(selectedExistingBuilding)} · {selectedExistingBuilding.areaName}
                      </Text>
                      {selectedExistingBuilding.location ? (
                        <View style={styles.gpsCaptured}>
                          <CheckCircle2 size={16} color="#15803D" />
                          <Text style={styles.gpsOkText}>
                            {tr('Saved GPS:', 'जतन GPS:')} {selectedExistingBuilding.location.latitude.toFixed(5)},{' '}
                            {selectedExistingBuilding.location.longitude.toFixed(5)}
                          </Text>
                        </View>
                      ) : (
                        <View style={styles.gpsErr}>
                          <ShieldAlert size={16} color="#B91C1C" />
                          <Text style={styles.gpsErrText}>
                            {tr('No building GPS saved yet. Capture below.', 'इमारतीचे GPS अजून नोंदवलेले नाही. खाली घ्या.')}
                          </Text>
                        </View>
                      )}
                      {capturedBuildingGps ? (
                        <View style={styles.gpsCaptured}>
                          <CheckCircle2 size={16} color="#15803D" />
                          <Text style={styles.gpsOkText}>
                            {tr('Captured GPS:', 'घेतलेले GPS:')} {capturedBuildingGps.latitude.toFixed(5)},{' '}
                            {capturedBuildingGps.longitude.toFixed(5)} ({Math.round(capturedBuildingGps.accuracy || 0)}m)
                          </Text>
                        </View>
                      ) : null}
                      {buildingGpsState && !buildingGpsState.ok ? (
                        <View style={styles.gpsErr}>
                          <ShieldAlert size={16} color="#B91C1C" />
                          <Text style={styles.gpsErrText}>
                            {buildingGpsState.message || tr('Location unavailable', 'ठिकाण उपलब्ध नाही')}
                          </Text>
                        </View>
                      ) : null}
                      <View style={styles.twoCol}>
                        <TouchableOpacity
                          onPress={captureBuildingLocation}
                          disabled={capturingBuildingGps}
                          style={styles.gpsBtn}
                        >
                          {capturingBuildingGps ? (
                            <ActivityIndicator size="small" color={color.white} />
                          ) : (
                            <RefreshCw size={15} color={color.white} />
                          )}
                          <Text style={styles.gpsBtnText}>
                            {selectedExistingBuilding.location || capturedBuildingGps
                              ? tr('Update Building GPS', 'इमारतीचे GPS बदला')
                              : tr('Capture Building GPS', 'इमारतीचे GPS घ्या')}
                          </Text>
                        </TouchableOpacity>
                        {buildingGpsState?.errorCode === 'permission_denied' ||
                        buildingGpsState?.errorCode === 'permission_blocked' ||
                        buildingGpsState?.errorCode === 'gps_disabled' ? (
                          <TouchableOpacity onPress={() => openDeviceLocationSettings()} style={styles.settingsBtn}>
                            <Settings size={15} color={color.ink} />
                            <Text style={styles.settingsText}>{tr('Settings', 'सेटिंग्ज')}</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    </View>
                  )}

                  {buildingSavedNotice ? (
                    <Card tone="green">
                      <Text style={[text.label, { color: '#166534' }]}>{buildingSavedNotice}</Text>
                    </Card>
                  ) : null}

                  {formError ? (
                    <Card tone="red">
                      <Text style={[text.label, { color: color.redText }]}>{formError}</Text>
                    </Card>
                  ) : null}

                  {(!selectedExistingBuilding || capturedBuildingGps) ? (
                    <Button
                      variant="secondary"
                      label={
                        selectedExistingBuilding
                          ? tr('Save Building GPS', 'इमारतीचे GPS जतन करा')
                          : tr('Save Building', 'इमारत जतन करा')
                      }
                      loading={savingBuildingOnly}
                      onPress={handleSaveBuildingOnly}
                    />
                  ) : null}

                  <Button label={tr('Next: Add Family Inside Building', 'पुढे: इमारतीतील कुटुंब जोडा')} onPress={handleStep1Continue} />
                </>
              ) : (
                <>
                  <TouchableOpacity onPress={() => setWizardStep(1)} style={styles.crumbBack}>
                    <ArrowLeft size={15} color={color.accent} />
                    <Text style={styles.crumbBackText}>{tr('Back to Step 1', 'पायरी १ वर जा')}</Text>
                  </TouchableOpacity>

                  <View style={styles.gpsBox}>
                    <View style={styles.gpsHeader}>
                      <MapPin size={18} color={capturedFamilyGps ? '#15803D' : color.accent} />
                      <Text style={[text.label, styles.flex]}>
                        {tr('Household Location', 'कुटुंबाचे ठिकाण')}
                      </Text>
                    </View>
                    <Text style={text.caption}>
                      {tr(
                        'Saved silently for this home.',
                        'हे ठिकाण या घरासाठी जतन केले जाईल.'
                      )}
                    </Text>
                    {capturedFamilyGps ? (
                      <View style={styles.gpsCaptured}>
                        <CheckCircle2 size={16} color="#15803D" />
                        <Text style={styles.gpsOkText}>
                          {capturedFamilyGps.latitude.toFixed(5)}, {capturedFamilyGps.longitude.toFixed(5)} (
                          {Math.round(capturedFamilyGps.accuracy || 0)}m)
                        </Text>
                      </View>
                    ) : null}
                    {familyGpsState && !familyGpsState.ok ? (
                      <View style={styles.gpsErr}>
                        <ShieldAlert size={16} color="#B91C1C" />
                        <Text style={styles.gpsErrText}>
                          {familyGpsState.message || tr('Location unavailable', 'ठिकाण उपलब्ध नाही')}
                        </Text>
                      </View>
                    ) : null}
                    <View style={styles.twoCol}>
                      <TouchableOpacity
                        onPress={captureFamilyLocation}
                        disabled={capturingFamilyGps}
                        style={styles.gpsBtn}
                      >
                        {capturingFamilyGps ? (
                          <ActivityIndicator size="small" color={color.white} />
                        ) : (
                          <RefreshCw size={15} color={color.white} />
                        )}
                        <Text style={styles.gpsBtnText}>
                          {capturedFamilyGps
                            ? tr('Update Household Location', 'घराचे ठिकाण पुन्हा घ्या')
                            : tr('Capture Household Location', 'घराचे ठिकाण घ्या')}
                        </Text>
                      </TouchableOpacity>
                      {familyGpsState?.errorCode === 'permission_denied' ||
                      familyGpsState?.errorCode === 'permission_blocked' ||
                      familyGpsState?.errorCode === 'gps_disabled' ? (
                        <TouchableOpacity onPress={() => openDeviceLocationSettings()} style={styles.settingsBtn}>
                          <Settings size={15} color={color.ink} />
                          <Text style={styles.settingsText}>{tr('Settings', 'सेटिंग्ज')}</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>

                  <Field
                    label={tr('Head of family name', 'कुटुंबप्रमुखाचे नाव')}
                    voice="name"
                    value={newHeadName}
                    onChangeText={(v) => { setNewHeadName(v); setFormError(null); }}
                  />
                  <Field
                    label={tr('House / Serial Number', 'घर क्रमांक')}
                    voice="house"
                    value={newHouseNo}
                    onChangeText={(v) => { setNewHouseNo(v.replace(/[^0-9A-Za-z/-]/g, '')); setFormError(null); }}
                    maxLength={8}
                  />
                  <View style={styles.twoCol}>
                    <View style={styles.flex}>
                      <Field
                        label={tr('Floor (optional)', 'मजला (ऐच्छिक)')}
                        value={newFloor}
                        onChangeText={setNewFloor}
                        maxLength={10}
                      />
                    </View>
                    <View style={styles.flex}>
                      <Field
                        label={tr('Flat / Unit (optional)', 'फ्लॅट क्रमांक (ऐच्छिक)')}
                        value={newFlatUnitNumber}
                        onChangeText={setNewFlatUnitNumber}
                        maxLength={20}
                      />
                    </View>
                  </View>
                  <Field
                    label={tr('Mobile (optional)', 'मोबाईल (ऐच्छिक)')}
                    voice="phone"
                    value={newPhone}
                    onChangeText={(v) => setNewPhone(v.replace(/[^0-9]/g, ''))}
                    keyboardType="phone-pad"
                    maxLength={10}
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
                      onChangeText={setNewRationCardNumber}
                      maxLength={30}
                    />
                  ) : null}

                  {formError ? (
                    <Card tone="red">
                      <Text style={[text.label, { color: color.redText }]}>{formError}</Text>
                    </Card>
                  ) : null}

                  <Button
                    label={tr('Save Family Record', 'कुटुंबाची नोंद जतन करा')}
                    loading={saving}
                    disabled={saving || capturingFamilyGps}
                    onPress={handleSaveFamilyWizard}
                  />
                </>
              )}
            </ScrollView>
          </View>
          </KeyboardAvoidingView>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.canvas },
  flex: { flex: 1, minWidth: 0 },
  top: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.md, gap: space.sm, backgroundColor: color.surface, borderBottomWidth: 1, borderBottomColor: color.line },
  modeRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  modeBtn: {
    flex: 1,
    minWidth: 110,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.canvas,
    paddingHorizontal: 10,
  },
  modeBtnActive: { backgroundColor: color.accent, borderColor: color.accent },
  modeBtnText: { fontSize: 13, fontWeight: '700', color: color.ink, flexShrink: 1 },
  addBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center' },
  crumbRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  crumbBack: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8, backgroundColor: color.accentSoft },
  crumbBackText: { fontSize: 12, fontWeight: '700', color: color.accent },
  crumbPath: { flex: 1, minWidth: 0, fontSize: 12, fontWeight: '600', color: color.muted },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: radius.control,
    backgroundColor: color.canvas,
    paddingLeft: space.md,
    paddingRight: 4,
    minHeight: 46,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 15, color: color.ink },
  listPad: { padding: space.lg, gap: space.md, paddingBottom: 110 },
  hierCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: space.lg,
  },
  cardWrap: { backgroundColor: color.surface, borderRadius: radius.card, borderWidth: 1, borderColor: color.line, overflow: 'hidden' },
  familyCard: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  pressed: { opacity: 0.78 },
  houseNo: { width: 52, height: 52, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  houseNoDisplay: { fontSize: 19, fontWeight: '800' },
  houseNoCompact: { fontSize: 13, fontWeight: '800' },
  familyText: { flex: 1, minWidth: 0, gap: 3 },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 },
  memberChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: space.md, paddingBottom: space.md },
  memberChip: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, borderWidth: 1, borderColor: color.line, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  memberChipText: { fontSize: 13, fontWeight: '600', color: color.ink },
  matchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: space.md, paddingVertical: 10, borderTopWidth: 1, borderTopColor: color.line, backgroundColor: color.canvas },
  modalOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 50, elevation: 16 },
  modalWrap: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(15,23,42,0.45)' },
  sheet: { backgroundColor: color.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '90%', marginTop: 'auto' },
  sheetHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: color.line, alignSelf: 'center', marginTop: 10 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: color.line },
  sheetTitleText: { flex: 1, minWidth: 0 },
  form: { padding: space.lg, gap: space.md, paddingBottom: 64 },
  twoCol: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  gpsBox: { borderWidth: 1, borderColor: color.line, borderRadius: radius.control, padding: 12, backgroundColor: color.canvas, gap: 8 },
  gpsHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  gpsCaptured: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#DCFCE7', padding: 8, borderRadius: 8 },
  gpsOkText: { flex: 1, minWidth: 0, fontSize: 12, fontWeight: '700', color: '#166534' },
  gpsErr: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FEE2E2', padding: 8, borderRadius: 8 },
  gpsErrText: { flex: 1, minWidth: 0, fontSize: 12, color: '#991B1B' },
  gpsBtn: { flex: 1, minWidth: 150, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: color.accent, borderRadius: 8, paddingVertical: 10, paddingHorizontal: 12, minHeight: 44 },
  gpsBtnText: { fontSize: 13, fontWeight: '700', color: color.white, flexShrink: 1 },
  settingsBtn: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: color.line, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: color.surface },
  settingsText: { fontSize: 12, fontWeight: '700', color: color.ink },
  bldgPickChip: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: color.line, backgroundColor: color.surface },
  bldgPickChipOn: { backgroundColor: color.accent, borderColor: color.accent },
  bldgPickText: { fontSize: 12, fontWeight: '700', color: color.ink },
});
