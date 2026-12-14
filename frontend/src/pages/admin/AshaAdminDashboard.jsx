import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { choApi } from '../../api/client';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  Check,
  ClipboardCheck,
  Loader2,
  PhoneCall,
  RefreshCw,
  Smartphone,
  Stethoscope,
  User,
  Users,
  Volume2,
  Wifi,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useNavigate, useSearchParams } from 'react-router-dom';
import AshaFieldWorkerApp from './AshaFieldWorkerApp';

const AVATAR_TONES = [
  ['#dcfce7', '#15803d'],
  ['#e0f2fe', '#0369a1'],
  ['#fef3c7', '#b45309'],
  ['#f3e8ff', '#7c3aed'],
];

export default function AshaAdminDashboard() {
  const { admin, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialRole = searchParams.get('role')?.toUpperCase() === 'ASHA' ? 'ASHA' : 'CHO';
  const [currentRole, setCurrentRole] = useState(initialRole);
  const [activeTab, setActiveTab] = useState('Workers');
  const [selectedWorker, setSelectedWorker] = useState(null);

  const [validationTarget, setValidationTarget] = useState(null);
  const [approvedReferralIds, setApprovedReferralIds] = useState(new Set());
  const [validationNote, setValidationNote] = useState('');
  const [showNotesSuccess, setShowNotesSuccess] = useState(false);
  const [bottomNav, setBottomNav] = useState('dashboard');
  const [isSpeaking, setIsSpeaking] = useState(false);

  const [workers, setWorkers] = useState([]);
  const [criticalReferrals, setCriticalReferrals] = useState([]);
  const [sectorStatus, setSectorStatus] = useState(choApi.hasSession() ? 'loading' : 'no-session');

  const formatDate = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? '—'
      : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  const daysUntil = (iso) => {
    if (!iso) return null;
    const due = new Date(iso);
    if (Number.isNaN(due.getTime())) return null;
    return Math.ceil((due.getTime() - Date.now()) / 86400000);
  };

  const loadSector = useCallback(async () => {
    if (!choApi.hasSession()) {
      setSectorStatus('no-session');
      return;
    }
    setSectorStatus('loading');
    const [workersRes, referralsRes] = await Promise.allSettled([choApi.getSectorWorkers(), choApi.getReferrals()]);
    const denied = [workersRes, referralsRes].some(
      (r) => r.status === 'rejected' && [401, 403].includes(r.reason?.response?.status)
    );
    if (denied) {
      setSectorStatus('denied');
      return;
    }
    if (workersRes.status === 'fulfilled' && Array.isArray(workersRes.value)) {
      setWorkers(
        workersRes.value.map((w, i) => ({
          id: `w-${w.phone}`,
          avatar: String(w.name || '?')
            .split(' ')
            .map((x) => x[0] || '')
            .join('')
            .slice(0, 2)
            .toUpperCase(),
          avatarBg: AVATAR_TONES[i % AVATAR_TONES.length][0],
          avatarColor: AVATAR_TONES[i % AVATAR_TONES.length][1],
          name: w.name || '—',
          village: w.villageName || '—',
          phone: w.phone || '',
          role: w.role || 'ASHA',
          families: Number(w.familyCount) || 0,
          surveys: Number(w.surveyCount) || 0,
          referrals: Number(w.referralCount) || 0,
          hrpCount: Number(w.pregnantCount) || 0,
          ncdCount: Number(w.ncdCount) || 0,
          lastActive: w.lastActive ? formatDate(w.lastActive) : '—',
        }))
      );
    }
    if (referralsRes.status === 'fulfilled' && Array.isArray(referralsRes.value)) {
      const rows = referralsRes.value;
      setCriticalReferrals(
        rows.map((r) => {
          const left = daysUntil(r.dueDate);
          return {
            id: `ref-${r.id}`,
            serverId: r.id,
            name: r.patientName || r.familyHeadName || '—',
            age: r.age != null ? r.age : '—',
            gender: r.gender || '—',
            houseNo: r.houseNumber || '—',
            village: r.villageName || '—',
            phone: r.patientPhone || '',
            workerName: r.ashaWorkerName || r.ashaWorkerPhone || '—',
            reason: r.title || r.taskType || '—',
            tier: left != null && left <= 7 ? 'urgent_7d' : 'semi_urgent_14d',
            daysLeft: left != null ? Math.max(left, 0) : '—',
            vitals: r.description || '—',
            referralSource: r.taskType === 'REFERRAL_MISSED' ? 'Hospital Referral' : 'ASHA Field Referral',
            choNote: r.choNote || '',
            approved: r.status === 'APPROVED_CHO',
          };
        })
      );
      setApprovedReferralIds(new Set(rows.filter((r) => r.status === 'APPROVED_CHO').map((r) => `ref-${r.id}`)));
    }
    setSectorStatus('ready');
  }, []);

  useEffect(() => {
    loadSector();
  }, [loadSector]);

  const overviewStats = useMemo(() => {
    const totalFamilies = workers.reduce((sum, w) => sum + w.families, 0);
    const totalSurveys = workers.reduce((sum, w) => sum + w.surveys, 0);
    const totalPregnant = workers.reduce((sum, w) => sum + w.hrpCount, 0);
    const totalNcd = workers.reduce((sum, w) => sum + w.ncdCount, 0);
    const pendingReferrals = criticalReferrals.filter((r) => !approvedReferralIds.has(r.id)).length;
    const urgentReferrals = criticalReferrals.filter((r) => !approvedReferralIds.has(r.id) && r.tier === 'urgent_7d').length;
    return {
      totalFamilies,
      totalSurveys,
      totalPregnant,
      totalNcd,
      pendingReferrals,
      urgentReferrals,
    };
  }, [workers, criticalReferrals, approvedReferralIds]);

  const handleApproveReferral = async (id, note) => {
    const target = criticalReferrals.find((r) => r.id === id);
    if (!target || target.serverId == null) return false;
    try {
      await choApi.approveReferral(target.serverId, note);
    } catch (e) {
      const status = e?.response?.status;
      toast.error(
        status === 404
          ? 'This referral is not in your assigned sector.'
          : status === 401 || status === 403
          ? 'Please sign in as a CHO supervisor to approve referrals.'
          : 'Could not save review. Try again.'
      );
      return false;
    }
    setApprovedReferralIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    toast.success('Referral verified.');
    return true;
  };

  const handleSaveValidation = async () => {
    if (!validationTarget) return;
    const ok = await handleApproveReferral(validationTarget.id, validationNote.trim());
    if (!ok) return;
    setShowNotesSuccess(true);
    setTimeout(() => {
      setShowNotesSuccess(false);
      setValidationTarget(null);
      setValidationNote('');
    }, 1000);
  };

  const playVoiceBanner = () => {
    if ('speechSynthesis' in window) {
      if (isSpeaking) {
        window.speechSynthesis.cancel();
        setIsSpeaking(false);
        return;
      }
      const utter = new SpeechSynthesisUtterance(
        `Sector overview. ${workers.length} ASHA workers active and ${overviewStats.pendingReferrals} referrals awaiting review.`
      );
      utter.lang = 'en-IN';
      utter.rate = 0.95;
      utter.onend = () => setIsSpeaking(false);
      utter.onerror = () => setIsSpeaking(false);
      setIsSpeaking(true);
      window.speechSynthesis.speak(utter);
    } else {
      toast.info(`Sector overview: ${workers.length} ASHA workers active.`);
    }
  };

  const handleLogout = () => {
    logout('ADMIN');
    navigate('/login/admin');
  };

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f8fafc', display: 'flex', justifyContent: 'center' }}>
      <div
        style={{
          width: '100%',
          maxWidth: '520px',
          backgroundColor: '#ffffff',
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 4px 24px rgba(15, 23, 42, 0.08)',
          position: 'relative',
        }}
      >
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 16px',
            borderBottom: '1px solid #e2e8f0',
            backgroundColor: '#ffffff',
            position: 'sticky',
            top: 0,
            zIndex: 30,
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }} onClick={() => navigate('/')}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                backgroundColor: '#0f766e',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: '13px',
                flexShrink: 0,
              }}
            >
              AF
            </div>
            <div>
              <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', lineHeight: 1.1 }}>
                Aarogya Flow
              </div>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, marginTop: '2px' }}>
                Field &amp; Supervisor View
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                backgroundColor: '#ecfdf5',
                color: '#065f46',
                border: '1px solid #a7f3d0',
                padding: '4px 9px',
                borderRadius: '9999px',
                fontSize: '11.5px',
                fontWeight: 700,
              }}
            >
              <Wifi size={12} />
              <span>Online</span>
            </div>

            <a
              href="/asha/index.html"
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                backgroundColor: '#f0fdfa',
                color: '#0f766e',
                border: '1px solid #99f6e4',
                padding: '5px 10px',
                borderRadius: '9999px',
                fontSize: '11.5px',
                fontWeight: 700,
                textDecoration: 'none',
              }}
            >
              <Smartphone size={13} />
              <span>Mobile App</span>
            </a>

            <button
              type="button"
              onClick={() => {
                const next = currentRole === 'CHO' ? 'ASHA' : 'CHO';
                setCurrentRole(next);
                toast.success(`View switched to ${next === 'CHO' ? 'CHO Supervisor' : 'ASHA Field Worker'}`);
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                backgroundColor: currentRole === 'CHO' ? '#eff6ff' : '#ecfdf5',
                color: currentRole === 'CHO' ? '#1e40af' : '#065f46',
                border: currentRole === 'CHO' ? '1px solid #bfdbfe' : '1px solid #a7f3d0',
                padding: '5px 10px',
                borderRadius: '9999px',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Users size={12} />
              <span>{currentRole}</span>
              <RefreshCw size={11} />
            </button>

            <button
              type="button"
              onClick={() => navigate(admin ? '/admin' : '/mbmc')}
              style={{
                backgroundColor: '#f1f5f9',
                color: '#334155',
                border: '1px solid #cbd5e1',
                padding: '5px 10px',
                borderRadius: '9999px',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {admin ? 'Admin' : 'MBMC'}
            </button>
          </div>
        </header>

        {currentRole === 'CHO' && sectorStatus !== 'ready' && (
          <div
            role="status"
            style={{
              margin: '12px 16px 0',
              padding: '12px 14px',
              borderRadius: '10px',
              border: sectorStatus === 'loading' ? '1px solid #bae6fd' : '1px solid #fecaca',
              backgroundColor: sectorStatus === 'loading' ? '#f0f9ff' : '#fef2f2',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
            }}
          >
            <span style={{ fontSize: '13px', fontWeight: 700, color: sectorStatus === 'loading' ? '#075985' : '#991b1b', display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
              {sectorStatus === 'loading' && <Loader2 size={15} className="spin" />}
              {sectorStatus === 'loading' && 'Loading sector records...'}
              {sectorStatus === 'no-session' && 'CHO sign-in required to view sector data'}
              {sectorStatus === 'denied' && 'Session expired — please sign in again'}
            </span>
            {sectorStatus !== 'loading' && (
              <button
                type="button"
                onClick={() => {
                  choApi.logout();
                  navigate('/login/cho?redirect=' + encodeURIComponent('/asha-dashboard'));
                }}
                style={{
                  minHeight: '44px',
                  padding: '0 14px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#dc2626',
                  color: '#ffffff',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                CHO Sign In
              </button>
            )}
          </div>
        )}

        <main style={{ flex: 1, padding: '16px 16px 84px', overflowY: 'auto' }}>
          {bottomNav === 'profile' ? (
            <div style={{ padding: '8px 0' }}>
              <div
                style={{
                  backgroundColor: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '14px',
                  padding: '20px',
                  textAlign: 'center',
                  marginBottom: '16px',
                }}
              >
                <div
                  style={{
                    width: '60px',
                    height: '60px',
                    borderRadius: '50%',
                    backgroundColor: '#0f766e',
                    color: '#ffffff',
                    fontWeight: 800,
                    fontSize: '20px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    margin: '0 auto 12px',
                  }}
                >
                  CHO
                </div>
                <div style={{ fontSize: '17px', fontWeight: 800, color: '#0f172a' }}>
                  CHO Sector Supervisor
                </div>
                <div style={{ fontSize: '13px', color: '#64748b', marginTop: '2px' }}>
                  Community Health Officer · MBMC Health Facility
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ padding: '14px', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>Active ASHA Workers</div>
                  <div style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a', marginTop: '2px' }}>
                    {workers.length} registered in sector
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleLogout}
                  style={{
                    marginTop: '12px',
                    padding: '12px',
                    backgroundColor: '#fef2f2',
                    color: '#b91c1c',
                    border: '1px solid #fecaca',
                    borderRadius: '10px',
                    fontSize: '14px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Sign Out
                </button>
              </div>
            </div>
          ) : currentRole === 'ASHA' ? (
            <AshaFieldWorkerApp onSwitchRole={() => setCurrentRole('CHO')} />
          ) : (
            <>
              <div
                style={{
                  backgroundColor: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '14px',
                  padding: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  marginBottom: '12px',
                }}
              >
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    backgroundColor: '#f0fdfa',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Building2 size={22} color="#0f766e" />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: '15.5px', fontWeight: 800, color: '#0f172a' }}>
                    Ayushman Arogya Mandir (HWC)
                  </div>
                  <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                    Community Health Officer View
                  </div>
                </div>
              </div>

              <div
                onClick={playVoiceBanner}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && playVoiceBanner()}
                style={{
                  backgroundColor: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                  borderRadius: '12px',
                  padding: '10px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '14px',
                  cursor: 'pointer',
                }}
              >
                <span style={{ fontSize: '13px', fontWeight: 700, color: '#166534' }}>
                  Listen to Sector Summary
                </span>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '50%',
                    backgroundColor: isSpeaking ? '#bbf7d0' : '#dcfce7',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Volume2 size={16} color="#15803d" />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', marginBottom: '16px' }}>
                <button
                  type="button"
                  onClick={() => setActiveTab('Overview')}
                  style={{
                    padding: '10px 6px',
                    borderRadius: '10px',
                    border: activeTab === 'Overview' ? '1px solid #0f766e' : '1px solid #e2e8f0',
                    backgroundColor: activeTab === 'Overview' ? '#0f766e' : '#ffffff',
                    color: activeTab === 'Overview' ? '#ffffff' : '#475569',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px',
                  }}
                >
                  <BarChart3 size={14} />
                  <span>Overview</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('Workers')}
                  style={{
                    padding: '10px 6px',
                    borderRadius: '10px',
                    border: activeTab === 'Workers' ? '1px solid #0f766e' : '1px solid #e2e8f0',
                    backgroundColor: activeTab === 'Workers' ? '#0f766e' : '#ffffff',
                    color: activeTab === 'Workers' ? '#ffffff' : '#475569',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px',
                  }}
                >
                  <Users size={14} />
                  <span>Workers ({workers.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('Referrals')}
                  style={{
                    padding: '10px 6px',
                    borderRadius: '10px',
                    border: activeTab === 'Referrals' ? '1px solid #0f766e' : '1px solid #e2e8f0',
                    backgroundColor: activeTab === 'Referrals' ? '#0f766e' : '#ffffff',
                    color: activeTab === 'Referrals' ? '#ffffff' : '#475569',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '5px',
                  }}
                >
                  <AlertTriangle size={14} />
                  <span>Referrals ({overviewStats.pendingReferrals})</span>
                </button>
              </div>

              {activeTab === 'Workers' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {workers.length === 0 && sectorStatus === 'ready' && (
                    <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '13px', border: '1px solid #e2e8f0', borderRadius: '12px' }}>
                      No ASHA workers found in your sector.
                    </div>
                  )}
                  {workers.map((worker) => (
                    <div
                      key={worker.id}
                      style={{
                        backgroundColor: '#ffffff',
                        borderRadius: '14px',
                        border: '1px solid #e2e8f0',
                        padding: '14px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                          <div
                            style={{
                              width: '40px',
                              height: '40px',
                              borderRadius: '50%',
                              backgroundColor: worker.avatarBg,
                              color: worker.avatarColor,
                              fontWeight: 800,
                              fontSize: '14px',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            {worker.avatar}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>{worker.name}</div>
                            <div style={{ fontSize: '12px', color: '#64748b' }}>
                              {worker.village} · {worker.phone}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedWorker(worker)}
                          style={{
                            backgroundColor: '#f1f5f9',
                            color: '#0f766e',
                            border: '1px solid #cbd5e1',
                            borderRadius: '8px',
                            padding: '6px 10px',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          Details
                        </button>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', textAlign: 'center', borderTop: '1px solid #f1f5f9', paddingTop: '10px' }}>
                        <div>
                          <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>{worker.families}</div>
                          <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Families</div>
                        </div>
                        <div style={{ borderLeft: '1px solid #f1f5f9', borderRight: '1px solid #f1f5f9' }}>
                          <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>{worker.surveys}</div>
                          <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Surveys</div>
                        </div>
                        <div>
                          <div style={{ fontSize: '16px', fontWeight: 800, color: worker.referrals > 0 ? '#dc2626' : '#0f172a' }}>
                            {worker.referrals}
                          </div>
                          <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Referrals</div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {activeTab === 'Overview' && (
                <div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '14px' }}>
                    <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                      <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>Registered Families</div>
                      <div style={{ fontSize: '22px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>
                        {overviewStats.totalFamilies}
                      </div>
                    </div>
                    <div style={{ backgroundColor: '#f0fdf4', padding: '12px', borderRadius: '12px', border: '1px solid #bbf7d0' }}>
                      <div style={{ fontSize: '11.5px', color: '#166534', fontWeight: 600 }}>Pregnant Beneficiaries</div>
                      <div style={{ fontSize: '22px', fontWeight: 800, color: '#15803d', marginTop: '4px' }}>
                        {overviewStats.totalPregnant}
                      </div>
                    </div>
                    <div style={{ backgroundColor: '#eff6ff', padding: '12px', borderRadius: '12px', border: '1px solid #bfdbfe' }}>
                      <div style={{ fontSize: '11.5px', color: '#1e40af', fontWeight: 600 }}>Chronic Care (NCD)</div>
                      <div style={{ fontSize: '22px', fontWeight: 800, color: '#1d4ed8', marginTop: '4px' }}>
                        {overviewStats.totalNcd}
                      </div>
                    </div>
                    <div style={{ backgroundColor: '#fef2f2', padding: '12px', borderRadius: '12px', border: '1px solid #fecaca' }}>
                      <div style={{ fontSize: '11.5px', color: '#991b1b', fontWeight: 600 }}>Pending Referrals</div>
                      <div style={{ fontSize: '22px', fontWeight: 800, color: '#dc2626', marginTop: '4px' }}>
                        {overviewStats.pendingReferrals}
                      </div>
                    </div>
                  </div>

                  <div style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
                    <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0f172a', marginBottom: '10px' }}>
                      Surveys by Area
                    </div>
                    {(() => {
                      const maxSurveys = Math.max(1, ...workers.map((x) => x.surveys));
                      return workers.map((w) => (
                        <div key={w.id} style={{ marginBottom: '10px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 600, marginBottom: '4px' }}>
                            <span>{w.village} ({w.name})</span>
                            <span>{w.surveys} surveys</span>
                          </div>
                          <div style={{ height: '6px', backgroundColor: '#f1f5f9', borderRadius: '3px', overflow: 'hidden' }}>
                            <div
                              style={{
                                height: '100%',
                                width: `${Math.min(100, Math.round((w.surveys / maxSurveys) * 100))}%`,
                                backgroundColor: '#0f766e',
                                borderRadius: '3px',
                              }}
                            />
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                </div>
              )}

              {activeTab === 'Referrals' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {sectorStatus === 'ready' && criticalReferrals.length === 0 && (
                    <div style={{ padding: '18px', textAlign: 'center', color: '#065f46', fontWeight: 700, fontSize: '13px', border: '1px solid #a7f3d0', borderRadius: '12px', backgroundColor: '#ecfdf5' }}>
                      No pending referrals in your sector.
                    </div>
                  )}
                  {criticalReferrals.map((ref) => {
                    const isApproved = approvedReferralIds.has(ref.id);
                    return (
                      <div
                        key={ref.id}
                        style={{
                          backgroundColor: '#ffffff',
                          borderRadius: '14px',
                          border: isApproved ? '1px solid #a7f3d0' : '1px solid #fecaca',
                          padding: '14px',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px', gap: '8px' }}>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>{ref.name}</span>
                              <span style={{ fontSize: '11px', fontWeight: 700, backgroundColor: '#f1f5f9', color: '#475569', padding: '2px 6px', borderRadius: '4px' }}>
                                {ref.age} yrs · {ref.gender}
                              </span>
                            </div>
                            <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                              House #{ref.houseNo} · {ref.village} · ASHA: {ref.workerName}
                            </div>
                          </div>

                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              color: isApproved ? '#065f46' : '#991b1b',
                              backgroundColor: isApproved ? '#d1fae5' : '#fee2e2',
                              padding: '3px 8px',
                              borderRadius: '9999px',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {isApproved ? 'Verified' : `${ref.daysLeft}d left`}
                          </span>
                        </div>

                        <div style={{ backgroundColor: '#fff1f2', padding: '9px 11px', borderRadius: '8px', marginBottom: '10px' }}>
                          <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#9f1239' }}>{ref.reason}</div>
                          <div style={{ fontSize: '11.5px', color: '#be123c', marginTop: '2px' }}>Details: {ref.vitals}</div>
                        </div>

                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {ref.phone && (
                            <a
                              href={`tel:${ref.phone}`}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                backgroundColor: '#f0f9ff',
                                color: '#0369a1',
                                border: '1px solid #bae6fd',
                                borderRadius: '8px',
                                padding: '8px 11px',
                                fontSize: '12px',
                                fontWeight: 700,
                                textDecoration: 'none',
                              }}
                            >
                              <PhoneCall size={14} />
                              <span>Call</span>
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setValidationTarget(ref);
                              setValidationNote('');
                            }}
                            style={{
                              flex: 1,
                              backgroundColor: '#0f766e',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: '8px',
                              padding: '8px 12px',
                              fontSize: '12.5px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '6px',
                            }}
                          >
                            <Stethoscope size={14} />
                            <span>Review &amp; Verify</span>
                          </button>

                          {!isApproved && (
                            <button
                              type="button"
                              onClick={() => handleApproveReferral(ref.id, '')}
                              style={{
                                backgroundColor: '#dcfce7',
                                color: '#15803d',
                                border: '1px solid #86efac',
                                borderRadius: '8px',
                                padding: '8px 12px',
                                fontSize: '12.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px',
                              }}
                            >
                              <Check size={14} />
                              <span>Approve</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </main>

        <nav
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            height: '62px',
            backgroundColor: '#ffffff',
            borderTop: '1px solid #e2e8f0',
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            alignItems: 'center',
            zIndex: 30,
          }}
        >
          <button
            type="button"
            onClick={() => setBottomNav('dashboard')}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '3px',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: bottomNav === 'dashboard' ? '#0f766e' : '#64748b',
            }}
          >
            <ClipboardCheck size={18} />
            <span style={{ fontSize: '11px', fontWeight: 700 }}>Dashboard</span>
          </button>

          <button
            type="button"
            onClick={() => setBottomNav('profile')}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '3px',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: bottomNav === 'profile' ? '#0f766e' : '#64748b',
            }}
          >
            <User size={18} />
            <span style={{ fontSize: '11px', fontWeight: 700 }}>Profile</span>
          </button>
        </nav>

        {selectedWorker && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.5)',
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'center',
              zIndex: 100,
            }}
            onClick={() => setSelectedWorker(null)}
          >
            <div
              style={{
                backgroundColor: '#ffffff',
                width: '100%',
                maxWidth: '520px',
                borderTopLeftRadius: '18px',
                borderTopRightRadius: '18px',
                padding: '20px',
                maxHeight: '85vh',
                overflowY: 'auto',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                <div>
                  <h3 style={{ fontSize: '17px', fontWeight: 800, color: '#0f172a', margin: 0 }}>{selectedWorker.name}</h3>
                  <p style={{ fontSize: '12.5px', color: '#64748b', margin: '2px 0 0' }}>
                    {selectedWorker.village} · {selectedWorker.phone}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedWorker(null)}
                  style={{ width: '32px', height: '32px', borderRadius: '50%', backgroundColor: '#f1f5f9', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                >
                  <X size={16} color="#64748b" />
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '16px' }}>
                <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '10px' }}>
                  <div style={{ fontSize: '11px', color: '#64748b' }}>Registered Families</div>
                  <div style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>{selectedWorker.families}</div>
                </div>
                <div style={{ backgroundColor: '#f0fdf4', padding: '12px', borderRadius: '10px' }}>
                  <div style={{ fontSize: '11px', color: '#166534' }}>Surveys Completed</div>
                  <div style={{ fontSize: '20px', fontWeight: 800, color: '#15803d' }}>{selectedWorker.surveys}</div>
                </div>
                <div style={{ backgroundColor: '#fef2f2', padding: '12px', borderRadius: '10px' }}>
                  <div style={{ fontSize: '11px', color: '#991b1b' }}>Pending Referrals</div>
                  <div style={{ fontSize: '20px', fontWeight: 800, color: '#dc2626' }}>{selectedWorker.referrals}</div>
                </div>
                <div style={{ backgroundColor: '#eff6ff', padding: '12px', borderRadius: '10px' }}>
                  <div style={{ fontSize: '11px', color: '#1e40af' }}>Last Activity</div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#1d4ed8', marginTop: '4px' }}>{selectedWorker.lastActive}</div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px' }}>
                {selectedWorker.phone && (
                  <a
                    href={`tel:${selectedWorker.phone.replace(/[^0-9+]/g, '')}`}
                    style={{
                      flex: 1,
                      backgroundColor: '#0f766e',
                      color: '#ffffff',
                      borderRadius: '10px',
                      padding: '11px',
                      fontSize: '13.5px',
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      textDecoration: 'none',
                    }}
                  >
                    <PhoneCall size={15} />
                    <span>Call Worker</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => navigate('/mbmc/assignments')}
                  style={{
                    flex: 1,
                    backgroundColor: '#f1f5f9',
                    color: '#0f172a',
                    border: '1px solid #cbd5e1',
                    borderRadius: '10px',
                    padding: '11px',
                    fontSize: '13.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Open Assignments
                </button>
              </div>
            </div>
          </div>
        )}

        {validationTarget && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.5)',
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'center',
              zIndex: 100,
            }}
            onClick={() => setValidationTarget(null)}
          >
            <div
              style={{
                backgroundColor: '#ffffff',
                width: '100%',
                maxWidth: '520px',
                borderTopLeftRadius: '18px',
                borderTopRightRadius: '18px',
                padding: '20px',
                maxHeight: '85vh',
                overflowY: 'auto',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <div>
                  <h3 style={{ fontSize: '17px', fontWeight: 800, color: '#0f172a', margin: 0 }}>
                    Referral Verification &amp; Transport
                  </h3>
                  <p style={{ fontSize: '12.5px', color: '#64748b', margin: '2px 0 0' }}>
                    {validationTarget.name} ({validationTarget.age} yrs · {validationTarget.gender})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setValidationTarget(null)}
                  style={{ width: '32px', height: '32px', borderRadius: '50%', backgroundColor: '#f1f5f9', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                >
                  <X size={16} color="#64748b" />
                </button>
              </div>

              <div style={{ backgroundColor: '#fff1f2', padding: '12px', borderRadius: '10px', marginBottom: '12px' }}>
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#9f1239' }}>{validationTarget.reason}</div>
                <div style={{ fontSize: '11.5px', color: '#be123c', marginTop: '3px' }}>Details: {validationTarget.vitals}</div>
              </div>

              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Supervisor / Transport Note
                </label>
                <textarea
                  rows={3}
                  value={validationNote}
                  onChange={(e) => setValidationNote(e.target.value)}
                  placeholder="e.g. Arrange 108 ambulance to referral hospital"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '13px',
                    fontFamily: 'inherit',
                    resize: 'vertical',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              {showNotesSuccess ? (
                <div style={{ padding: '12px', backgroundColor: '#dcfce7', color: '#15803d', borderRadius: '10px', fontWeight: 700, textAlign: 'center', fontSize: '14px' }}>
                  Referral verified
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleSaveValidation}
                  style={{
                    width: '100%',
                    backgroundColor: '#0f766e',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: '10px',
                    padding: '12px',
                    fontSize: '14px',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  Confirm &amp; Verify Referral
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
