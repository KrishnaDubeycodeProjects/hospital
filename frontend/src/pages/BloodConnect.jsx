import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, AlertCircle, CheckCircle2, Clock3, Droplet, HeartHandshake, Loader2, MapPin, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import AppHeader from '../components/AppHeader';
import AyushmanFooter from '../components/AyushmanFooter';
import { bloodConnectApi } from '../api/client';
import { useAuth } from '../context/AuthContext';

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const COMPONENTS = [
  { value: 'Whole Blood', label: 'Whole blood' },
  { value: 'PRBC', label: 'Packed red blood cells (PRBC)' },
  { value: 'Platelets', label: 'Platelets' },
  { value: 'Plasma', label: 'Plasma' },
  { value: 'WBC', label: 'White blood cells (WBC)' },
  { value: 'Cryoprecipitate', label: 'Cryoprecipitate' },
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
};

function dateLabel(value) {
  if (!value) return 'Recently updated';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Recently updated' : date.toLocaleString();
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
  const navigate = useNavigate();
  const { patient } = useAuth();

  const [coords, setCoords] = useState(null);
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  const [profile, setProfile] = useState(null);
  const [incoming, setIncoming] = useState([]);
  const [outgoing, setOutgoing] = useState([]);
  const [donorGroup, setDonorGroup] = useState('O+');
  const [allowRequests, setAllowRequests] = useState(false);
  const [allowLocation, setAllowLocation] = useState(false);
  const [searchGroup, setSearchGroup] = useState('O+');
  const [component, setComponent] = useState('Whole Blood');
  const [radiusKm, setRadiusKm] = useState('10');
  const [shareRequesterContact, setShareRequesterContact] = useState(false);
  const [localDonors, setLocalDonors] = useState([]);
  const [uhi, setUhi] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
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
  }, []);

  const loadPage = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [donorProfile] = await Promise.all([
        bloodConnectApi.me(),
        refreshRequests(),
      ]);
      setProfile(donorProfile || null);
      if (donorProfile?.bloodGroup) setDonorGroup(donorProfile.bloodGroup);
    } catch (err) {
      setError(err.message || 'Could not load Blood Connect.');
    } finally {
      setLoading(false);
    }
  }, [refreshRequests]);

  useEffect(() => {
    if (!authenticated) {
      navigate('/login/patient?redirect=%2Fblood-connect', { replace: true });
      return;
    }
    loadPage();
  }, [authenticated, loadPage, navigate]);

  const getLocation = useCallback(() => {
    setError('');
    setLocationMessage('');
    if (!navigator.geolocation) {
      setError('Location is not supported by this browser. Please use a device with location services.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = Number(position.coords.latitude.toFixed(3));
        const longitude = Number(position.coords.longitude.toFixed(3));
        setCoords({ latitude, longitude });
        setLocationMessage('Approximate location ready. AarogyaFlow rounds saved donor locations to protect privacy.');
        setLocating(false);
      },
      () => {
        setError('Could not access your location. Allow location permission and try again.');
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
      });
      setProfile(saved);
      setNotice('Your donor profile is saved. Your blood group is marked as self-reported until a blood bank verifies it.');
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
      setNotice(next === 'AVAILABLE' ? 'You are visible in nearby donor searches.' : 'You are hidden from nearby donor searches.');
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
      setAllowRequests(false);
      setAllowLocation(false);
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
      await bloodConnectApi.createRequest({
        donorId,
        bloodComponent: component,
        shareRequesterContact,
      });
      setNotice(shareRequesterContact
        ? 'Contact request sent. Your number is shared with the donor because you allowed it.'
        : 'Contact request sent. Your number remains private unless you choose to share it.');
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
      await bloodConnectApi.respond(requestId, status, shareContact);
      setNotice(status === 'ACCEPTED'
        ? (shareContact ? 'Request accepted. The requester can now see your phone number.' : 'Request accepted without sharing your phone number.')
        : 'Request declined.');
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
      <AppHeader title="Blood Connect" subtitle="Find nearby donors and blood banks" activeNav="blood-connect" />
      <main style={{ width: '100%', maxWidth: 1180, margin: '0 auto', padding: '28px 18px 48px', flex: 1 }}>
        <section style={{ borderRadius: 22, padding: '28px 26px', marginBottom: 22, color: '#fff', background: 'linear-gradient(120deg, #064E3B, #0F766E)' }}>
          <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ width: 54, height: 54, borderRadius: 16, background: 'rgba(255,255,255,.14)', display: 'grid', placeItems: 'center' }}>
              <Droplet size={30} />
            </span>
            <div style={{ flex: 1, minWidth: 220 }}>
              <h1 style={{ color: '#fff', margin: 0, fontSize: 'clamp(24px, 4vw, 34px)' }}>Blood Connect</h1>
              <p style={{ color: '#D1FAE5', margin: '6px 0 0' }}>One search. Two separate sources: nearby registered donors and UHI-connected blood banks.</p>
            </div>
            <button type="button" onClick={getLocation} disabled={locating} style={{ ...secondaryButton, borderColor: '#A7F3D0', color: '#065F46' }}>
              {locating ? <Loader2 size={16} /> : <MapPin size={16} />}
              {locating ? 'Locating…' : 'Use current location'}
            </button>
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

        {loading ? (
          <div style={{ ...cardStyle, textAlign: 'center', padding: 44 }}>
            <Loader2 className="blood-connect-spin" size={26} />
            <p style={{ margin: '10px 0 0' }}>Loading Blood Connect…</p>
          </div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 18, alignItems: 'start' }}>
              <section style={cardStyle}>
                <SectionTitle icon={HeartHandshake} title="Become a donor" subtitle="Register with your blood group and approximate location." />
                {profile ? (
                  <div>
                    <div style={{ border: '1px solid #A7F3D0', background: '#F0FDF4', borderRadius: 12, padding: 14, marginBottom: 14 }}>
                      <div style={{ fontWeight: 800, color: '#065F46', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <CheckCircle2 size={18} /> Donor profile active
                      </div>
                      <div style={{ color: '#0F172A', marginTop: 8 }}>Blood group: <strong>{profile.bloodGroup}</strong></div>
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
                    <form onSubmit={registerDonor} style={{ marginTop: 18, borderTop: '1px solid #E2E8F0', paddingTop: 16 }}>
                      <label style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Update blood group</label>
                      <select value={donorGroup} onChange={(e) => setDonorGroup(e.target.value)} style={fieldStyle}>
                        {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
                      </select>
                      <button type="submit" disabled={saving || !coords} style={{ ...secondaryButton, marginTop: 10 }}>
                        Update profile and location
                      </button>
                    </form>
                  </div>
                ) : (
                  <form onSubmit={registerDonor} style={{ display: 'grid', gap: 13 }}>
                    <div>
                      <label htmlFor="donor-blood-group" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Your blood group</label>
                      <select id="donor-blood-group" value={donorGroup} onChange={(e) => setDonorGroup(e.target.value)} style={fieldStyle}>
                        {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
                      </select>
                    </div>
                    <p style={{ fontSize: 12, margin: 0 }}>Your number is taken from your verified AarogyaFlow login. You do not need to enter it again.</p>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, fontSize: 12, color: '#334155' }}>
                      <input type="checkbox" checked={allowRequests} onChange={(e) => setAllowRequests(e.target.checked)} style={{ marginTop: 3 }} />
                      <span>I agree to receive donor contact requests in my in-app inbox. No phone number is shown to a requester unless I approve sharing it.</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, fontSize: 12, color: '#334155' }}>
                      <input type="checkbox" checked={allowLocation} onChange={(e) => setAllowLocation(e.target.checked)} style={{ marginTop: 3 }} />
                      <span>I consent to storing my approximate location (rounded to about 100 metres) for nearby matching. My address and coordinates are never shown to other users.</span>
                    </label>
                    <button type="submit" disabled={saving || !coords || !allowRequests || !allowLocation} style={primaryButton}>
                      {saving ? <Loader2 size={16} /> : <ShieldCheck size={16} />} Register as donor
                    </button>
                    <p style={{ margin: 0, fontSize: 11, color: '#64748B' }}>Your blood group is self-reported and unverified until a blood bank checks it. Registration is not medical clearance.</p>
                  </form>
                )}
              </section>

              <section style={cardStyle}>
                <SectionTitle icon={Droplet} title="Find blood nearby" subtitle="Search the local donor registry and EkaCare UHI independently." />
                <form onSubmit={search} style={{ display: 'grid', gap: 12 }}>
                  <div>
                    <label htmlFor="search-blood-group" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Required blood group</label>
                    <select id="search-blood-group" value={searchGroup} onChange={(e) => setSearchGroup(e.target.value)} style={fieldStyle}>
                      {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="blood-component" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Blood component</label>
                    <select id="blood-component" value={component} onChange={(e) => setComponent(e.target.value)} style={fieldStyle}>
                      {COMPONENTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="blood-radius" style={{ display: 'block', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Search radius</label>
                    <select id="blood-radius" value={radiusKm} onChange={(e) => setRadiusKm(e.target.value)} style={fieldStyle}>
                      {[5, 10, 15, 25, 50, 100].map((radius) => <option key={radius} value={radius}>{radius} km</option>)}
                    </select>
                  </div>
                  <button type="submit" disabled={searching || !coords} style={primaryButton}>
                    {searching ? <Loader2 size={16} /> : <MapPin size={16} />} Search donors and blood banks
                  </button>
                </form>
                <p style={{ margin: '12px 0 0', fontSize: 11, color: '#64748B' }}>Search results are discovery information only. Confirm current stock, donor eligibility and compatibility with the blood bank or treating clinician.</p>
              </section>
            </div>

            {(localDonors.length > 0 || uhi) && (
              <section style={{ marginTop: 22, display: 'grid', gap: 18 }}>
                <div style={cardStyle}>
                  <SectionTitle icon={Users} title="Nearby registered donors" subtitle="Matches from AarogyaFlow's local donor registry. These are not blood-bank inventory results." />
                  {localDonors.length === 0 ? (
                    <p style={{ margin: 0 }}>No available registered donors matched within {radiusKm} km.</p>
                  ) : (
                    <div style={{ display: 'grid', gap: 10 }}>
                      {localDonors.map((donor) => (
                        <div key={donor.donorId} style={{ border: '1px solid #E2E8F0', borderRadius: 12, padding: 13, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                          <span style={{ width: 38, height: 38, background: '#FEF2F2', color: '#B91C1C', borderRadius: 11, display: 'grid', placeItems: 'center' }}><Droplet size={19} /></span>
                          <div style={{ flex: 1, minWidth: 150 }}>
                            <div style={{ fontWeight: 800, color: '#0F172A' }}>{donor.bloodGroup} donor · {donor.distanceKm} km away</div>
                            <div style={{ color: '#64748B', fontSize: 11 }}>{donor.verificationStatus?.replaceAll('_', ' ')} · last confirmed {dateLabel(donor.lastConfirmedAt)}</div>
                          </div>
                          <button type="button" disabled={actionId === donor.donorId} onClick={() => requestDonor(donor.donorId)} style={secondaryButton}>
                            {actionId === donor.donorId ? <Loader2 size={15} /> : <HeartHandshake size={15} />} Request contact
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: 9, fontSize: 12, marginTop: 14, color: '#334155' }}>
                    <input type="checkbox" checked={shareRequesterContact} onChange={(e) => setShareRequesterContact(e.target.checked)} style={{ marginTop: 3 }} />
                    <span>Allow the matched donor to see my verified phone number for this request. Leave unchecked to keep it private.</span>
                  </label>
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
              <SectionTitle icon={Clock3} title="Contact requests" subtitle="Each person's mobile number is shared only with that person's consent." />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 20 }}>
                <div>
                  <h3 style={{ fontSize: 15, marginBottom: 10, color: '#0F172A' }}>Requests sent to me</h3>
                  {incoming.length === 0 ? <p style={{ fontSize: 13 }}>No pending donor requests.</p> : (
                    <div style={{ display: 'grid', gap: 10 }}>
                      {incoming.map((request) => (
                        <div key={request.requestId} style={{ border: '1px solid #E2E8F0', borderRadius: 12, padding: 12 }}>
                          <div style={{ fontWeight: 800 }}>{request.bloodGroup} · {request.bloodComponent}</div>
                          <div style={{ fontSize: 12, color: '#64748B', margin: '4px 0 10px' }}>{dateLabel(request.createdAt)}</div>
                          {request.requesterPhone && <div style={{ fontSize: 12, marginBottom: 8 }}>Requester phone (shared by requester): <strong>{request.requesterPhone}</strong></div>}
                          <label style={{ display: 'flex', gap: 8, fontSize: 11, marginBottom: 10, color: '#475569' }}>
                            <input type="checkbox" id={'share-donor-' + request.requestId} /> Share my number if I accept this request
                          </label>
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button type="button" disabled={actionId === request.requestId} onClick={() => {
                              const input = document.getElementById('share-donor-' + request.requestId);
                              respondToRequest(request.requestId, 'ACCEPTED', Boolean(input?.checked));
                            }} style={primaryButton}>Accept</button>
                            <button type="button" disabled={actionId === request.requestId} onClick={() => respondToRequest(request.requestId, 'DECLINED', false)} style={secondaryButton}>Decline</button>
                          </div>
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
                  {outgoing.length === 0 ? <p style={{ fontSize: 13 }}>You have not sent any requests.</p> : (
                    <div style={{ display: 'grid', gap: 10 }}>
                      {outgoing.map((request) => (
                        <div key={request.requestId} style={{ border: '1px solid #E2E8F0', borderRadius: 12, padding: 12 }}>
                          <div style={{ fontWeight: 800 }}>{request.bloodGroup} · {request.bloodComponent}</div>
                          <div style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}>Status: <strong>{request.status}</strong></div>
                          {request.donorPhone && <div style={{ fontSize: 12, color: '#065F46', marginTop: 6 }}>Donor contact (shared by donor): <strong>{request.donorPhone}</strong></div>}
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
