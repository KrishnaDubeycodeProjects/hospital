import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock3,
  Droplet,
  ExternalLink,
  HeartHandshake,
  Loader2,
  MapPin,
  MessageSquare,
  Phone,
  RefreshCw,
  Send,
  ShieldCheck,
  Users,
} from 'lucide-react';
import AppHeader from '../components/AppHeader';
import AyushmanFooter from '../components/AyushmanFooter';
import { WhatsAppIcon } from '../components/Icons';
import { bloodConnectApi } from '../api/client';
import { useAuth, useLinkToken } from '../context/AuthContext';

const WHATSAPP_BLOOD_URL = 'https://wa.me/919120123877?text=blood';
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const COMPONENTS = [
  { value: 'Whole Blood', label: 'Whole blood' },
  { value: 'PRBC', label: 'Packed red blood cells (PRBC)' },
  { value: 'Platelets', label: 'Platelets' },
  { value: 'Plasma', label: 'Plasma' },
  { value: 'WBC', label: 'White blood cells (WBC)' },
  { value: 'Cryoprecipitate', label: 'Cryoprecipitate' },
];
const URGENCY_OPTIONS = [
  { value: 'NORMAL', label: 'Standard / Scheduled' },
  { value: 'URGENT', label: 'Urgent (Today)' },
  { value: 'CRITICAL', label: 'Critical / Emergency' },
];

const cardStyle = {
  background: '#fff',
  border: '1px solid #E2E8F0',
  borderRadius: 18,
  padding: '22px',
  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.04)',
};
const fieldStyle = {
  width: '100%',
  padding: '11px 12px',
  borderRadius: 10,
  border: '1px solid #CBD5E1',
  background: '#fff',
  color: '#0F172A',
  fontSize: 14,
  boxSizing: 'border-box',
};
const primaryButton = {
  border: 0,
  borderRadius: 10,
  background: '#0F766E',
  color: '#fff',
  padding: '11px 16px',
  fontWeight: 800,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  textDecoration: 'none',
};
const whatsappButton = {
  ...primaryButton,
  background: '#16A34A',
};
const urgentButton = {
  ...primaryButton,
  background: '#B91C1C',
};
const secondaryButton = {
  border: '1px solid #CBD5E1',
  borderRadius: 10,
  background: '#fff',
  color: '#0F172A',
  padding: '10px 14px',
  fontWeight: 700,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  textDecoration: 'none',
};

function dateLabel(value) {
  if (!value) return 'Recently updated';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Recently updated' : date.toLocaleString();
}

function statusPillStyle(status) {
  if (status === 'ACCEPTED') {
    return { background: '#DCFCE7', color: '#166534', border: '1px solid #86EFAC' };
  }
  if (status === 'DECLINED') {
    return { background: '#FEE2E2', color: '#991B1B', border: '1px solid #FECACA' };
  }
  return { background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A' };
}

function extractBankCards(catalog) {
  if (!catalog) return [];
  let entries = [];
  if (Array.isArray(catalog)) entries = catalog;
  else if (Array.isArray(catalog.providers)) entries = catalog.providers;
  else if (Array.isArray(catalog.items)) entries = catalog.items;
  else if (Array.isArray(catalog.results)) entries = catalog.results;
  else if (Array.isArray(catalog.catalog)) entries = catalog.catalog;

  return entries.map((entry, index) => {
    const descriptor = entry?.descriptor || {};
    const location = entry?.locations?.[0] || entry?.location || {};
    const address = location?.address || location;
    const items = Array.isArray(entry?.items) ? entry.items : [];
    const componentNames = items
      .map((item) => item?.descriptor?.name || item?.name || item?.id)
      .filter(Boolean);
    return {
      id: entry?.id || entry?.provider_id || String(index),
      name: descriptor?.name || entry?.name || entry?.provider_name || 'Blood bank',
      address: [address?.locality, address?.city, address?.state, address?.pincode]
        .filter(Boolean)
        .join(', '),
      components: componentNames,
    };
  });
}

function SectionTitle({ icon: Icon, title, subtitle }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 18 }}>
      <span style={{ width: 42, height: 42, borderRadius: 12, display: 'grid', placeItems: 'center', background: '#ECFDF5', color: '#047857', flexShrink: 0 }}>
        <Icon size={21} />
      </span>
      <div>
        <h2 style={{ fontSize: 19, color: '#0F172A', margin: '0 0 3px' }}>{title}</h2>
        <p style={{ fontSize: 13, color: '#64748B', margin: 0 }}>{subtitle}</p>
      </div>
    </div>
  );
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

  const [coords, setCoords] = useState(() => {
    const lat = Number(initialLat);
    const lon = Number(initialLon);
    if (initialLat && initialLon && Number.isFinite(lat) && Number.isFinite(lon)) {
      return { latitude: Number(lat.toFixed(3)), longitude: Number(lon.toFixed(3)) };
    }
    return null;
  });
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const [prefill, setPrefill] = useState(null);
  const [profile, setProfile] = useState(null);
  const [donorName, setDonorName] = useState('');
  const [donorCity, setDonorCity] = useState('');
  const [incoming, setIncoming] = useState([]);
  const [outgoing, setOutgoing] = useState([]);
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [donorGroup, setDonorGroup] = useState(BLOOD_GROUPS.includes(initialBloodGroup) ? initialBloodGroup : 'O+');
  const [allowRequests, setAllowRequests] = useState(true);
  const [allowLocation, setAllowLocation] = useState(true);
  const [searchGroup, setSearchGroup] = useState(BLOOD_GROUPS.includes(initialBloodGroup) ? initialBloodGroup : 'O+');
  const [component, setComponent] = useState(initialComponent || 'Whole Blood');
  const [radiusKm, setRadiusKm] = useState('25');
  const [urgency, setUrgency] = useState('URGENT');
  const [patientLocation, setPatientLocation] = useState('');
  const [requestMessage, setRequestMessage] = useState('');
  const [shareRequesterContact, setShareRequesterContact] = useState(true);
  const [localDonors, setLocalDonors] = useState([]);
  const [notifiedList, setNotifiedList] = useState([]);
  const [uhi, setUhi] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [notifyingNearest, setNotifyingNearest] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionId, setActionId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const authenticated = Boolean(patient);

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

  const loadPage = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [prefillData, donorProfile] = await Promise.all([
        bloodConnectApi.prefill().catch(() => null),
        bloodConnectApi.me().catch(() => null),
        refreshRequests(),
      ]);
      if (prefillData) {
        setPrefill(prefillData);
        setDonorName((prev) => prev || prefillData.name || '');
        setDonorCity((prev) => prev || prefillData.city || '');
        setPatientLocation((prev) => prev || prefillData.city || '');
        if (!coords && prefillData.defaultLatitude != null && prefillData.defaultLongitude != null) {
          setCoords({
            latitude: Number(prefillData.defaultLatitude.toFixed(3)),
            longitude: Number(prefillData.defaultLongitude.toFixed(3)),
          });
          setLocationMessage('Using your hospital/account area. Click "Use current location" for live GPS.');
        }
      }
      setProfile(donorProfile || null);
      if (donorProfile?.bloodGroup) setDonorGroup(donorProfile.bloodGroup);
      if (donorProfile?.donorName) setDonorName(donorProfile.donorName);
      if (donorProfile?.city) setDonorCity(donorProfile.city);
    } catch (err) {
      setError(err.message || 'Could not load Blood Connect.');
    } finally {
      setLoading(false);
    }
  }, [coords, refreshRequests]);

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

  const getLocation = useCallback(() => {
    setError('');
    setLocationMessage('');
    if (!navigator.geolocation) {
      setError('Location is not supported by this browser.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = Number(position.coords.latitude.toFixed(3));
        const longitude = Number(position.coords.longitude.toFixed(3));
        setCoords({ latitude, longitude });
        setLocationMessage('GPS approximate location ready (rounded to ~100m for privacy).');
        setLocating(false);
      },
      () => {
        setError('Could not access GPS location. You can continue using your account/hospital area or grant location permission.');
        setLocating(false);
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 }
    );
  }, []);

  const registerDonor = async (event) => {
    event.preventDefault();
    if (!coords) {
      setError('Select your approximate location first.');
      return;
    }
    if (!profile && (!allowRequests || !allowLocation)) {
      setError('Both consent checkboxes are required before donor registration.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const saved = await bloodConnectApi.register({
        bloodGroup: donorGroup,
        latitude: coords.latitude,
        longitude: coords.longitude,
        notificationConsent: profile ? true : allowRequests,
        locationConsent: profile ? true : allowLocation,
        donorName: donorName.trim() || undefined,
        city: donorCity.trim() || undefined,
        source: 'WEB',
      });
      setProfile(saved);
      setNotice(`Donor profile active (${saved?.donorCode || 'Registered'}). You will now receive automatic WhatsApp requests when someone nearby needs ${donorGroup}.`);
      await refreshRequests();
    } catch (err) {
      setError(err.message || 'Could not save your donor profile.');
    } finally {
      setSaving(false);
    }
  };

  const changeAvailability = async () => {
    if (!profile) return;
    setSaving(true);
    setError('');
    try {
      const next = profile.availabilityStatus === 'AVAILABLE' ? 'UNAVAILABLE' : 'AVAILABLE';
      const updated = await bloodConnectApi.setAvailability(next);
      setProfile(updated);
      setNotice(next === 'AVAILABLE' ? 'You are visible in nearby donor searches.' : 'You are paused from nearby donor searches.');
    } catch (err) {
      setError(err.message || 'Could not update availability.');
    } finally {
      setSaving(false);
    }
  };

  const withdrawRegistration = async () => {
    if (!window.confirm('Withdraw your donor registration and remove your donor profile?')) return;
    setSaving(true);
    setError('');
    try {
      await bloodConnectApi.withdraw();
      setProfile(null);
      setNotice('Your donor registration has been withdrawn.');
      await refreshRequests();
    } catch (err) {
      setError(err.message || 'Could not withdraw donor registration.');
    } finally {
      setSaving(false);
    }
  };

  const search = async (event) => {
    event.preventDefault();
    if (!coords) {
      setError('Select your current location before searching nearby donors and blood banks.');
      return;
    }
    setSearching(true);
    setError('');
    setNotice('');
    setLocalDonors([]);
    setNotifiedList([]);
    setUhi(null);
    try {
      const result = await bloodConnectApi.search({
        bloodGroup: searchGroup,
        bloodComponent: component,
        latitude: coords.latitude,
        longitude: coords.longitude,
        radiusKm: Number(radiusKm),
      });
      setLocalDonors(Array.isArray(result?.localDonors) ? result.localDonors : []);
      setUhi(result?.ekaCare || null);
    } catch (err) {
      setError(err.message || 'Blood search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleSearchAndNotifyNearest = async () => {
    if (!coords) {
      setError('Select your current location before notifying nearby donors.');
      return;
    }
    setNotifyingNearest(true);
    setError('');
    setNotice('');
    setNotifiedList([]);
    try {
      const result = await bloodConnectApi.searchAndNotify({
        bloodGroup: searchGroup,
        bloodComponent: component,
        latitude: coords.latitude,
        longitude: coords.longitude,
        radiusKm: Number(radiusKm),
        maxDonors: 3,
        shareRequesterContact,
        requesterName: donorName.trim() || prefill?.name || undefined,
        patientLocation: patientLocation.trim() || donorCity.trim() || undefined,
        urgency,
        message: requestMessage.trim() || `Urgent need for ${searchGroup} (${component})`,
      });
      const notified = Array.isArray(result?.notifiedDonors) ? result.notifiedDonors : [];
      setNotifiedList(notified);
      setUhi(result?.ekaCare || null);
      if (notified.length > 0) {
        setNotice(`Sent automatic WhatsApp request with requirement link & "I accept" button to ${notified.length} nearest donor(s).`);
      } else {
        setNotice('No new nearby donors available within this radius right now.');
      }
      await refreshRequests();
    } catch (err) {
      setError(err.message || 'Could not notify nearby donors.');
    } finally {
      setNotifyingNearest(false);
    }
  };

  const refreshUhi = async () => {
    if (!uhi?.requestId) return;
    setSearching(true);
    try {
      const next = await bloodConnectApi.refreshUhi(uhi.requestId);
      setUhi(next);
    } catch (err) {
      setError(err.message || 'Could not refresh EkaCare results.');
    } finally {
      setSearching(false);
    }
  };

  const requestDonor = async (donorId) => {
    setActionId(donorId);
    setError('');
    setNotice('');
    try {
      const res = await bloodConnectApi.createRequest({
        donorId,
        bloodComponent: component,
        shareRequesterContact,
        requesterName: donorName.trim() || prefill?.name || undefined,
        patientLocation: patientLocation.trim() || donorCity.trim() || undefined,
        requesterLat: coords?.latitude,
        requesterLon: coords?.longitude,
        urgency,
        message: requestMessage.trim() || undefined,
      });
      setNotice(
        `Request ${res?.requestCode || ''} sent${res?.whatsappDispatched ? ' & WhatsApp alert dispatched to donor with portal link' : ''}.`
      );
      await refreshRequests();
    } catch (err) {
      setError(err.message || 'Could not send the donor request.');
    } finally {
      setActionId(null);
    }
  };

  const respondToRequest = async (requestId, status, shareContact) => {
    setActionId(requestId);
    setError('');
    try {
      const res = await bloodConnectApi.respond(requestId, status, shareContact);
      const handoff = res?.handoff;
      if (status === 'ACCEPTED') {
        setNotice(
          `Accepted (${handoff?.requestCode || `BC-REQ-${requestId}`})! Both you and the requester received WhatsApp confirmations${handoff?.requesterWhatsappUrl ? ' and contact numbers' : ''}.`
        );
      } else {
        setNotice('Request declined.');
      }
      await refreshRequests();
    } catch (err) {
      setError(err.message || 'Could not update this request.');
    } finally {
      setActionId(null);
    }
  };

  const bankCards = useMemo(() => extractBankCards(uhi?.catalog), [uhi]);

  if (!authenticated) return null;

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: '#F8FAFC' }}>
      <AppHeader title="Blood Connect" subtitle="Universal Web & WhatsApp donor network" activeNav="blood-connect" />
      <main style={{ width: '100%', maxWidth: 1180, margin: '0 auto', padding: '28px 18px 48px', flex: 1 }}>
        <section style={{ borderRadius: 22, padding: '26px', marginBottom: 22, color: '#fff', background: 'linear-gradient(120deg, #064E3B, #0F766E)' }}>
          <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ width: 54, height: 54, borderRadius: 16, background: 'rgba(255,255,255,.14)', display: 'grid', placeItems: 'center' }}>
              <Droplet size={30} />
            </span>
            <div style={{ flex: 1, minWidth: 220 }}>
              <h1 style={{ color: '#fff', margin: 0, fontSize: 'clamp(24px, 4vw, 34px)' }}>Blood Connect</h1>
              <p style={{ color: '#D1FAE5', margin: '6px 0 0' }}>
                Universal across Web Portal &amp; WhatsApp. Auto-notify nearest donors with WhatsApp alerts and exchange numbers once they reply <strong>I accept</strong>.
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <button type="button" onClick={getLocation} disabled={locating} style={{ ...secondaryButton, borderColor: '#A7F3D0', color: '#065F46' }}>
                {locating ? <Loader2 size={16} /> : <MapPin size={16} />}
                {locating ? 'Locating…' : 'Use current location'}
              </button>
              <a href={WHATSAPP_BLOOD_URL} target="_blank" rel="noopener noreferrer" style={whatsappButton}>
                <WhatsAppIcon size={17} color="#ffffff" />
                Open in WhatsApp
              </a>
            </div>
          </div>
          {locationMessage && <p style={{ color: '#D1FAE5', fontSize: 12, margin: '12px 0 0' }}>{locationMessage}</p>}
        </section>

        {error && (
          <div role="alert" style={{ padding: 12, borderRadius: 10, background: '#FEF2F2', color: '#991B1B', border: '1px solid #FECACA', marginBottom: 16, display: 'flex', gap: 8 }}>
            <AlertCircle size={18} /> <span>{error}</span>
          </div>
        )}
        {notice && (
          <div role="status" style={{ padding: 12, borderRadius: 10, background: '#ECFDF5', color: '#065F46', border: '1px solid #A7F3D0', marginBottom: 16, display: 'flex', gap: 8 }}>
            <CheckCircle2 size={18} /> <span>{notice}</span>
          </div>
        )}

        {selectedRequest && (
          <section style={{ ...cardStyle, border: '2px solid #0F766E', marginBottom: 22, background: 'linear-gradient(135deg, #F0FDF4 0%, #FFFFFF 100%)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 900, fontSize: 18, color: '#0F172A' }}>
                  {selectedRequest.requestCode} · {selectedRequest.bloodGroup} ({selectedRequest.bloodComponent})
                </span>
                <span style={{ ...statusPillStyle(selectedRequest.status), padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 800 }}>
                  {selectedRequest.status}
                </span>
              </div>
              <span style={{ fontSize: 12, color: '#475569', fontWeight: 700 }}>
                Donor ID: {selectedRequest.donorCode} · Role: {selectedRequest.role}
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, fontSize: 13, color: '#334155', marginBottom: 12 }}>
              {selectedRequest.requesterName && <div><strong>Requester:</strong> {selectedRequest.requesterName}</div>}
              {selectedRequest.patientLocation && <div><strong>Hospital / Area:</strong> {selectedRequest.patientLocation}</div>}
              {selectedRequest.urgency && <div><strong>Urgency:</strong> {selectedRequest.urgency}</div>}
              {selectedRequest.distanceKm != null && <div><strong>Distance:</strong> ~{selectedRequest.distanceKm} km</div>}
            </div>
            {selectedRequest.message && (
              <div style={{ padding: '10px 12px', borderRadius: 10, background: '#fff', border: '1px solid #CBD5E1', marginBottom: 12, fontSize: 13.5, display: 'flex', gap: 8 }}>
                <MessageSquare size={16} style={{ flexShrink: 0, marginTop: 2, color: '#0F766E' }} />
                <span><strong>Requirement message:</strong> {selectedRequest.message}</span>
              </div>
            )}
            {selectedRequest.status === 'ACCEPTED' && (
              <div style={{ padding: 12, borderRadius: 10, background: '#DCFCE7', border: '1px solid #86EFAC', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ fontSize: 13.5, color: '#14532D' }}>
                  <strong>Match Confirmed!</strong>{' '}
                  {selectedRequest.role === 'DONOR' && selectedRequest.requesterPhone && (
                    <>Requester Phone: <strong>{selectedRequest.requesterPhone}</strong></>
                  )}
                  {selectedRequest.role === 'REQUESTER' && selectedRequest.donorPhone && (
                    <>Donor Phone: <strong>{selectedRequest.donorPhone}</strong></>
                  )}
                </div>
                {selectedRequest.counterpartyWhatsappUrl && (
                  <a href={selectedRequest.counterpartyWhatsappUrl} target="_blank" rel="noopener noreferrer" style={whatsappButton}>
                    <WhatsAppIcon size={16} color="#ffffff" /> Chat on WhatsApp <ExternalLink size={14} />
                  </a>
                )}
              </div>
            )}
            {selectedRequest.status === 'PENDING' && selectedRequest.role === 'DONOR' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                <button
                  type="button"
                  disabled={actionId === selectedRequest.requestId}
                  onClick={() => respondToRequest(selectedRequest.requestId, 'ACCEPTED', true)}
                  style={primaryButton}
                >
                  <CheckCircle2 size={16} /> I accept &amp; share number
                </button>
                <button
                  type="button"
                  disabled={actionId === selectedRequest.requestId}
                  onClick={() => respondToRequest(selectedRequest.requestId, 'DECLINED', false)}
                  style={secondaryButton}
                >
                  Decline
                </button>
              </div>
            )}
          </section>
        )}

        {loading ? (
          <div style={{ ...cardStyle, textAlign: 'center', padding: 44 }}>
            <Loader2 className="blood-connect-spin" size={26} />
            <p style={{ margin: '10px 0 0' }}>Loading Blood Connect…</p>
          </div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 18, alignItems: 'start' }}>
              <section style={cardStyle}>
                <SectionTitle icon={HeartHandshake} title="Become a donor" subtitle="Uses your OTP health account + approximate location." />
                {profile ? (
                  <div>
                    <div style={{ border: '1px solid #A7F3D0', background: '#F0FDF4', borderRadius: 12, padding: 14, marginBottom: 14 }}>
                      <div style={{ fontWeight: 800, color: '#065F46', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <CheckCircle2 size={18} /> Donor profile active · {profile.donorCode || `BC-DON-${profile.donorId}`}
                      </div>
                      <div style={{ color: '#0F172A', marginTop: 8 }}>Blood group: <strong>{profile.bloodGroup}</strong> {profile.donorName ? `· ${profile.donorName}` : ''}</div>
                      {profile.city && <div style={{ fontSize: 12, color: '#475569', marginTop: 3 }}>Area: {profile.city}</div>}
                      <div style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}>Group status: {profile.verificationStatus?.replaceAll('_', ' ') || 'SELF REPORTED'}</div>
                      <div style={{ fontSize: 12, color: '#64748B', marginTop: 3 }}>Last confirmed: {dateLabel(profile.lastConfirmedAt)}</div>
                      <div style={{ fontSize: 12, color: '#64748B', marginTop: 3 }}>Availability: <strong>{profile.availabilityStatus}</strong></div>
                    </div>
                    <button type="button" disabled={saving} onClick={changeAvailability} style={primaryButton}>
                      <Activity size={16} /> {profile.availabilityStatus === 'AVAILABLE' ? 'Pause donor availability' : 'Make me available'}
                    </button>
                    <button type="button" disabled={saving} onClick={withdrawRegistration} style={{ ...secondaryButton, marginLeft: 8, marginTop: 8, color: '#991B1B' }}>
                      Withdraw registration
                    </button>
                    <form onSubmit={registerDonor} style={{ marginTop: 18, borderTop: '1px solid #E2E8F0', paddingTop: 16, display: 'grid', gap: 10 }}>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 700 }}>Update donor profile</label>
                      <select value={donorGroup} onChange={(e) => setDonorGroup(e.target.value)} style={fieldStyle}>
                        {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
                      </select>
                      <input type="text" placeholder="Your name" value={donorName} onChange={(e) => setDonorName(e.target.value)} style={fieldStyle} />
                      <input type="text" placeholder="City / Area" value={donorCity} onChange={(e) => setDonorCity(e.target.value)} style={fieldStyle} />
                      <button type="submit" disabled={saving || !coords} style={secondaryButton}>
                        Update profile and location
                      </button>
                    </form>
                  </div>
                ) : (
                  <form onSubmit={registerDonor} style={{ display: 'grid', gap: 12 }}>
                    <div>
                      <label htmlFor="donor-blood-group" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Your blood group</label>
                      <select id="donor-blood-group" value={donorGroup} onChange={(e) => setDonorGroup(e.target.value)} style={fieldStyle}>
                        {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="donor-name" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Name (from your account, editable)</label>
                      <input id="donor-name" type="text" placeholder="Full Name" value={donorName} onChange={(e) => setDonorName(e.target.value)} style={fieldStyle} />
                    </div>
                    <div>
                      <label htmlFor="donor-city" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>City / Locality</label>
                      <input id="donor-city" type="text" placeholder="e.g. Thane, Mumbai, Civil Hospital Road" value={donorCity} onChange={(e) => setDonorCity(e.target.value)} style={fieldStyle} />
                    </div>
                    <p style={{ fontSize: 12, margin: 0, color: '#475569' }}>Verified account phone: <strong>{prefill?.phone || patient?.subject}</strong></p>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, fontSize: 12, color: '#334155' }}>
                      <input type="checkbox" checked={allowRequests} onChange={(e) => setAllowRequests(e.target.checked)} style={{ marginTop: 3 }} />
                      <span>I agree to receive blood request alerts on WhatsApp and my inbox. My phone is shared only after I reply I accept.</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, fontSize: 12, color: '#334155' }}>
                      <input type="checkbox" checked={allowLocation} onChange={(e) => setAllowLocation(e.target.checked)} style={{ marginTop: 3 }} />
                      <span>I consent to storing approximate location (~100m rounded) for nearby matching.</span>
                    </label>
                    <button type="submit" disabled={saving || !coords || !allowRequests || !allowLocation} style={primaryButton}>
                      {saving ? <Loader2 size={16} /> : <ShieldCheck size={16} />} Register as donor
                    </button>
                  </form>
                )}
              </section>

              <section style={cardStyle}>
                <SectionTitle icon={Droplet} title="Find blood & notify nearest donors" subtitle="Search local donors + EkaCare UHI and send automatic WhatsApp alerts." />
                <form onSubmit={search} style={{ display: 'grid', gap: 11 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div>
                      <label htmlFor="search-blood-group" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 5 }}>Blood group</label>
                      <select id="search-blood-group" value={searchGroup} onChange={(e) => setSearchGroup(e.target.value)} style={fieldStyle}>
                        {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="blood-radius" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 5 }}>Radius</label>
                      <select id="blood-radius" value={radiusKm} onChange={(e) => setRadiusKm(e.target.value)} style={fieldStyle}>
                        {[5, 10, 15, 25, 50, 100].map((radius) => <option key={radius} value={radius}>{radius} km</option>)}
                      </select>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div>
                      <label htmlFor="blood-component" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 5 }}>Component</label>
                      <select id="blood-component" value={component} onChange={(e) => setComponent(e.target.value)} style={fieldStyle}>
                        {COMPONENTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="blood-urgency" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 5 }}>Urgency</label>
                      <select id="blood-urgency" value={urgency} onChange={(e) => setUrgency(e.target.value)} style={fieldStyle}>
                        {URGENCY_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="patient-location" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 5 }}>Hospital / Patient location</label>
                    <input
                      id="patient-location"
                      type="text"
                      placeholder="e.g. District Civil Hospital, Ward 3"
                      value={patientLocation}
                      onChange={(e) => setPatientLocation(e.target.value)}
                      style={fieldStyle}
                    />
                  </div>
                  <div>
                    <label htmlFor="request-message" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 5 }}>Message / Requirement details for donors</label>
                    <textarea
                      id="request-message"
                      rows={2}
                      placeholder="e.g. Need 2 units by 6 PM for surgery"
                      value={requestMessage}
                      onChange={(e) => setRequestMessage(e.target.value)}
                      style={fieldStyle}
                    />
                  </div>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, fontSize: 12, color: '#334155' }}>
                    <input type="checkbox" checked={shareRequesterContact} onChange={(e) => setShareRequesterContact(e.target.checked)} style={{ marginTop: 3 }} />
                    <span>Share my verified phone number when a donor replies <strong>I accept</strong> so we can chat directly on WhatsApp.</span>
                  </label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    <button type="submit" disabled={searching || !coords} style={primaryButton}>
                      {searching ? <Loader2 size={16} /> : <MapPin size={16} />} Search donors &amp; banks
                    </button>
                    <button type="button" disabled={notifyingNearest || !coords} onClick={handleSearchAndNotifyNearest} style={urgentButton}>
                      {notifyingNearest ? <Loader2 size={16} /> : <Send size={16} />} Notify nearest on WhatsApp
                    </button>
                  </div>
                </form>
                <p style={{ margin: '12px 0 0', fontSize: 11, color: '#64748B' }}>Auto-notify sends nearest matching donors a WhatsApp message with your requirement hyperlink and an &ldquo;I accept&rdquo; button.</p>
              </section>
            </div>

            {notifiedList.length > 0 && (
              <section style={{ ...cardStyle, marginTop: 22, borderColor: '#FCA5A5', background: '#FFF1F2' }}>
                <SectionTitle icon={Send} title="WhatsApp alerts sent to nearest donors" subtitle="Donors received a direct link to view your requirements and tap I accept." />
                <div style={{ display: 'grid', gap: 10 }}>
                  {notifiedList.map((n) => (
                    <div key={n.requestId} style={{ background: '#fff', border: '1px solid #FECACA', borderRadius: 12, padding: 12, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <div>
                        <strong>{n.requestCode}</strong> · Donor <strong>{n.donorCode}</strong> {n.donorName ? `(${n.donorName})` : ''}
                        <div style={{ fontSize: 12, color: '#64748B' }}>{n.donorCity ? `${n.donorCity} · ` : ''}~{n.distanceKm} km away</div>
                      </div>
                      <span style={{ ...statusPillStyle(n.status), padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 800 }}>
                        {n.whatsappDispatched ? 'WhatsApp Sent · ' : ''}{n.status}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {(localDonors.length > 0 || uhi) && (
              <section style={{ marginTop: 22, display: 'grid', gap: 18 }}>
                <div style={cardStyle}>
                  <SectionTitle icon={Users} title="Nearby registered donors" subtitle="Send a WhatsApp + portal request to any matched donor below." />
                  {localDonors.length === 0 ? (
                    <p style={{ margin: 0 }}>No available registered donors matched within {radiusKm} km.</p>
                  ) : (
                    <div style={{ display: 'grid', gap: 10 }}>
                      {localDonors.map((donor) => (
                        <div key={donor.donorId} style={{ border: '1px solid #E2E8F0', borderRadius: 12, padding: 13, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                          <span style={{ width: 38, height: 38, background: '#FEF2F2', color: '#B91C1C', borderRadius: 11, display: 'grid', placeItems: 'center' }}><Droplet size={19} /></span>
                          <div style={{ flex: 1, minWidth: 150 }}>
                            <div style={{ fontWeight: 800, color: '#0F172A' }}>
                              {donor.donorCode || `BC-DON-${donor.donorId}`} · {donor.bloodGroup} · {donor.distanceKm} km away
                            </div>
                            <div style={{ color: '#64748B', fontSize: 12 }}>
                              {donor.donorName ? `${donor.donorName} · ` : ''}{donor.city ? `${donor.city} · ` : ''}{donor.verificationStatus?.replaceAll('_', ' ')} · confirmed {dateLabel(donor.lastConfirmedAt)}
                            </div>
                          </div>
                          <button type="button" disabled={actionId === donor.donorId} onClick={() => requestDonor(donor.donorId)} style={secondaryButton}>
                            {actionId === donor.donorId ? <Loader2 size={15} /> : <Send size={15} />} Send WhatsApp Request
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {uhi && (
                  <div style={cardStyle}>
                    <SectionTitle icon={Activity} title="EkaCare UHI blood banks" subtitle="A separate network search for blood-bank listings and inventory." />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                      <span style={{ fontSize: 12, fontWeight: 800, borderRadius: 999, padding: '5px 10px', background: uhi.status === 'SUCCESS' ? '#DCFCE7' : '#F1F5F9', color: uhi.status === 'SUCCESS' ? '#166534' : '#334155' }}>
                        {uhi.status}
                      </span>
                      <span style={{ fontSize: 12, color: '#64748B' }}>{uhi.message}</span>
                      {uhi.requestId && <button type="button" disabled={searching} onClick={refreshUhi} style={secondaryButton}><RefreshCw size={14} /> Refresh UHI results</button>}
                    </div>
                    {bankCards.length > 0 ? (
                      <div style={{ display: 'grid', gap: 10 }}>
                        {bankCards.map((bank) => (
                          <div key={bank.id} style={{ border: '1px solid #E2E8F0', borderRadius: 12, padding: 13 }}>
                            <div style={{ fontWeight: 800, color: '#0F172A' }}>{bank.name}</div>
                            {bank.address && <div style={{ fontSize: 12, color: '#64748B', marginTop: 3 }}>{bank.address}</div>}
                            {bank.components.length > 0 && <div style={{ fontSize: 12, color: '#334155', marginTop: 5 }}>Listed components: {bank.components.join(', ')}</div>}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p style={{ margin: 0, fontSize: 13 }}>{uhi.status === 'SUCCESS' ? 'EkaCare returned a successful response. The catalogue did not contain a provider list in the expected shape.' : 'Blood-bank results may take a moment. Use Refresh UHI results to check again.'}</p>
                    )}
                    {uhi.errorCode && <p style={{ fontSize: 11, color: '#64748B', margin: '10px 0 0' }}>UHI response code: {uhi.errorCode}</p>}
                  </div>
                )}
              </section>
            )}

            <section style={{ ...cardStyle, marginTop: 22 }}>
              <SectionTitle icon={Clock3} title="Requests & Confirmed Matches" subtitle="Accepted matches show the Match ID, Donor ID, phone numbers, and WhatsApp chat links." />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 20 }}>
                <div>
                  <h3 style={{ fontSize: 15, marginBottom: 10, color: '#0F172A' }}>Requests sent to me (Donor Inbox)</h3>
                  {incoming.length === 0 ? <p style={{ fontSize: 13 }}>No incoming donor requests yet.</p> : (
                    <div style={{ display: 'grid', gap: 10 }}>
                      {incoming.map((request) => (
                        <div key={request.requestId} style={{ border: '1px solid #E2E8F0', borderRadius: 12, padding: 12 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontWeight: 800 }}>{request.requestCode || `BC-REQ-${request.requestId}`} · {request.bloodGroup} · {request.bloodComponent}</span>
                            <span style={{ ...statusPillStyle(request.status), padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 800 }}>{request.status}</span>
                          </div>
                          <div style={{ fontSize: 12, color: '#64748B', margin: '4px 0 6px' }}>{dateLabel(request.createdAt)}{request.distanceKm != null ? ` · ~${request.distanceKm} km` : ''}</div>
                          {request.patientLocation && <div style={{ fontSize: 12, color: '#334155', marginBottom: 4 }}>Location: {request.patientLocation}</div>}
                          {request.message && <div style={{ fontSize: 12, color: '#334155', marginBottom: 6 }}>Message: {request.message}</div>}
                          {request.requesterPhone && (
                            <div style={{ fontSize: 12.5, marginBottom: 8, color: '#065F46', display: 'flex', alignItems: 'center', gap: 6 }}>
                              <Phone size={13} /> Requester{request.requesterName ? ` (${request.requesterName})` : ''}: <strong>{request.requesterPhone}</strong>
                            </div>
                          )}
                          {request.status === 'PENDING' ? (
                            <>
                              <label style={{ display: 'flex', gap: 8, fontSize: 11, marginBottom: 10, color: '#475569' }}>
                                <input type="checkbox" defaultChecked id={'share-donor-' + request.requestId} /> Share my number when I accept
                              </label>
                              <div style={{ display: 'flex', gap: 8 }}>
                                <button type="button" disabled={actionId === request.requestId} onClick={() => {
                                  const input = document.getElementById('share-donor-' + request.requestId);
                                  respondToRequest(request.requestId, 'ACCEPTED', Boolean(input?.checked));
                                }} style={primaryButton}>I accept</button>
                                <button type="button" disabled={actionId === request.requestId} onClick={() => respondToRequest(request.requestId, 'DECLINED', false)} style={secondaryButton}>Decline</button>
                              </div>
                            </>
                          ) : request.whatsappUrl && (
                            <a href={request.whatsappUrl} target="_blank" rel="noopener noreferrer" style={{ ...whatsappButton, padding: '8px 12px', fontSize: 12 }}>
                              <WhatsAppIcon size={14} color="#ffffff" /> Chat on WhatsApp
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <h3 style={{ fontSize: 15, marginBottom: 10, color: '#0F172A' }}>Requests I sent</h3>
                    <button type="button" onClick={refreshRequests} style={{ ...secondaryButton, padding: '6px 9px', fontSize: 11 }}><RefreshCw size={13} /> Refresh</button>
                  </div>
                  {outgoing.length === 0 ? <p style={{ fontSize: 13 }}>You have not sent any requests yet.</p> : (
                    <div style={{ display: 'grid', gap: 10 }}>
                      {outgoing.map((request) => (
                        <div key={request.requestId} style={{ border: '1px solid #E2E8F0', borderRadius: 12, padding: 12 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontWeight: 800 }}>{request.requestCode || `BC-REQ-${request.requestId}`} · {request.bloodGroup} · {request.bloodComponent}</span>
                            <span style={{ ...statusPillStyle(request.status), padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 800 }}>{request.status}</span>
                          </div>
                          <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
                            Donor ID: <strong>{request.donorCode || `BC-DON-${request.donorId}`}</strong>
                            {request.donorName ? ` · ${request.donorName}` : ''}
                            {request.donorCity ? ` · ${request.donorCity}` : ''}
                          </div>
                          {request.message && <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>Message: {request.message}</div>}
                          {request.donorPhone && (
                            <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, background: '#F0FDF4', padding: '8px 10px', borderRadius: 8 }}>
                              <span style={{ fontSize: 12.5, color: '#065F46' }}>
                                <Phone size={13} style={{ verticalAlign: 'middle' }} /> Donor Phone: <strong>{request.donorPhone}</strong>
                              </span>
                              {request.whatsappUrl && (
                                <a href={request.whatsappUrl} target="_blank" rel="noopener noreferrer" style={{ ...whatsappButton, padding: '6px 10px', fontSize: 12 }}>
                                  <WhatsAppIcon size={14} color="#ffffff" /> Chat on WhatsApp
                                </a>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>

            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: 14, marginTop: 18, borderRadius: 12, background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E' }}>
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <p style={{ margin: 0, fontSize: 12, color: '#92400E' }}>Blood groups entered by donors are self-reported until clinically verified. Donor availability is not medical clearance. A blood bank must screen the donor and confirm component eligibility, cross-match and stock before any transfusion.</p>
            </div>
          </>
        )}
      </main>
      <AyushmanFooter />
    </div>
  );
}
