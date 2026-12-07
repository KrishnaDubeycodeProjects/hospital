import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock3,
  Droplet,
  ExternalLink,
  HeartHandshake,
  Loader2,
  MapPin,
  MessageSquare,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import AppHeader from '../components/AppHeader';
import AyushmanFooter from '../components/AyushmanFooter';
import { WhatsAppIcon } from '../components/Icons';
import { bloodConnectApi } from '../api/client';
import { useAuth, useLinkToken } from '../context/AuthContext';

const WHATSAPP_BLOOD_URL = 'https://wa.me/919120123877?text=blood';
const COORDS_CACHE_KEY = 'aarogyaflow_bc_coords';
const BLOOD_GROUPS = ['O+', 'A+', 'B+', 'AB+', 'O-', 'A-', 'B-', 'AB-'];
const GROUP_HINTS = {
  'O-': 'Universal donor',
  'O+': 'Most requested',
  'AB+': 'Universal recipient',
};
const DISTANCES = [
  { km: 1, label: '1 km', sub: 'Hyperlocal' },
  { km: 10, label: '10 km', sub: 'City area' },
  { km: 100, label: '100 km', sub: 'Region' },
];
const COMPONENTS = ['Whole Blood', 'PRBC', 'Platelets', 'Plasma'];
const QUICK_CITIES = ['Mumbai', 'Thane', 'Pune', 'Delhi', 'Bengaluru'];
const QUICK_MESSAGES = [
  'Need blood urgently at hospital',
  'Need 2 units today',
  'Emergency surgery requirement',
];

function readCachedCoords() {
  try {
    const raw = window.localStorage.getItem(COORDS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.latitude === 'number' &&
      typeof parsed?.longitude === 'number' &&
      Date.now() - (parsed.ts || 0) < 30 * 60 * 1000
    ) {
      return { latitude: parsed.latitude, longitude: parsed.longitude };
    }
  } catch {
    // Ignore storage issues
  }
  return null;
}

function writeCachedCoords(latitude, longitude) {
  try {
    window.localStorage.setItem(
      COORDS_CACHE_KEY,
      JSON.stringify({ latitude, longitude, ts: Date.now() })
    );
  } catch {
    // Ignore storage issues
  }
}

function dateLabel(value) {
  if (!value) return 'Just now';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Just now'
    : date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function statusMeta(status) {
  if (status === 'ACCEPTED') {
    return { bg: '#ECFDF5', color: '#065F46', border: '#A7F3D0', label: 'Accepted' };
  }
  if (status === 'DECLINED') {
    return { bg: '#FEF2F2', color: '#991B1B', border: '#FECACA', label: 'Declined' };
  }
  return { bg: '#FFFBEB', color: '#92400E', border: '#FDE68A', label: 'Waiting reply' };
}

function telHref(phone) {
  if (!phone) return null;
  const cleaned = String(phone).replace(/[^0-9+]/g, '');
  return cleaned ? `tel:${cleaned}` : null;
}

function mapsHref(bank) {
  const q = encodeURIComponent([bank.name, bank.address, bank.city, bank.pincode].filter(Boolean).join(', '));
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

export default function BloodConnect() {
  useLinkToken();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { patient } = useAuth();

  const urlToken = searchParams.get('token');
  const requestIdParam = searchParams.get('requestId');
  const initialBloodGroup = searchParams.get('bloodGroup');
  const initialComponent = searchParams.get('component');
  const initialLat = searchParams.get('lat');
  const initialLon = searchParams.get('lon');
  const initialRadius = Number(searchParams.get('radiusKm'));

  const [activeTab, setActiveTab] = useState(searchParams.get('tab') === 'requests' ? 'requests' : 'search');
  const [resultMode, setResultMode] = useState('banks'); // 'banks' | 'people'
  const [bankFilter, setBankFilter] = useState('all'); // 'all' | '24x7' | 'govt' | 'components'

  const [coords, setCoords] = useState(() => {
    const lat = Number(initialLat);
    const lon = Number(initialLon);
    if (initialLat && initialLon && Number.isFinite(lat) && Number.isFinite(lon)) {
      return { latitude: Number(lat.toFixed(4)), longitude: Number(lon.toFixed(4)) };
    }
    return readCachedCoords();
  });
  const [useGps, setUseGps] = useState(() => Boolean((initialLat && initialLon) || readCachedCoords()));
  const [locating, setLocating] = useState(false);

  const [searchGroup, setSearchGroup] = useState(BLOOD_GROUPS.includes(initialBloodGroup) ? initialBloodGroup : 'O+');
  const [radiusKm, setRadiusKm] = useState(DISTANCES.some((d) => d.km === initialRadius) ? initialRadius : 10);
  const [component, setComponent] = useState(COMPONENTS.includes(initialComponent) ? initialComponent : 'Whole Blood');
  const [cityOrPincode, setCityOrPincode] = useState('');
  const [requestMessage, setRequestMessage] = useState('');
  const [urgency, setUrgency] = useState('URGENT');
  const [shareRequesterContact, setShareRequesterContact] = useState(true);

  const [searchCenter, setSearchCenter] = useState(null);
  const [totalDirectoryBanks, setTotalDirectoryBanks] = useState(2823);
  // Master 100km datasets fetched once per (group, location) so 1km / 10km / 100km switch in 0ms!
  const [rawBanks100, setRawBanks100] = useState([]);
  const [rawDonors100, setRawDonors100] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [notifiedList, setNotifiedList] = useState([]);

  const [prefill, setPrefill] = useState(null);
  const [profile, setProfile] = useState(null);
  const [donorGroup, setDonorGroup] = useState('O+');
  const [donorName, setDonorName] = useState('');
  const [donorCity, setDonorCity] = useState('');
  const [allowRequests, setAllowRequests] = useState(true);
  const [allowLocation, setAllowLocation] = useState(true);

  const [incoming, setIncoming] = useState([]);
  const [outgoing, setOutgoing] = useState([]);
  const [selectedRequest, setSelectedRequest] = useState(null);

  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [notifying, setNotifying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionId, setActionId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const autoBootedRef = useRef(false);
  const searchSeqRef = useRef(0);
  const fetchedCityRef = useRef('');
  const authenticated = Boolean(patient);

  // Instant 0ms client-side distance slicing from the 100km dataset
  const bloodBanks = useMemo(
    () => rawBanks100.filter((b) => b.distanceKm == null || b.distanceKm <= radiusKm),
    [rawBanks100, radiusKm]
  );
  const localDonors = useMemo(
    () => rawDonors100.filter((d) => d.distanceKm == null || d.distanceKm <= radiusKm),
    [rawDonors100, radiusKm]
  );

  const distanceCounts = useMemo(() => {
    const counts = {};
    for (const d of DISTANCES) {
      const bankCount = rawBanks100.filter((b) => b.distanceKm == null || b.distanceKm <= d.km).length;
      const peopleCount = rawDonors100.filter((p) => p.distanceKm == null || p.distanceKm <= d.km).length;
      counts[d.km] = bankCount + peopleCount;
    }
    return counts;
  }, [rawBanks100, rawDonors100]);

  const refreshRequests = useCallback(async () => {
    const [nextIncoming, nextOutgoing] = await Promise.all([
      bloodConnectApi.incoming().catch(() => []),
      bloodConnectApi.outgoing().catch(() => []),
    ]);
    setIncoming(Array.isArray(nextIncoming) ? nextIncoming : []);
    setOutgoing(Array.isArray(nextOutgoing) ? nextOutgoing : []);
    if (requestIdParam) {
      const detail = await bloodConnectApi.getRequestDetail(requestIdParam).catch(() => null);
      if (detail) setSelectedRequest(detail);
    }
  }, [requestIdParam]);

  const runSearch = useCallback(
    async ({ overrideGroup, overrideComponent, overrideUseGps, overrideCoords, overrideCity, silent } = {}) => {
      const grp = overrideGroup ?? searchGroup;
      const comp = overrideComponent ?? component;
      const gpsFlag = overrideUseGps ?? useGps;
      const c = overrideCoords !== undefined ? overrideCoords : coords;
      const areaText = overrideCity !== undefined ? overrideCity : cityOrPincode;
      const seq = ++searchSeqRef.current;

      setSearching(true);
      if (!silent) {
        setError('');
        setNotice('');
      }
      try {
        // Fetch 100 km once sorted nearest-first so 1km / 10km / 100km toggles filter in 0ms!
        const res = await bloodConnectApi.search({
          bloodGroup: grp,
          bloodComponent: comp,
          latitude: c?.latitude ?? null,
          longitude: c?.longitude ?? null,
          radiusKm: 100,
          cityOrPincode: areaText.trim() || undefined,
          useGps: Boolean(gpsFlag),
        });
        if (seq !== searchSeqRef.current) return; // Ignore stale out-of-order responses
        fetchedCityRef.current = areaText.trim();
        setRawBanks100(Array.isArray(res?.bloodBanks) ? res.bloodBanks : []);
        setRawDonors100(Array.isArray(res?.localDonors) ? res.localDonors : []);
        setSearchCenter(res?.searchCenter || null);
        if (res?.totalDirectoryBanks) setTotalDirectoryBanks(res.totalDirectoryBanks);
        setHasSearched(true);
      } catch (err) {
        if (seq === searchSeqRef.current && !silent) {
          setError(err.message || 'Could not search nearby blood.');
        }
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    },
    [searchGroup, component, useGps, coords, cityOrPincode]
  );

  const loadPage = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [prefillData, donorProfile] = await Promise.all([
        bloodConnectApi.prefill().catch(() => null),
        bloodConnectApi.me().catch(() => null),
        refreshRequests(),
      ]);
      let startCoords = coords;
      if (prefillData) {
        setPrefill(prefillData);
        setDonorName((prev) => prev || prefillData.name || '');
        setDonorCity((prev) => prev || prefillData.city || '');
        if (!startCoords && prefillData.defaultLatitude != null && prefillData.defaultLongitude != null) {
          startCoords = {
            latitude: Number(prefillData.defaultLatitude.toFixed(4)),
            longitude: Number(prefillData.defaultLongitude.toFixed(4)),
          };
          setCoords(startCoords);
        }
      }
      setProfile(donorProfile || null);
      if (donorProfile?.bloodGroup) setDonorGroup(donorProfile.bloodGroup);
      if (donorProfile?.donorName) setDonorName(donorProfile.donorName);
      if (donorProfile?.city) setDonorCity(donorProfile.city);

      // Instantly populate nearest results on page open (no blank screen / extra click required!)
      if (!autoBootedRef.current) {
        autoBootedRef.current = true;
        runSearch({ overrideCoords: startCoords, silent: true });

        // Fast passive GPS refresh (reads cached OS location in <100ms, never blocks UI)
        if (navigator.geolocation && !initialLat && !initialLon) {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              const gpsCoords = {
                latitude: Number(pos.coords.latitude.toFixed(4)),
                longitude: Number(pos.coords.longitude.toFixed(4)),
              };
              writeCachedCoords(gpsCoords.latitude, gpsCoords.longitude);
              const movedSignificantly =
                !startCoords ||
                Math.abs(gpsCoords.latitude - startCoords.latitude) > 0.01 ||
                Math.abs(gpsCoords.longitude - startCoords.longitude) > 0.01;
              setCoords(gpsCoords);
              setUseGps(true);
              if (movedSignificantly) {
                runSearch({ overrideCoords: gpsCoords, overrideUseGps: true, overrideCity: '', silent: true });
              }
            },
            () => {
              // Silent fallback to cached/hospital area — never show annoying error popup on load
            },
            { enableHighAccuracy: false, timeout: 3500, maximumAge: 600000 }
          );
        }
      }
    } catch (err) {
      setError(err.message || 'Could not load Blood Connect.');
    } finally {
      setLoading(false);
    }
  }, [coords, initialLat, initialLon, refreshRequests, runSearch]);

  useEffect(() => {
    if (!authenticated) {
      if (urlToken) return;
      const target = requestIdParam
        ? `/blood-connect?requestId=${encodeURIComponent(requestIdParam)}`
        : '/blood-connect';
      navigate(`/login/patient?redirect=${encodeURIComponent(target)}`, { replace: true });
      return;
    }
    loadPage();
  }, [authenticated, urlToken, requestIdParam, loadPage, navigate]);

  // Smooth auto-refresh while waiting for any donor to reply "I accept"
  useEffect(() => {
    if (!authenticated) return undefined;
    const hasPendingOutgoing = outgoing.some((r) => r.status === 'PENDING');
    if (!hasPendingOutgoing) return undefined;
    const id = window.setInterval(refreshRequests, 8000);
    return () => window.clearInterval(id);
  }, [authenticated, outgoing, refreshRequests]);

  // Debounced live search when typing City or 6-digit Pincode
  useEffect(() => {
    if (!authenticated || !hasSearched || useGps) return undefined;
    const trimmed = cityOrPincode.trim();
    if (trimmed.length < 3 || trimmed === fetchedCityRef.current) return undefined;
    const timer = window.setTimeout(() => {
      runSearch({ overrideCity: trimmed, overrideUseGps: false, silent: true });
    }, 380);
    return () => window.clearTimeout(timer);
  }, [authenticated, hasSearched, useGps, cityOrPincode, runSearch]);

  const handleUseGps = () => {
    setError('');
    if (!navigator.geolocation) {
      setError('GPS is unavailable on this browser. Enter your City or PIN code instead.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const nextCoords = {
          latitude: Number(pos.coords.latitude.toFixed(4)),
          longitude: Number(pos.coords.longitude.toFixed(4)),
        };
        writeCachedCoords(nextCoords.latitude, nextCoords.longitude);
        setCoords(nextCoords);
        setUseGps(true);
        setCityOrPincode('');
        setLocating(false);
        setNotice('Matched to your current GPS location.');
        await runSearch({ overrideCoords: nextCoords, overrideUseGps: true, overrideCity: '', silent: true });
      },
      () => {
        setLocating(false);
        setError('Could not read GPS. Pick a city pill or enter your PIN code.');
      },
      { enableHighAccuracy: false, timeout: 4500, maximumAge: 300000 }
    );
  };

  const pickBloodGroup = async (g) => {
    setSearchGroup(g);
    await runSearch({ overrideGroup: g, silent: true });
  };

  const pickComponent = async (comp) => {
    setComponent(comp);
    await runSearch({ overrideComponent: comp, silent: true });
  };

  const pickCityPreset = async (city) => {
    setCityOrPincode(city);
    setUseGps(false);
    await runSearch({ overrideCity: city, overrideUseGps: false });
  };

  // Instantaneous distance switching when query hasn't changed, or re-fetch if city changed
  const pickDistance = (km) => {
    setRadiusKm(km);
    if (!useGps && cityOrPincode.trim() !== fetchedCityRef.current) {
      runSearch({ silent: true });
    }
  };

  const handleNotifyPeople = async () => {
    setNotifying(true);
    setError('');
    setNotice('');
    setNotifiedList([]);
    const effectiveMsg =
      requestMessage.trim() ||
      `Need ${searchGroup} (${component}) within ${radiusKm} km${searchCenter?.label ? ` of ${searchCenter.label}` : ''}.`;
    try {
      const res = await bloodConnectApi.searchAndNotify({
        bloodGroup: searchGroup,
        bloodComponent: component,
        latitude: searchCenter?.latitude ?? coords?.latitude ?? null,
        longitude: searchCenter?.longitude ?? coords?.longitude ?? null,
        radiusKm,
        cityOrPincode: cityOrPincode.trim() || undefined,
        useGps: Boolean(useGps),
        maxDonors: 5,
        shareRequesterContact,
        requesterName: donorName.trim() || prefill?.name || undefined,
        patientLocation: cityOrPincode.trim() || searchCenter?.label || undefined,
        urgency,
        message: effectiveMsg,
      });
      const sent = Array.isArray(res?.notifiedDonors) ? res.notifiedDonors : [];
      setNotifiedList(sent);
      if (sent.length > 0) {
        setNotice(`WhatsApp alert sent to ${sent.length} nearby donor(s). Replies with phone numbers will appear live below.`);
      } else {
        setNotice(`No new registered people matched within ${radiusKm} km. Try expanding distance or check Blood Banks.`);
      }
      await refreshRequests();
    } catch (err) {
      setError(err.message || 'Could not send request message.');
    } finally {
      setNotifying(false);
    }
  };

  const sendDirectToPerson = async (donorId) => {
    setActionId(donorId);
    setError('');
    setNotice('');
    const effectiveMsg =
      requestMessage.trim() ||
      `Need ${searchGroup} (${component}) within ${radiusKm} km${searchCenter?.label ? ` of ${searchCenter.label}` : ''}.`;
    try {
      const res = await bloodConnectApi.createRequest({
        donorId,
        bloodComponent: component,
        shareRequesterContact,
        requesterName: donorName.trim() || prefill?.name || undefined,
        patientLocation: cityOrPincode.trim() || searchCenter?.label || undefined,
        requesterLat: searchCenter?.latitude ?? coords?.latitude,
        requesterLon: searchCenter?.longitude ?? coords?.longitude,
        urgency,
        message: effectiveMsg,
      });
      setNotice(`Sent ${res?.requestCode || ''} on WhatsApp with your message and "I accept" button.`);
      await refreshRequests();
    } catch (err) {
      setError(err.message || 'Could not send request.');
    } finally {
      setActionId(null);
    }
  };

  const registerDonor = async (e) => {
    e.preventDefault();
    if (!profile && (!allowRequests || !allowLocation)) {
      setError('Please confirm both consent checkboxes.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const saved = await bloodConnectApi.register({
        bloodGroup: donorGroup,
        latitude: useGps ? (coords?.latitude ?? null) : null,
        longitude: useGps ? (coords?.longitude ?? null) : null,
        notificationConsent: profile ? true : allowRequests,
        locationConsent: profile ? true : allowLocation,
        donorName: donorName.trim() || undefined,
        city: donorCity.trim() || undefined,
        source: 'WEB',
      });
      setProfile(saved);
      setNotice(`Donor profile active (${saved?.donorCode || 'Registered'}). You will receive WhatsApp requests automatically.`);
      await refreshRequests();
    } catch (err) {
      setError(err.message || 'Could not save donor registration.');
    } finally {
      setSaving(false);
    }
  };

  const changeAvailability = async () => {
    if (!profile) return;
    setSaving(true);
    try {
      const next = profile.availabilityStatus === 'AVAILABLE' ? 'UNAVAILABLE' : 'AVAILABLE';
      const updated = await bloodConnectApi.setAvailability(next);
      setProfile(updated);
      setNotice(`Status updated to ${next}.`);
    } catch (err) {
      setError(err.message || 'Could not update availability.');
    } finally {
      setSaving(false);
    }
  };

  const withdrawDonor = async () => {
    if (!window.confirm('Remove your donor profile from Blood Connect?')) return;
    setSaving(true);
    try {
      await bloodConnectApi.withdraw();
      setProfile(null);
      setNotice('Donor registration withdrawn.');
      await refreshRequests();
    } catch (err) {
      setError(err.message || 'Could not withdraw registration.');
    } finally {
      setSaving(false);
    }
  };

  const respondToRequest = async (requestId, status, shareContact) => {
    setActionId(requestId);
    setError('');
    try {
      const res = await bloodConnectApi.respond(requestId, status, shareContact);
      const handoff = res?.handoff;
      setNotice(
        status === 'ACCEPTED'
          ? `Confirmed ${handoff?.requestCode || ''}! WhatsApp contact details shared cleanly.`
          : 'Request declined.'
      );
      await refreshRequests();
    } catch (err) {
      setError(err.message || 'Could not update request.');
    } finally {
      setActionId(null);
    }
  };

  const filteredBanks = useMemo(() => {
    return bloodBanks.filter((b) => {
      if (bankFilter === '24x7') return /24/i.test(b.serviceTime || '');
      if (bankFilter === 'govt') return /government/i.test(b.category || '');
      if (bankFilter === 'components') return Boolean(b.componentAvailable);
      return true;
    });
  }, [bloodBanks, bankFilter]);

  const pendingIncomingCount = incoming.filter((r) => r.status === 'PENDING').length;

  if (!authenticated) return null;

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: '#FAF9F6', color: '#0F172A' }}>
      <style>{`
        @keyframes bcSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .bc-spin { animation: bcSpin 0.9s linear infinite; }
        .bc-tile { transition: transform 120ms ease, border-color 120ms ease, box-shadow 120ms ease, background-color 120ms ease; }
        .bc-tile:hover { transform: translateY(-1px); box-shadow: 0 4px 12px rgba(15, 23, 42, 0.06); }
        .bc-btn { transition: transform 110ms ease, opacity 110ms ease, background-color 120ms ease; }
        .bc-btn:active { transform: scale(0.985); }
      `}</style>

      <AppHeader title="Blood Connect" subtitle="Blood Banks & Community Donors" activeNav="blood-connect" />

      <main style={{ width: '100%', maxWidth: 1020, margin: '0 auto', padding: '24px 16px 64px', flex: 1 }}>
        {/* Crisp Editorial Banner */}
        <section
          style={{
            background: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderTop: '4px solid #B91C1C',
            borderRadius: 20,
            padding: '20px 22px',
            marginBottom: 18,
            boxShadow: '0 4px 18px rgba(15, 23, 42, 0.04)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, flex: '1 1 320px' }}>
              <div
                style={{
                  width: 50,
                  height: 50,
                  borderRadius: 15,
                  background: '#FEF2F2',
                  border: '1px solid #FECACA',
                  color: '#B91C1C',
                  display: 'grid',
                  placeItems: 'center',
                  flexShrink: 0,
                }}
              >
                <Droplet size={26} strokeWidth={2.3} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h1 style={{ margin: 0, fontSize: 'clamp(22px, 3.2vw, 27px)', fontWeight: 900, letterSpacing: '-0.02em', color: '#0F172A' }}>
                    Blood Connect
                  </h1>
                  <span style={{ fontSize: 11.5, fontWeight: 800, color: '#065F46', background: '#ECFDF5', border: '1px solid #A7F3D0', padding: '3px 9px', borderRadius: 999 }}>
                    {totalDirectoryBanks.toLocaleString()} Blood Banks
                  </span>
                </div>
                <p style={{ margin: '3px 0 0', fontSize: 13.5, color: '#475569' }}>
                  Instant nearby search ({searchCenter?.label || (useGps ? 'Current GPS' : 'Detecting area…')}) across 1 km, 10 km &amp; 100 km.
                </p>
              </div>
            </div>

            <a
              href={WHATSAPP_BLOOD_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="bc-btn"
              style={{
                background: '#16A34A',
                color: '#fff',
                textDecoration: 'none',
                borderRadius: 12,
                padding: '10px 16px',
                fontWeight: 800,
                fontSize: 13.5,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                boxShadow: '0 2px 10px rgba(22, 163, 74, 0.22)',
              }}
            >
              <WhatsAppIcon size={16} color="#ffffff" />
              <span>Use on WhatsApp</span>
            </a>
          </div>
        </section>

        {/* Highlighted WhatsApp Deep-Link Request Card */}
        {selectedRequest && (
          <section
            style={{
              background: '#FFFFFF',
              border: '2px solid #0F766E',
              borderRadius: 18,
              padding: 20,
              marginBottom: 18,
              boxShadow: '0 10px 26px rgba(15, 118, 110, 0.10)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 18, fontWeight: 900, color: '#0F172A' }}>{selectedRequest.requestCode}</span>
                <span style={{ background: '#FEF2F2', color: '#991B1B', border: '1px solid #FECACA', borderRadius: 8, padding: '3px 10px', fontSize: 13, fontWeight: 800 }}>
                  {selectedRequest.bloodGroup} · {selectedRequest.bloodComponent}
                </span>
                <span style={{ ...statusMeta(selectedRequest.status), borderWidth: 1, borderStyle: 'solid', padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 800 }}>
                  {statusMeta(selectedRequest.status).label}
                </span>
              </div>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: '#64748B' }}>
                Donor ID: {selectedRequest.donorCode}
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8, fontSize: 13.5, color: '#334155', marginBottom: 12 }}>
              {selectedRequest.patientLocation && <div><strong>Location:</strong> {selectedRequest.patientLocation}</div>}
              {selectedRequest.urgency && <div><strong>Urgency:</strong> {selectedRequest.urgency}</div>}
              {selectedRequest.distanceKm != null && <div><strong>Distance:</strong> ~{selectedRequest.distanceKm} km</div>}
            </div>

            {selectedRequest.message && (
              <div style={{ padding: '10px 13px', borderRadius: 10, background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: 13.5, marginBottom: 12 }}>
                <strong>Message:</strong> {selectedRequest.message}
              </div>
            )}

            {selectedRequest.status === 'ACCEPTED' && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 12, borderRadius: 12, background: '#ECFDF5', border: '1px solid #A7F3D0' }}>
                <div style={{ fontSize: 14, color: '#065F46', fontWeight: 700 }}>
                  Match Ready · Contact: {selectedRequest.role === 'DONOR' ? selectedRequest.requesterPhone : selectedRequest.donorPhone}
                </div>
                {selectedRequest.counterpartyWhatsappUrl && (
                  <a
                    href={selectedRequest.counterpartyWhatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="bc-btn"
                    style={{ background: '#16A34A', color: '#fff', textDecoration: 'none', borderRadius: 10, padding: '9px 15px', fontWeight: 800, fontSize: 13.5, display: 'inline-flex', alignItems: 'center', gap: 7 }}
                  >
                    <WhatsAppIcon size={15} color="#fff" /> Chat on WhatsApp <ExternalLink size={13} />
                  </a>
                )}
              </div>
            )}

            {selectedRequest.status === 'PENDING' && selectedRequest.role === 'DONOR' && (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={actionId === selectedRequest.requestId}
                  onClick={() => respondToRequest(selectedRequest.requestId, 'ACCEPTED', true)}
                  className="bc-btn"
                  style={{ border: 0, background: '#0F766E', color: '#fff', borderRadius: 10, padding: '10px 18px', fontWeight: 800, fontSize: 14, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 7 }}
                >
                  <CheckCircle2 size={16} /> I accept &amp; share number
                </button>
                <button
                  type="button"
                  disabled={actionId === selectedRequest.requestId}
                  onClick={() => respondToRequest(selectedRequest.requestId, 'DECLINED', false)}
                  className="bc-btn"
                  style={{ border: '1px solid #CBD5E1', background: '#fff', color: '#334155', borderRadius: 10, padding: '10px 15px', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}
                >
                  Decline
                </button>
              </div>
            )}
          </section>
        )}

        {error && (
          <div role="alert" style={{ padding: '11px 14px', borderRadius: 12, background: '#FEF2F2', color: '#991B1B', border: '1px solid #FECACA', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
            <AlertCircle size={17} style={{ flexShrink: 0 }} /> <span>{error}</span>
          </div>
        )}
        {notice && (
          <div role="status" style={{ padding: '11px 14px', borderRadius: 12, background: '#ECFDF5', color: '#065F46', border: '1px solid #A7F3D0', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
            <CheckCircle2 size={17} style={{ flexShrink: 0 }} /> <span>{notice}</span>
          </div>
        )}

        {/* Segmented Workspace Navigation */}
        <div
          role="tablist"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 6,
            padding: 6,
            background: '#E2E8F0',
            borderRadius: 16,
            marginBottom: 18,
          }}
        >
          {[
            { id: 'search', label: 'Find Blood', icon: Search },
            { id: 'donor', label: profile ? `Donor · ${profile.bloodGroup}` : 'Be a Donor', icon: HeartHandshake },
            { id: 'requests', label: `Requests (${pendingIncomingCount + outgoing.length})`, icon: Clock3 },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={active}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className="bc-btn"
                style={{
                  border: 0,
                  background: active ? '#FFFFFF' : 'transparent',
                  color: active ? '#0F172A' : '#475569',
                  borderRadius: 12,
                  padding: '11px 10px',
                  fontWeight: 800,
                  fontSize: 14,
                  cursor: 'pointer',
                  boxShadow: active ? '0 2px 8px rgba(15, 23, 42, 0.08)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                }}
              >
                <Icon size={16} style={{ color: active ? '#B91C1C' : '#64748B' }} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {loading ? (
          <div style={{ background: '#fff', border: '1px solid #E2E8F0', borderRadius: 18, padding: 48, textAlign: 'center' }}>
            <Loader2 size={28} className="bc-spin" style={{ color: '#0F766E' }} />
            <p style={{ margin: '10px 0 0', color: '#475569', fontSize: 14 }}>Detecting location &amp; nearby blood…</p>
          </div>
        ) : (
          <>
            {/* ============================================================== */}
            {/* TAB 1: SEARCH BLOOD                                            */}
            {/* ============================================================== */}
            {activeTab === 'search' && (
              <div style={{ display: 'grid', gap: 18 }}>
                <section
                  style={{
                    background: '#FFFFFF',
                    border: '1px solid #E2E8F0',
                    borderRadius: 20,
                    padding: '20px 22px 22px',
                    boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
                  }}
                >
                  {/* STEP 1: Blood Group */}
                  <div style={{ marginBottom: 18 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 9 }}>
                      <span style={{ fontSize: 13, fontWeight: 800, color: '#0F172A' }}>
                        1. Select Blood Group
                      </span>
                      {GROUP_HINTS[searchGroup] && (
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: '#991B1B', background: '#FEF2F2', padding: '2px 8px', borderRadius: 999 }}>
                          {GROUP_HINTS[searchGroup]}
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                      {BLOOD_GROUPS.map((g) => {
                        const selected = searchGroup === g;
                        return (
                          <button
                            key={g}
                            type="button"
                            onClick={() => pickBloodGroup(g)}
                            className="bc-tile"
                            style={{
                              padding: '11px 6px',
                              borderRadius: 12,
                              border: selected ? '2px solid #B91C1C' : '1px solid #E2E8F0',
                              background: selected ? '#FEF2F2' : '#F8FAFC',
                              color: selected ? '#991B1B' : '#0F172A',
                              fontWeight: 900,
                              fontSize: 16.5,
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 5,
                            }}
                          >
                            <Droplet size={13} fill={selected ? '#B91C1C' : 'none'} style={{ color: selected ? '#B91C1C' : '#94A3B8' }} />
                            <span>{g}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* STEP 2: 1km, 10km, 100km — 0ms instant toggle */}
                  <div style={{ marginBottom: 18 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 9 }}>
                      <span style={{ fontSize: 13, fontWeight: 800, color: '#0F172A' }}>
                        2. Instant Radius Filter
                      </span>
                      {searching && (
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: '#0F766E', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <Loader2 size={12} className="bc-spin" /> Syncing…
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                      {DISTANCES.map((d) => {
                        const selected = radiusKm === d.km;
                        const count = hasSearched ? distanceCounts[d.km] : null;
                        return (
                          <button
                            key={d.km}
                            type="button"
                            onClick={() => pickDistance(d.km)}
                            className="bc-tile"
                            style={{
                              padding: '11px 10px',
                              borderRadius: 14,
                              border: selected ? '2px solid #0F766E' : '1px solid #E2E8F0',
                              background: selected ? '#0F766E' : '#F8FAFC',
                              color: selected ? '#fff' : '#0F172A',
                              cursor: 'pointer',
                              textAlign: 'center',
                            }}
                          >
                            <div style={{ fontSize: 17, fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>{d.label}</div>
                            <div style={{ fontSize: 11, opacity: selected ? 0.92 : 0.72, marginTop: 2, fontWeight: 700 }}>
                              {count !== null ? `${count} matches` : d.sub}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* STEP 3: City/PIN + GPS + Component */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14, marginBottom: 18 }}>
                    <div>
                      <label htmlFor="bc-city-pin" style={{ display: 'block', fontSize: 13, fontWeight: 800, color: '#0F172A', marginBottom: 7 }}>
                        3. Location (GPS or City / PIN)
                      </label>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          runSearch();
                        }}
                        style={{ display: 'flex', gap: 8 }}
                      >
                        <input
                          id="bc-city-pin"
                          type="text"
                          placeholder="e.g. Mumbai, Pune, 400001"
                          value={cityOrPincode}
                          onChange={(e) => {
                            setCityOrPincode(e.target.value);
                            setUseGps(false);
                          }}
                          style={{
                            flex: 1,
                            padding: '10px 12px',
                            borderRadius: 11,
                            border: '1px solid #CBD5E1',
                            fontSize: 14,
                            background: '#fff',
                          }}
                        />
                        <button
                          type="button"
                          onClick={handleUseGps}
                          disabled={locating}
                          className="bc-btn"
                          style={{
                            border: useGps ? '2px solid #0F766E' : '1px solid #CBD5E1',
                            background: useGps ? '#ECFDF5' : '#fff',
                            color: '#0F766E',
                            borderRadius: 11,
                            padding: '0 13px',
                            fontWeight: 800,
                            fontSize: 13,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            flexShrink: 0,
                          }}
                        >
                          {locating ? <Loader2 size={14} className="bc-spin" /> : <MapPin size={14} />}
                          <span>GPS</span>
                        </button>
                      </form>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                        {QUICK_CITIES.map((city) => {
                          const active = cityOrPincode.toLowerCase() === city.toLowerCase();
                          return (
                            <button
                              key={city}
                              type="button"
                              onClick={() => pickCityPreset(city)}
                              style={{
                                border: active ? '1px solid #0F766E' : '1px solid #E2E8F0',
                                background: active ? '#ECFDF5' : '#F8FAFC',
                                color: active ? '#065F46' : '#475569',
                                borderRadius: 999,
                                padding: '4px 10px',
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              {city}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div style={{ fontSize: 13, fontWeight: 800, color: '#0F172A', marginBottom: 7 }}>
                        Blood Component
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 7 }}>
                        {COMPONENTS.map((comp) => {
                          const active = component === comp;
                          return (
                            <button
                              key={comp}
                              type="button"
                              onClick={() => pickComponent(comp)}
                              style={{
                                border: active ? '2px solid #0F766E' : '1px solid #E2E8F0',
                                background: active ? '#ECFDF5' : '#F8FAFC',
                                color: active ? '#065F46' : '#334155',
                                borderRadius: 10,
                                padding: '9px 10px',
                                fontSize: 13,
                                fontWeight: 700,
                                cursor: 'pointer',
                              }}
                            >
                              {comp}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Primary Action Pair */}
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      disabled={searching}
                      onClick={async () => {
                        setResultMode('banks');
                        await runSearch();
                      }}
                      className="bc-btn"
                      style={{
                        flex: '1 1 220px',
                        border: 0,
                        borderRadius: 13,
                        background: '#0F766E',
                        color: '#fff',
                        padding: '13px 18px',
                        fontWeight: 800,
                        fontSize: 15,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        boxShadow: '0 4px 14px rgba(15, 118, 110, 0.22)',
                      }}
                    >
                      <Search size={17} />
                      <span>Show Blood Banks ({bloodBanks.length})</span>
                    </button>

                    <button
                      type="button"
                      disabled={searching}
                      onClick={() => {
                        setResultMode('people');
                        if (!hasSearched || (!useGps && cityOrPincode.trim() !== fetchedCityRef.current)) {
                          runSearch();
                        }
                      }}
                      className="bc-btn"
                      style={{
                        flex: '1 1 220px',
                        border: '2px solid #B91C1C',
                        borderRadius: 13,
                        background: '#FEF2F2',
                        color: '#991B1B',
                        padding: '13px 18px',
                        fontWeight: 800,
                        fontSize: 15,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                      }}
                    >
                      <Users size={17} />
                      <span>Search Blood by People ({localDonors.length})</span>
                    </button>
                  </div>
                </section>

                {/* RESULTS PANEL */}
                {hasSearched && (
                  <section
                    style={{
                      background: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: 20,
                      padding: 20,
                      boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, paddingBottom: 14, borderBottom: '1px solid #F1F5F9', marginBottom: 16 }}>
                      <div>
                        <div style={{ fontSize: 15.5, fontWeight: 800, color: '#0F172A' }}>
                          {searchGroup} ({component}) · Nearest within {radiusKm} km
                        </div>
                        <div style={{ fontSize: 12.5, color: '#64748B', marginTop: 2 }}>
                          Location: <strong>{searchCenter?.label || 'Selected Location'}</strong>
                        </div>
                      </div>

                      <div style={{ display: 'inline-flex', padding: 4, background: '#F1F5F9', borderRadius: 12, gap: 4 }}>
                        <button
                          type="button"
                          onClick={() => setResultMode('banks')}
                          style={{
                            border: 0,
                            background: resultMode === 'banks' ? '#0F766E' : 'transparent',
                            color: resultMode === 'banks' ? '#fff' : '#334155',
                            borderRadius: 9,
                            padding: '8px 13px',
                            fontWeight: 800,
                            fontSize: 13,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <Building2 size={14} /> Blood Banks ({bloodBanks.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setResultMode('people')}
                          style={{
                            border: 0,
                            background: resultMode === 'people' ? '#B91C1C' : 'transparent',
                            color: resultMode === 'people' ? '#fff' : '#334155',
                            borderRadius: 9,
                            padding: '8px 13px',
                            fontWeight: 800,
                            fontSize: 13,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <Users size={14} /> People ({localDonors.length})
                        </button>
                      </div>
                    </div>

                    {/* BLOOD BANKS TAB */}
                    {resultMode === 'banks' && (
                      <div style={{ display: 'grid', gap: 12 }}>
                        {bloodBanks.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 2 }}>
                            {[
                              { id: 'all', label: `All (${bloodBanks.length})` },
                              { id: '24x7', label: '24×7 Open' },
                              { id: 'govt', label: 'Government' },
                              { id: 'components', label: 'Components Ready' },
                            ].map((f) => (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => setBankFilter(f.id)}
                                style={{
                                  border: bankFilter === f.id ? '1px solid #0F766E' : '1px solid #E2E8F0',
                                  background: bankFilter === f.id ? '#ECFDF5' : '#fff',
                                  color: bankFilter === f.id ? '#065F46' : '#475569',
                                  borderRadius: 999,
                                  padding: '5px 12px',
                                  fontSize: 12,
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>
                        )}

                        {filteredBanks.length === 0 ? (
                          <div style={{ padding: 24, borderRadius: 14, background: '#F8FAFC', border: '1px dashed #CBD5E1', textAlign: 'center' }}>
                            <p style={{ margin: '0 0 12px', fontSize: 14, color: '#475569' }}>
                              {bloodBanks.length === 0
                                ? `No blood banks found within ${radiusKm} km of ${searchCenter?.label || 'this location'}.`
                                : 'No blood banks match the selected filter.'}
                            </p>
                            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                              {bankFilter !== 'all' && (
                                <button type="button" onClick={() => setBankFilter('all')} style={{ border: '1px solid #CBD5E1', background: '#fff', borderRadius: 10, padding: '8px 14px', fontWeight: 700, cursor: 'pointer' }}>
                                  Show All ({bloodBanks.length})
                                </button>
                              )}
                              {radiusKm < 10 && (
                                <button type="button" onClick={() => pickDistance(10)} style={{ border: 0, background: '#0F766E', color: '#fff', borderRadius: 10, padding: '9px 16px', fontWeight: 800, cursor: 'pointer' }}>
                                  Instant 10 km ({distanceCounts[10] ?? 0})
                                </button>
                              )}
                              {radiusKm < 100 && (
                                <button type="button" onClick={() => pickDistance(100)} style={{ border: 0, background: '#0F766E', color: '#fff', borderRadius: 10, padding: '9px 16px', fontWeight: 800, cursor: 'pointer' }}>
                                  Instant 100 km ({distanceCounts[100] ?? 0})
                                </button>
                              )}
                              <button type="button" onClick={() => setResultMode('people')} style={{ border: '1px solid #B91C1C', background: '#FEF2F2', color: '#991B1B', borderRadius: 10, padding: '9px 16px', fontWeight: 800, cursor: 'pointer' }}>
                                Ask People Instead
                              </button>
                            </div>
                          </div>
                        ) : (
                          filteredBanks.map((bank) => {
                            const callLink = telHref(bank.phone || bank.helpline);
                            return (
                              <div
                                key={bank.id}
                                className="bc-tile"
                                style={{
                                  border: '1px solid #E2E8F0',
                                  borderRadius: 15,
                                  padding: 15,
                                  background: '#fff',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  flexWrap: 'wrap',
                                  gap: 14,
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, flex: '1 1 280px' }}>
                                  <div
                                    style={{
                                      minWidth: 64,
                                      padding: '8px 6px',
                                      borderRadius: 12,
                                      background: '#ECFDF5',
                                      border: '1px solid #A7F3D0',
                                      textAlign: 'center',
                                      flexShrink: 0,
                                    }}
                                  >
                                    <div style={{ fontSize: 16, fontWeight: 900, color: '#065F46', fontVariantNumeric: 'tabular-nums' }}>
                                      {bank.distanceKm != null ? bank.distanceKm : '—'}
                                    </div>
                                    <div style={{ fontSize: 10.5, fontWeight: 700, color: '#047857' }}>km</div>
                                  </div>

                                  <div>
                                    <div style={{ fontWeight: 800, fontSize: 15.5, color: '#0F172A' }}>{bank.name}</div>
                                    <div style={{ fontSize: 12.5, color: '#475569', marginTop: 2 }}>
                                      {[bank.city, bank.district, bank.pincode].filter(Boolean).join(', ')}
                                    </div>
                                    {bank.address && (
                                      <div style={{ fontSize: 12, color: '#64748B', marginTop: 3, lineHeight: 1.4 }}>
                                        {bank.address}
                                      </div>
                                    )}
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                                      <span style={{ fontSize: 11, fontWeight: 700, background: '#F1F5F9', color: '#334155', padding: '3px 8px', borderRadius: 999 }}>
                                        {bank.category}
                                      </span>
                                      {bank.serviceTime && (
                                        <span style={{ fontSize: 11, fontWeight: 700, background: '#EFF6FF', color: '#1D4ED8', padding: '3px 8px', borderRadius: 999 }}>
                                          {bank.serviceTime}
                                        </span>
                                      )}
                                      {bank.componentAvailable && (
                                        <span style={{ fontSize: 11, fontWeight: 700, background: '#FFFBEB', color: '#92400E', padding: '3px 8px', borderRadius: 999 }}>
                                          Components Ready
                                        </span>
                                      )}
                                      {bank.apheresis && (
                                        <span style={{ fontSize: 11, fontWeight: 700, background: '#F5F3FF', color: '#5B21B6', padding: '3px 8px', borderRadius: 999 }}>
                                          Apheresis
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                  {callLink && (
                                    <a
                                      href={callLink}
                                      className="bc-btn"
                                      style={{ background: '#0F766E', color: '#fff', textDecoration: 'none', borderRadius: 10, padding: '9px 14px', fontWeight: 800, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                                    >
                                      <Phone size={14} /> Call
                                    </a>
                                  )}
                                  <a
                                    href={mapsHref(bank)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="bc-btn"
                                    style={{ border: '1px solid #CBD5E1', background: '#fff', color: '#0F172A', textDecoration: 'none', borderRadius: 10, padding: '9px 13px', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                  >
                                    <Navigation size={14} /> Map
                                  </a>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}

                    {/* PEOPLE / COMMUNITY DONORS TAB */}
                    {resultMode === 'people' && (
                      <div style={{ display: 'grid', gap: 16 }}>
                        <div style={{ border: '1px solid #FECACA', background: 'linear-gradient(180deg, #FFF5F5 0%, #FFFFFF 100%)', borderRadius: 16, padding: 16 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                            <span style={{ fontWeight: 800, fontSize: 15, color: '#991B1B', display: 'flex', alignItems: 'center', gap: 7 }}>
                              <MessageSquare size={17} /> Send Request Message on WhatsApp
                            </span>
                            <span style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>
                              {localDonors.length} registered {searchGroup} {localDonors.length === 1 ? 'person' : 'people'} within {radiusKm} km
                            </span>
                          </div>

                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                            {QUICK_MESSAGES.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setRequestMessage(preset)}
                                style={{
                                  border: '1px solid #FECACA',
                                  background: requestMessage === preset ? '#FEE2E2' : '#fff',
                                  color: '#991B1B',
                                  borderRadius: 999,
                                  padding: '4px 10px',
                                  fontSize: 11.5,
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                + {preset}
                              </button>
                            ))}
                          </div>

                          <textarea
                            rows={2}
                            placeholder={`Need ${searchGroup} (${component}) near ${searchCenter?.label || 'hospital'}. Tap "I accept" on WhatsApp if available.`}
                            value={requestMessage}
                            onChange={(e) => setRequestMessage(e.target.value)}
                            style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: '1px solid #CBD5E1', fontSize: 13.5, boxSizing: 'border-box', marginBottom: 10 }}
                          />

                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                              <select
                                value={urgency}
                                onChange={(e) => setUrgency(e.target.value)}
                                style={{ padding: '7px 10px', borderRadius: 9, border: '1px solid #CBD5E1', fontSize: 13, fontWeight: 700, background: '#fff' }}
                              >
                                <option value="URGENT">Urgent</option>
                                <option value="CRITICAL">Critical</option>
                                <option value="NORMAL">Standard</option>
                              </select>
                              <label style={{ fontSize: 12.5, color: '#334155', display: 'flex', alignItems: 'center', gap: 6 }}>
                                <input type="checkbox" checked={shareRequesterContact} onChange={(e) => setShareRequesterContact(e.target.checked)} />
                                Auto-share my number when accepted
                              </label>
                            </div>

                            <button
                              type="button"
                              disabled={notifying || localDonors.length === 0}
                              onClick={handleNotifyPeople}
                              className="bc-btn"
                              style={{
                                border: 0,
                                borderRadius: 11,
                                background: localDonors.length === 0 ? '#CBD5E1' : '#B91C1C',
                                color: '#fff',
                                padding: '10px 18px',
                                fontWeight: 800,
                                fontSize: 14,
                                cursor: localDonors.length === 0 ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 7,
                              }}
                            >
                              {notifying ? <Loader2 size={15} className="bc-spin" /> : <Send size={15} />}
                              Send Request Message ({localDonors.length})
                            </button>
                          </div>
                        </div>

                        {localDonors.length === 0 ? (
                          <div style={{ padding: 22, borderRadius: 14, background: '#F8FAFC', border: '1px dashed #CBD5E1', textAlign: 'center' }}>
                            <p style={{ margin: '0 0 12px', color: '#475569', fontSize: 14 }}>
                              No registered people with <strong>{searchGroup}</strong> active within <strong>{radiusKm} km</strong>.
                            </p>
                            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                              {radiusKm < 10 && (
                                <button type="button" onClick={() => pickDistance(10)} style={{ border: 0, background: '#B91C1C', color: '#fff', borderRadius: 10, padding: '9px 15px', fontWeight: 800, cursor: 'pointer' }}>
                                  Instant 10 km
                                </button>
                              )}
                              {radiusKm < 100 && (
                                <button type="button" onClick={() => pickDistance(100)} style={{ border: 0, background: '#B91C1C', color: '#fff', borderRadius: 10, padding: '9px 15px', fontWeight: 800, cursor: 'pointer' }}>
                                  Instant 100 km
                                </button>
                              )}
                              <button type="button" onClick={() => setResultMode('banks')} style={{ border: '1px solid #0F766E', background: '#ECFDF5', color: '#065F46', borderRadius: 10, padding: '9px 15px', fontWeight: 800, cursor: 'pointer' }}>
                                View Blood Banks ({bloodBanks.length})
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div style={{ display: 'grid', gap: 10 }}>
                            {localDonors.map((d) => (
                              <div key={d.donorId} className="bc-tile" style={{ border: '1px solid #E2E8F0', borderRadius: 14, padding: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                  <div style={{ minWidth: 56, padding: '7px 6px', borderRadius: 10, background: '#FEF2F2', border: '1px solid #FECACA', textAlign: 'center' }}>
                                    <div style={{ fontSize: 15, fontWeight: 900, color: '#991B1B', fontVariantNumeric: 'tabular-nums' }}>{d.distanceKm}</div>
                                    <div style={{ fontSize: 10, fontWeight: 700, color: '#B91C1C' }}>km</div>
                                  </div>
                                  <div>
                                    <div style={{ fontWeight: 800, color: '#0F172A', fontSize: 14.5 }}>
                                      {d.donorCode || `BC-DON-${d.donorId}`} · {d.bloodGroup}
                                    </div>
                                    <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
                                      {d.donorName ? `${d.donorName} · ` : ''}{d.city ? `${d.city} · ` : ''}Active {dateLabel(d.lastConfirmedAt)}
                                    </div>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={actionId === d.donorId}
                                  onClick={() => sendDirectToPerson(d.donorId)}
                                  className="bc-btn"
                                  style={{ border: '1px solid #B91C1C', background: '#fff', color: '#B91C1C', borderRadius: 10, padding: '8px 14px', fontWeight: 800, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                                >
                                  {actionId === d.donorId ? <Loader2 size={14} className="bc-spin" /> : <Send size={14} />}
                                  <span>Ask This Person</span>
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Live Replies & Progress Tracker */}
                        {(notifiedList.length > 0 || outgoing.length > 0) && (
                          <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: 16 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <strong style={{ fontSize: 15, color: '#0F172A' }}>Live Replies &amp; Contacts</strong>
                                {outgoing.some((r) => r.status === 'PENDING') && (
                                  <span style={{ fontSize: 11, fontWeight: 700, color: '#0F766E', background: '#ECFDF5', padding: '2px 8px', borderRadius: 999 }}>
                                    Auto-updating
                                  </span>
                                )}
                              </div>
                              <button type="button" onClick={refreshRequests} style={{ border: '1px solid #CBD5E1', background: '#fff', borderRadius: 9, padding: '6px 11px', fontSize: 12, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                <RefreshCw size={12} /> Refresh
                              </button>
                            </div>

                            <div style={{ display: 'grid', gap: 10 }}>
                              {outgoing.slice(0, 8).map((req) => {
                                const meta = statusMeta(req.status);
                                const isAccepted = req.status === 'ACCEPTED';
                                return (
                                  <div key={req.requestId} style={{ border: isAccepted ? '1.5px solid #86EFAC' : '1px solid #E2E8F0', background: isAccepted ? '#F0FDF4' : '#fff', borderRadius: 13, padding: 13 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                                      <div>
                                        <span style={{ fontWeight: 800, fontSize: 14, color: '#0F172A' }}>{req.requestCode}</span>
                                        <span style={{ fontSize: 12.5, color: '#64748B', marginLeft: 8 }}>
                                          {req.donorCode}{req.donorName ? ` (${req.donorName})` : ''}
                                        </span>
                                      </div>
                                      <span style={{ background: meta.bg, color: meta.color, border: `1px solid ${meta.border}`, padding: '2px 9px', borderRadius: 999, fontSize: 11.5, fontWeight: 800 }}>
                                        {meta.label}
                                      </span>
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: '#64748B', marginTop: 8, flexWrap: 'wrap' }}>
                                      <span style={{ color: '#065F46' }}><Check size={12} style={{ verticalAlign: 'middle' }} /> Alert Sent</span>
                                      <ArrowRight size={11} />
                                      <span style={{ color: req.status === 'PENDING' ? '#D97706' : (isAccepted ? '#065F46' : '#991B1B') }}>
                                        {req.status === 'PENDING' ? 'Donor Reading Link…' : (isAccepted ? 'Replied I accept' : 'Declined')}
                                      </span>
                                      {isAccepted && (
                                        <>
                                          <ArrowRight size={11} />
                                          <span style={{ color: '#065F46' }}>Contact Connected</span>
                                        </>
                                      )}
                                    </div>

                                    {req.donorPhone && (
                                      <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, background: '#fff', border: '1px solid #A7F3D0', padding: '8px 11px', borderRadius: 10 }}>
                                        <span style={{ fontSize: 13.5, fontWeight: 800, color: '#065F46' }}>
                                          <Phone size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} /> {req.donorPhone}
                                        </span>
                                        {req.whatsappUrl && (
                                          <a href={req.whatsappUrl} target="_blank" rel="noopener noreferrer" style={{ background: '#16A34A', color: '#fff', textDecoration: 'none', padding: '6px 12px', borderRadius: 8, fontWeight: 800, fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                            <WhatsAppIcon size={14} color="#fff" /> Chat on WhatsApp
                                          </a>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}

            {/* ============================================================== */}
            {/* TAB 2: BE A DONOR                                              */}
            {/* ============================================================== */}
            {activeTab === 'donor' && (
              <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 20, padding: 22, boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)' }}>
                <div style={{ marginBottom: 16 }}>
                  <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900, color: '#0F172A' }}>Be a Blood Donor</h2>
                  <p style={{ margin: '4px 0 0', fontSize: 13.5, color: '#64748B' }}>
                    One-time setup using your OTP account. When someone nearby needs your group, reply <strong>I accept</strong> on WhatsApp to connect.
                  </p>
                </div>

                {profile && (
                  <div style={{ border: '1px solid #A7F3D0', background: 'linear-gradient(135deg, #ECFDF5 0%, #FFFFFF 100%)', borderRadius: 16, padding: 18, marginBottom: 20 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                      <div>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 800, color: '#065F46', marginBottom: 4 }}>
                          <Sparkles size={14} /> REGISTERED DONOR CARD
                        </div>
                        <div style={{ fontSize: 20, fontWeight: 900, color: '#0F172A' }}>
                          {profile.donorCode} · {profile.bloodGroup}
                        </div>
                        <div style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>
                          {profile.donorName || 'Verified Member'}{profile.city ? ` · ${profile.city}` : ''} · <strong>{profile.availabilityStatus}</strong>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button type="button" disabled={saving} onClick={changeAvailability} className="bc-btn" style={{ border: 0, background: '#0F766E', color: '#fff', borderRadius: 10, padding: '10px 15px', fontWeight: 800, fontSize: 13.5, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Activity size={15} /> {profile.availabilityStatus === 'AVAILABLE' ? 'Pause availability' : 'Make available'}
                        </button>
                        <button type="button" disabled={saving} onClick={withdrawDonor} style={{ border: '1px solid #FECACA', background: '#fff', color: '#991B1B', borderRadius: 10, padding: '10px 13px', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                          Withdraw
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <form onSubmit={registerDonor} style={{ display: 'grid', gap: 14 }}>
                  <div>
                    <label style={{ display: 'block', fontSize: 13, fontWeight: 800, marginBottom: 8 }}>Blood Group</label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                      {BLOOD_GROUPS.map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setDonorGroup(g)}
                          className="bc-tile"
                          style={{
                            padding: '10px 6px',
                            borderRadius: 11,
                            border: donorGroup === g ? '2px solid #0F766E' : '1px solid #E2E8F0',
                            background: donorGroup === g ? '#ECFDF5' : '#F8FAFC',
                            color: donorGroup === g ? '#065F46' : '#0F172A',
                            fontWeight: 800,
                            fontSize: 15,
                            cursor: 'pointer',
                          }}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                    <div>
                      <label style={{ display: 'block', fontSize: 12.5, fontWeight: 800, marginBottom: 5 }}>Your Name</label>
                      <input type="text" placeholder="Full Name" value={donorName} onChange={(e) => setDonorName(e.target.value)} style={{ width: '100%', padding: '11px 12px', borderRadius: 10, border: '1px solid #CBD5E1', fontSize: 14, boxSizing: 'border-box' }} />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: 12.5, fontWeight: 800, marginBottom: 5 }}>City / Locality</label>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input type="text" placeholder="e.g. Thane, Pune" value={donorCity} onChange={(e) => setDonorCity(e.target.value)} style={{ flex: 1, padding: '11px 12px', borderRadius: 10, border: '1px solid #CBD5E1', fontSize: 14, boxSizing: 'border-box' }} />
                        <button type="button" onClick={handleUseGps} style={{ border: '1px solid #CBD5E1', background: '#fff', color: '#0F766E', borderRadius: 10, padding: '0 13px', fontWeight: 800, cursor: 'pointer' }}>GPS</button>
                      </div>
                    </div>
                  </div>

                  {!profile && (
                    <div style={{ display: 'grid', gap: 8, background: '#F8FAFC', padding: 13, borderRadius: 12, border: '1px solid #E2E8F0' }}>
                      <label style={{ display: 'flex', gap: 8, fontSize: 12.5, color: '#334155' }}>
                        <input type="checkbox" checked={allowRequests} onChange={(e) => setAllowRequests(e.target.checked)} />
                        <span>Send me nearby blood alerts on WhatsApp &amp; portal. My number is shared only if I reply <strong>I accept</strong>.</span>
                      </label>
                      <label style={{ display: 'flex', gap: 8, fontSize: 12.5, color: '#334155' }}>
                        <input type="checkbox" checked={allowLocation} onChange={(e) => setAllowLocation(e.target.checked)} />
                        <span>Store my approximate city/area (~100m rounded) for nearby matching.</span>
                      </label>
                    </div>
                  )}

                  <button type="submit" disabled={saving} className="bc-btn" style={{ border: 0, background: '#0F766E', color: '#fff', borderRadius: 12, padding: '13px 18px', fontWeight: 800, fontSize: 15, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                    {saving ? <Loader2 size={16} className="bc-spin" /> : <ShieldCheck size={16} />}
                    <span>{profile ? 'Save Donor Profile' : 'Register as Blood Donor'}</span>
                  </button>
                </form>
              </section>
            )}

            {/* ============================================================== */}
            {/* TAB 3: REQUESTS INBOX                                          */}
            {/* ============================================================== */}
            {activeTab === 'requests' && (
              <section style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 20, padding: 22, boxShadow: '0 4px 16px rgba(15, 23, 42, 0.04)', display: 'grid', gap: 18 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <h2 style={{ margin: 0, fontSize: 19, fontWeight: 900, color: '#0F172A' }}>Requests &amp; Confirmed Contacts</h2>
                  <button type="button" onClick={refreshRequests} style={{ border: '1px solid #CBD5E1', background: '#fff', borderRadius: 9, padding: '7px 12px', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <RefreshCw size={13} /> Refresh
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 16 }}>
                  <div>
                    <h3 style={{ fontSize: 14.5, margin: '0 0 10px', color: '#0F172A' }}>Incoming (Sent to me)</h3>
                    {incoming.length === 0 ? (
                      <div style={{ padding: 18, borderRadius: 12, background: '#F8FAFC', color: '#64748B', fontSize: 13 }}>No incoming blood requests yet.</div>
                    ) : (
                      <div style={{ display: 'grid', gap: 10 }}>
                        {incoming.map((req) => {
                          const meta = statusMeta(req.status);
                          return (
                            <div key={req.requestId} style={{ border: '1px solid #E2E8F0', borderRadius: 13, padding: 13 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                                <strong style={{ fontSize: 14 }}>{req.requestCode} · {req.bloodGroup}</strong>
                                <span style={{ background: meta.bg, color: meta.color, border: `1px solid ${meta.border}`, padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 800 }}>
                                  {meta.label}
                                </span>
                              </div>
                              <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 3 }}>{dateLabel(req.createdAt)}{req.distanceKm != null ? ` · ~${req.distanceKm} km` : ''}</div>
                              {req.message && <div style={{ fontSize: 12.5, color: '#334155', marginTop: 6 }}>{req.message}</div>}
                              {req.requesterPhone && <div style={{ fontSize: 13, color: '#065F46', fontWeight: 800, marginTop: 6 }}>Phone: {req.requesterPhone}</div>}
                              {req.status === 'PENDING' ? (
                                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                                  <button type="button" disabled={actionId === req.requestId} onClick={() => respondToRequest(req.requestId, 'ACCEPTED', true)} style={{ border: 0, background: '#0F766E', color: '#fff', borderRadius: 9, padding: '8px 13px', fontWeight: 800, fontSize: 13, cursor: 'pointer' }}>I accept</button>
                                  <button type="button" disabled={actionId === req.requestId} onClick={() => respondToRequest(req.requestId, 'DECLINED', false)} style={{ border: '1px solid #CBD5E1', background: '#fff', borderRadius: 9, padding: '8px 13px', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Decline</button>
                                </div>
                              ) : req.whatsappUrl && (
                                <a href={req.whatsappUrl} target="_blank" rel="noopener noreferrer" style={{ marginTop: 9, background: '#16A34A', color: '#fff', textDecoration: 'none', borderRadius: 9, padding: '7px 12px', fontSize: 12.5, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                  <WhatsAppIcon size={13} color="#fff" /> Chat on WhatsApp
                                </a>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 style={{ fontSize: 14.5, margin: '0 0 10px', color: '#0F172A' }}>Outgoing (Sent by me)</h3>
                    {outgoing.length === 0 ? (
                      <div style={{ padding: 18, borderRadius: 12, background: '#F8FAFC', color: '#64748B', fontSize: 13 }}>You haven&apos;t sent any blood requests yet.</div>
                    ) : (
                      <div style={{ display: 'grid', gap: 10 }}>
                        {outgoing.map((req) => {
                          const meta = statusMeta(req.status);
                          return (
                            <div key={req.requestId} style={{ border: '1px solid #E2E8F0', borderRadius: 13, padding: 13 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                                <strong style={{ fontSize: 14 }}>{req.requestCode} · {req.donorCode}</strong>
                                <span style={{ background: meta.bg, color: meta.color, border: `1px solid ${meta.border}`, padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 800 }}>
                                  {meta.label}
                                </span>
                              </div>
                              <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 3 }}>{req.bloodGroup} · {req.bloodComponent}</div>
                              {req.message && <div style={{ fontSize: 12.5, color: '#334155', marginTop: 6 }}>{req.message}</div>}
                              {req.donorPhone && (
                                <div style={{ marginTop: 9, display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#ECFDF5', border: '1px solid #A7F3D0', padding: '8px 10px', borderRadius: 10 }}>
                                  <strong style={{ fontSize: 13, color: '#065F46' }}>{req.donorPhone}</strong>
                                  {req.whatsappUrl && (
                                    <a href={req.whatsappUrl} target="_blank" rel="noopener noreferrer" style={{ background: '#16A34A', color: '#fff', textDecoration: 'none', borderRadius: 8, padding: '6px 10px', fontSize: 12, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                      <WhatsAppIcon size={13} color="#fff" /> Chat
                                    </a>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}
          </>
        )}
      </main>
      <AyushmanFooter />
    </div>
  );
}
