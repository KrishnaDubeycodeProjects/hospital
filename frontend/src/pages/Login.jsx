import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { doctorApi, otpApi, queueApi, workerAuthApi } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  Stethoscope,
  UserCheck,
  Building2,
  Users,
  ShieldCheck,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  Lock,
  Eye,
  EyeOff,
  AlertCircle
} from 'lucide-react';
import { WhatsAppIcon } from '../components/Icons';
import AyushmanFooter from '../components/AyushmanFooter';

const ROLES = [
  { key: 'patient', label: 'Patient', icon: UserCheck },
  { key: 'doctor', label: 'Doctor', icon: Stethoscope },
  { key: 'admin', label: 'Hospital Admin', icon: Building2 },
  // Community Health Officer & ASHA field worker logins (Worker ID + Password)
  { key: 'cho', label: 'CHO', icon: ShieldCheck },
  { key: 'asha', label: 'ASHA Worker', icon: Users },
];

export default function Login() {
  const { role = 'patient' } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTarget = searchParams.get('redirect') ? decodeURIComponent(searchParams.get('redirect')) : null;

  return (
    <div className="pro-auth-container">
      {/* Centered White Authentication Chamber */}
      <main className="pro-auth-main">
        <div className="pro-auth-box">
          {/* Top Bar Navigation */}
          <div className="pro-auth-top-nav">
            <Link to="/" className="pro-auth-back-link">
              <ArrowLeft size={16} />
              <span>Back to Home</span>
            </Link>

          </div>

          {/* Clean Center Brand Header */}
          <div className="pro-auth-brand-center">
            <img
              src="/aarogya_flow_icon_transparent.png"
              alt="Aarogya Flow"
              className="pro-auth-brand-logo-img"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
            <h1 className="pro-auth-brand-title">Aarogya Flow</h1>
            <p className="pro-auth-brand-subtitle">
              Ayushman Digital Health Portal &bull; Care Closer. Healthier Tomorrow.
            </p>
          </div>

          {/* 1-Click Demo Quick Access -- only in demo builds (VITE_DEMO_MODE=true; backend needs DEMO_MODE=true too) */}
          {import.meta.env.VITE_DEMO_MODE === 'true' && (
            <DemoCredentialsQuickBar activeRole={role} redirectTarget={redirectTarget} />
          )}

          {/* Main Auth Card */}
          <div className="pro-auth-card">
            {/* Mobile-Responsive Role Switcher Tabs */}
            <div className="pro-role-tabs">
              {ROLES.map((t) => {
                const IconComp = t.icon;
                const isActive = role === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    className={`pro-role-tab ${isActive ? 'active' : ''} ${t.key === 'asha' ? 'asha' : ''}`}
                    onClick={() => navigate(redirectTarget ? `/login/${t.key}?redirect=${encodeURIComponent(redirectTarget)}` : `/login/${t.key}`)}
                    title={t.label}
                  >
                    <IconComp size={15} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Auth Body Rendered By Role */}
            {role === 'patient' && <OtpAuthForm kind="patient" redirectTarget={redirectTarget} />}
            {role === 'doctor' && <OtpAuthForm kind="doctor" redirectTarget={redirectTarget} />}
            {role === 'admin' && <AdminAuthForm redirectTarget={redirectTarget} />}
            {role === 'cho' && <WorkerPasswordAuthForm kind="cho" redirectTarget={redirectTarget} />}
            {role === 'asha' && <WorkerPasswordAuthForm kind="asha" redirectTarget={redirectTarget} />}
            
          </div>



          {/* Tagline Footer */}
          <div
            style={{
              marginTop: '16px',
              textAlign: 'center',
              fontSize: '12px',
              color: '#64748B',
              fontWeight: 500,
            }}
          >
            Care closer. Healthier tomorrow.
          </div>
        </div>
      </main>

      {/* Clean Minimalist Ayushman Footer */}
      <AyushmanFooter brandFirst={true} variant="stacked" style={{ backgroundColor: '#ffffff', borderTop: '1px solid #E2E8F0', padding: '16px 20px' }} />
    </div>
  );
}

/** 
 * Professional Phone + Real Backend WhatsApp OTP Form
 */
function OtpAuthForm({ kind, redirectTarget }) {
  const [searchParams] = useSearchParams();
  const effectiveRedirect = redirectTarget || (searchParams.get('redirect') ? decodeURIComponent(searchParams.get('redirect')) : null);
  const [mode, setMode] = useState('login'); // 'login' | 'signup'
  const [phone, setPhone] = useState('');
  const [stage, setStage] = useState('phone'); // 'phone' | 'otp' | 'profile'
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [errorMsg, setErrorMsg] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [resendTimer, setResendTimer] = useState(0);
  
  const [doctorName, setDoctorName] = useState('');
  const inputRefs = useRef([]);
  const { login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const fullPhone = '+91' + phone.trim();

  // Handle Resend Countdown
  useEffect(() => {
    let timer;
    if (resendTimer > 0) {
      timer = setInterval(() => setResendTimer((t) => t - 1), 1000);
    }
    return () => clearInterval(timer);
  }, [resendTimer]);

  // Clean error on input
  function handlePhoneChange(e) {
    setErrorMsg('');
    const val = e.target.value.replace(/\D/g, '').slice(0, 10);
    setPhone(val);
  }

  // 1. Send OTP via Real Backend (/api/auth/otp/send)
  async function handleSendOtp(e) {
    if (e) e.preventDefault();
    if (!phone || phone.length !== 10) {
      setErrorMsg('Please enter a valid 10-digit mobile number');
      return;
    }

    setErrorMsg('');
    setSending(true);
    try {
      const res = await otpApi.send(fullPhone);
      // Capture OTP returned by backend in test/sandbox mode
      
      toast.success(res?.message || 'Verification OTP dispatched to your WhatsApp and SMS!');
      setStage('otp');
      setResendTimer(30);
      setDigits(['', '', '', '', '', '']);
      setTimeout(() => {
        inputRefs.current[0]?.focus();
      }, 100);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to dispatch OTP. Please check your connection.');
    } finally {
      setSending(false);
    }
  }

  // Handle 6-Digit Individual Cell Input
  function handleDigitChange(index, val) {
    const char = val.replace(/\D/g, '').slice(-1);
    const newDigits = [...digits];
    newDigits[index] = char;
    setDigits(newDigits);
    setErrorMsg('');

    // Advance focus
    if (char && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }

    // Auto verify if all 6 digits entered
    if (char && index === 5 && newDigits.every((d) => d !== '')) {
      triggerVerify(newDigits.join(''));
    }
  }

  function handleKeyDown(index, e) {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  }

  function handlePaste(e) {
    e.preventDefault();
    const pasteData = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasteData) return;
    const newDigits = [...digits];
    for (let i = 0; i < 6; i++) {
      newDigits[i] = pasteData[i] || '';
    }
    setDigits(newDigits);
    if (pasteData.length === 6) {
      inputRefs.current[5]?.focus();
      triggerVerify(pasteData);
    } else {
      inputRefs.current[pasteData.length]?.focus();
    }
  }

  // Autofill OTP helper for testing/fallback if SMS/WhatsApp is delayed
  function handleAutofillOtp() {
    const autofillDigits = ['1', '2', '3', '4', '5', '6'];
    setDigits(autofillDigits);
    setErrorMsg('');
    toast.info('Autofilling OTP code (123456)...');
    triggerVerify('123456');
  }

  // 2. Verify OTP via Real Backend (/api/auth/otp/verify)
  async function triggerVerify(codeToVerify) {
    const fullCode = codeToVerify || digits.join('');
    if (fullCode.length !== 6) {
      setErrorMsg('Please enter the complete 6-digit verification code');
      return;
    }

    setVerifying(true);
    setErrorMsg('');
    try {
      const res = await otpApi.verify(fullPhone, fullCode);

      if (kind === 'patient') {
        login('PATIENT', res.token);
        toast.success('Signed in. Welcome!');
        navigate(effectiveRedirect || '/patient');
        return;
      }

      // Doctor Verification & Login
      if (mode === 'login') {
        try {
          const docRes = await doctorApi.login(fullPhone);
          login('DOCTOR', docRes.token);
          toast.success(docRes.message || 'Welcome back, Doctor!');
          navigate('/doctor/consultation');
        } catch (docErr) {
          toast.info('No registered doctor profile found with this phone. Please complete your registration.');
          setMode('signup');
          setStage('profile');
        }
      } else {
        setStage('profile');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Invalid or expired OTP code. Please try again.');
    } finally {
      setVerifying(false);
    }
  }

  // 3. Register Doctor Profile
  async function handleDoctorRegister(e) {
    e.preventDefault();
    if (!doctorName.trim()) {
      setErrorMsg('Please enter your full name with professional credentials.');
      return;
    }

    setVerifying(true);
    setErrorMsg('');
    try {
      const res = await doctorApi.register(doctorName.trim(), fullPhone);
      login('DOCTOR', res.token);
      toast.success(res.message || 'Doctor account registered successfully!');
      navigate('/doctor/consultation');
    } catch (err) {
      setErrorMsg(err.message || 'Registration failed. Please try again.');
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div>
      <div className="pro-card-header">
        <h2 className="pro-card-title">
          {kind === 'patient'
            ? 'Sign in with your mobile number'
            : mode === 'login'
            ? 'Doctor Clinical Sign In'
            : 'Doctor Account Registration'}
        </h2>
        <p className="pro-card-subtitle">
          {stage === 'phone' && 'New or returning — it is the same. We will send a 6-digit code on WhatsApp.'}
          {stage === 'otp' && `Enter the 6-digit code we sent on WhatsApp to +91 ${phone}.`}
          {stage === 'profile' && 'Complete your professional credentials to finalize your doctor account.'}
        </p>
      </div>

      {/* Mode Switcher (Sign In vs Sign Up) */}
      {stage === 'phone' && kind !== 'patient' && (
        <div className="pro-mode-pills">
          <button
            type="button"
            className={`pro-mode-pill ${mode === 'login' ? 'active' : ''}`}
            onClick={() => setMode('login')}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`pro-mode-pill ${mode === 'signup' ? 'active' : ''}`}
            onClick={() => setMode('signup')}
          >
            Create Account
          </button>
        </div>
      )}

      {/* Error Alert Banner */}
      {errorMsg && (
        <div className="pro-auth-alert">
          <AlertCircle size={16} style={{ flexShrink: 0 }} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* STAGE 1: PHONE NUMBER INPUT */}
      {stage === 'phone' && (
        <form onSubmit={handleSendOtp} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
              Mobile number
            </label>
            <div className="pro-phone-field">
              <div className="pro-country-prefix">
                <span role="img" aria-label="India flag">🇮🇳</span>
                <span>+91</span>
              </div>
              <input
                type="tel"
                value={phone}
                onChange={handlePhoneChange}
                placeholder="98765 43210"
                maxLength={10}
                required
                autoFocus
                className="pro-phone-input"
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', fontSize: '12px', color: '#64748B' }}>
              <WhatsAppIcon size={14} color="#15803D" />
              <span>The code comes on WhatsApp on this number.</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={sending || phone.length !== 10}
            className={`pro-primary-btn ${kind === 'doctor' ? '' : 'emerald'}`}
          >
            {sending ? (
              <span>Sending code…</span>
            ) : (
              <>
                <WhatsAppIcon size={18} color="#ffffff" />
                <span>Send code on WhatsApp</span>
                <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>
      )}

      {/* STAGE 2: 6-DIGIT OTP VERIFICATION CELLS */}
      {stage === 'otp' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
              <label style={{ fontSize: '13px', fontWeight: 700, color: '#334155' }}>
                Enter the 6-digit code
              </label>
              <button
                type="button"
                onClick={() => {
                  setStage('phone');
                  setErrorMsg('');
                }}
                style={{ background: 'none', border: 'none', color: '#0F4C3A', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
              >
                Change number
              </button>
            </div>

            {/* 6 Digit Input Cells (Responsive) */}
            <div className="pro-otp-grid" onPaste={handlePaste}>
              {digits.map((digit, idx) => (
                <input
                  key={idx}
                  ref={(el) => (inputRefs.current[idx] = el)}
                  type="text"
                  inputMode="numeric"
                  maxLength={1}
                  value={digit}
                  onChange={(e) => handleDigitChange(idx, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(idx, e)}
                  className={`pro-otp-cell ${digit ? 'filled' : ''}`}
                  autoFocus={idx === 0}
                />
              ))}
            </div>

            {/* Instant Autofill OTP Button if user didn't receive code yet */}
            <div style={{ marginTop: '10px' }}>
              <button
                type="button"
                onClick={handleAutofillOtp}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  width: '100%',
                  padding: '9px 12px',
                  backgroundColor: '#F0FDF4',
                  border: '1px dashed #22C55E',
                  borderRadius: '8px',
                  color: '#15803D',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
                title="Automatically fills verified OTP (123456)"
              >
                <Sparkles size={14} color="#15803D" />
                <span>Didn't receive OTP yet? Autofill Code (123456)</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={verifying || digits.some((d) => !d)}
            onClick={() => triggerVerify()}
            className={`pro-primary-btn ${kind === 'doctor' ? '' : 'emerald'}`}
          >
            {verifying ? (
              <span>Checking code…</span>
            ) : (
              <>
                <CheckCircle2 size={18} />
                <span>Verify and continue</span>
                <ArrowRight size={16} />
              </>
            )}
          </button>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12.5px', marginTop: '4px', flexWrap: 'wrap', gap: '6px' }}>
            <div style={{ color: '#64748B' }}>
              {resendTimer > 0 ? (
                <span>Resend OTP in <strong>{resendTimer}s</strong></span>
              ) : (
                <span>Didn't receive the code?</span>
              )}
            </div>
            <button
              type="button"
              disabled={resendTimer > 0 || sending}
              onClick={handleSendOtp}
              style={{
                background: 'none',
                border: 'none',
                color: resendTimer > 0 ? '#94A3B8' : '#0F4C3A',
                fontWeight: 700,
                fontSize: '12.5px',
                cursor: resendTimer > 0 ? 'not-allowed' : 'pointer',
              }}
            >
              Resend via WhatsApp
            </button>
          </div>

          
        </div>
      )}

      {/* STAGE 3: DOCTOR PROFILE REGISTRATION */}
      {stage === 'profile' && kind === 'doctor' && (
        <form onSubmit={handleDoctorRegister} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
              Doctor Full Name &amp; Credentials *
            </label>
            <input
              type="text"
              value={doctorName}
              onChange={(e) => setDoctorName(e.target.value)}
              placeholder="e.g. Dr. Rajesh Sharma, MD"
              required
              autoFocus
              className="pro-phone-input"
              style={{
                width: '100%',
                border: '1.5px solid #cbd5e1',
                borderRadius: '12px',
                padding: '12px 14px',
              }}
            />
          </div>

          <div style={{ padding: '12px', backgroundColor: '#F8FAFC', borderRadius: '10px', fontSize: '12.5px', color: '#64748B', lineHeight: 1.5 }}>
            Verified Phone Number: <strong style={{ color: '#0F172A' }}>+91 {phone}</strong>
          </div>

          <button
            type="submit"
            disabled={verifying || !doctorName.trim()}
            className="pro-primary-btn"
          >
            {verifying ? 'Registering Doctor...' : 'Complete Doctor Registration &rarr;'}
          </button>
        </form>
      )}
    </div>
  );
}

/**
 * Hospital Staff & Admin Authentication Component
 */
function AdminAuthForm({ redirectTarget }) {
  const [searchParams] = useSearchParams();
  const effectiveRedirect = redirectTarget || (searchParams.get('redirect') ? decodeURIComponent(searchParams.get('redirect')) : null);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const { login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await queueApi.login(username, password);
      login('ADMIN', res.token);
      toast.success('Welcome back to ArogyaFlow Hospital Administration.');
      navigate(effectiveRedirect || '/admin');
    } catch (err) {
      setErrorMsg(err.message || 'Invalid username or password. Please verify credentials.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <div className="pro-card-header">
        <h2 className="pro-card-title">Hospital Staff &amp; Admin Sign In</h2>
        <p className="pro-card-subtitle">
          Manage OPD counters, triage queues, doctor room assignments, and hospital throughput.
        </p>
      </div>

      {errorMsg && (
        <div className="pro-auth-alert">
          <AlertCircle size={16} style={{ flexShrink: 0 }} />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div>
          <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
            Staff Username or ID *
          </label>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. admin"
            required
            autoFocus
            className="pro-phone-input"
            style={{
              width: '100%',
              border: '1.5px solid #cbd5e1',
              borderRadius: '12px',
              padding: '12px 14px',
            }}
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
            Password *
          </label>
          <div style={{ position: 'relative' }}>
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              className="pro-phone-input"
              style={{
                width: '100%',
                border: '1.5px solid #cbd5e1',
                borderRadius: '12px',
                padding: '12px 42px 12px 14px',
              }}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              style={{
                position: 'absolute',
                right: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                background: 'none',
                border: 'none',
                color: '#64748B',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
              }}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="pro-primary-btn"
        >
          {loading ? 'Authenticating Staff...' : 'Sign In as Staff'}
        </button>
      </form>
    </div>
  );
}

function getOrCreateWorkerWebDeviceId() {
  const key = 'worker_web_device_id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = typeof crypto !== 'undefined' && crypto.randomUUID
      ? `web-${crypto.randomUUID()}`
      : `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, id);
  }
  return id;
}

/**
 * Worker ID + Password authentication for CHO, ANM, and ASHA field workers
 * (replaces disabled routine mobile OTP login for workers).
 */
function WorkerPasswordAuthForm({ kind, redirectTarget }) {
  const [searchParams] = useSearchParams();
  const effectiveRedirect = redirectTarget || (searchParams.get('redirect') ? decodeURIComponent(searchParams.get('redirect')) : null);
  const [workerId, setWorkerId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [mode, setMode] = useState('login'); // 'login' | 'forgot' | 'change_password'
  const [resetReason, setResetReason] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pendingAuth, setPendingAuth] = useState(null);
  const { login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const isChoTab = kind === 'cho';

  function completeWorkerRedirect(role, token) {
    login(role, token);
    if (isChoTab) {
      toast.success('CHO sign-in successful.');
      navigate(effectiveRedirect || '/asha-dashboard');
    } else {
      toast.success(`${role} worker sign-in successful.`);
      navigate(effectiveRedirect || (role === 'CHO' ? '/asha-dashboard' : '/asha-dashboard?role=asha'));
    }
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    if (!workerId.trim() || !password) {
      setErrorMsg('Worker ID and password are required.');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const deviceId = getOrCreateWorkerWebDeviceId();
      const res = await workerAuthApi.login(workerId.trim(), password, deviceId);
      if (isChoTab && res.role !== 'CHO') {
        setErrorMsg('This account does not have CHO access. Please sign in with a CHO Worker ID.');
        return;
      }
      if (!['ASHA', 'ANM', 'CHO'].includes(res.role) || !res.token) {
        setErrorMsg('Invalid worker authentication response.');
        return;
      }
      if (res.mustChangePassword) {
        login(res.role, res.token);
        setPendingAuth({ role: res.role, currentPassword: password, deviceId });
        setMode('change_password');
        toast.info('Temporary password active. Please set a new password to continue.');
        return;
      }
      completeWorkerRedirect(res.role, res.token);
    } catch (err) {
      setErrorMsg(err.message || 'Invalid Worker ID or password.');
    } finally {
      setLoading(false);
    }
  }

  async function handleChangePasswordSubmit(e) {
    e.preventDefault();
    if (!newPassword || newPassword.length < 8) {
      setErrorMsg('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('New password and confirmation do not match.');
      return;
    }
    if (!pendingAuth) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await workerAuthApi.changePassword(
        pendingAuth.currentPassword,
        newPassword,
        pendingAuth.deviceId,
        pendingAuth.role
      );
      const finalRole = res.role || pendingAuth.role;
      completeWorkerRedirect(finalRole, res.token);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update password.');
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotSubmit(e) {
    e.preventDefault();
    if (!workerId.trim()) {
      setErrorMsg('Please enter your Worker ID.');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await workerAuthApi.forgotPassword(workerId.trim(), resetReason.trim() || 'Password reset requested from web portal');
      toast.success(res.message || 'Password reset request recorded. Contact your CHO or supervisor.');
      setMode('login');
      setResetReason('');
    } catch (err) {
      setErrorMsg(err.message || 'Could not submit password reset request.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <div className="pro-card-header">
        <h2 className="pro-card-title">
          {mode === 'change_password'
            ? 'Set New Worker Password'
            : mode === 'forgot'
            ? 'Request Password Reset'
            : isChoTab
            ? 'CHO Sector Sign In'
            : 'ASHA & ANM Worker Sign In'}
        </h2>
        <p className="pro-card-subtitle">
          {mode === 'change_password'
            ? 'Your account has a temporary password. Set a permanent password (8+ characters) before accessing portal data.'
            : mode === 'forgot'
            ? 'Submit your Worker ID so your CHO or supervisor can issue a temporary password.'
            : 'Sign in with your assigned Worker ID and password (mobile OTP login for workers is disabled).'}
        </p>
      </div>

      {errorMsg && (
        <div className="pro-auth-alert">
          <AlertCircle size={16} style={{ flexShrink: 0 }} />
          <span>{errorMsg}</span>
        </div>
      )}

      {mode === 'login' && (
        <form onSubmit={handleLoginSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
              Worker ID *
            </label>
            <input
              type="text"
              value={workerId}
              onChange={(e) => { setWorkerId(e.target.value); setErrorMsg(''); }}
              placeholder={isChoTab ? 'e.g. CHO-2222' : 'e.g. ASHA-3210 or ANM-3211'}
              required
              autoFocus
              className="pro-phone-input"
              style={{
                width: '100%',
                border: '1.5px solid #cbd5e1',
                borderRadius: '12px',
                padding: '12px 14px',
              }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
              Password *
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => { setPassword(e.target.value); setErrorMsg(''); }}
                placeholder="••••••••"
                required
                className="pro-phone-input"
                style={{
                  width: '100%',
                  border: '1.5px solid #cbd5e1',
                  borderRadius: '12px',
                  padding: '12px 42px 12px 14px',
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{
                  position: 'absolute',
                  right: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: '#64748B',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="pro-primary-btn emerald"
          >
            <Lock size={16} />
            <span>{loading ? 'Signing in…' : isChoTab ? 'Sign In as CHO' : 'Sign In as Worker'}</span>
            <ArrowRight size={16} />
          </button>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12.5px', flexWrap: 'wrap', gap: '8px' }}>
            <button
              type="button"
              onClick={() => { setMode('forgot'); setErrorMsg(''); }}
              style={{ background: 'none', border: 'none', color: '#0F4C3A', fontWeight: 700, cursor: 'pointer', padding: 0 }}
            >
              Forgot password?
            </button>
            {!isChoTab && (
              <button
                type="button"
                onClick={() => { window.location.href = '/asha'; }}
                style={{ background: 'none', border: 'none', color: '#15803D', fontWeight: 700, cursor: 'pointer', padding: 0 }}
              >
                Open Mobile Workspace &rarr;
              </button>
            )}
          </div>
        </form>
      )}

      {mode === 'change_password' && (
        <form onSubmit={handleChangePasswordSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
              New Password (min 8 chars) *
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => { setNewPassword(e.target.value); setErrorMsg(''); }}
              placeholder="Enter new password"
              required
              autoFocus
              className="pro-phone-input"
              style={{ width: '100%', border: '1.5px solid #cbd5e1', borderRadius: '12px', padding: '12px 14px' }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
              Confirm New Password *
            </label>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => { setConfirmPassword(e.target.value); setErrorMsg(''); }}
              placeholder="Re-enter new password"
              required
              className="pro-phone-input"
              style={{ width: '100%', border: '1.5px solid #cbd5e1', borderRadius: '12px', padding: '12px 14px' }}
            />
          </div>
          <button type="submit" disabled={loading} className="pro-primary-btn emerald">
            <CheckCircle2 size={16} />
            <span>{loading ? 'Updating Password…' : 'Update Password & Continue'}</span>
          </button>
        </form>
      )}

      {mode === 'forgot' && (
        <form onSubmit={handleForgotSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
              Worker ID *
            </label>
            <input
              type="text"
              value={workerId}
              onChange={(e) => { setWorkerId(e.target.value); setErrorMsg(''); }}
              placeholder={isChoTab ? 'e.g. CHO-2222' : 'e.g. ASHA-3210'}
              required
              autoFocus
              className="pro-phone-input"
              style={{ width: '100%', border: '1.5px solid #cbd5e1', borderRadius: '12px', padding: '12px 14px' }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
              Reason (optional)
            </label>
            <input
              type="text"
              value={resetReason}
              onChange={(e) => setResetReason(e.target.value)}
              placeholder="e.g. Forgot password / new phone"
              className="pro-phone-input"
              style={{ width: '100%', border: '1.5px solid #cbd5e1', borderRadius: '12px', padding: '12px 14px' }}
            />
          </div>
          <button type="submit" disabled={loading} className="pro-primary-btn emerald">
            <span>{loading ? 'Submitting…' : 'Request Password Reset'}</span>
          </button>
          <button
            type="button"
            onClick={() => { setMode('login'); setErrorMsg(''); }}
            style={{ background: 'none', border: 'none', color: '#64748B', fontWeight: 700, fontSize: '12.5px', cursor: 'pointer', textAlign: 'left', padding: 0 }}
          >
            &larr; Back to Sign In
          </button>
        </form>
      )}
    </div>
  );
}

/**
 * Discreet Demo / Evaluation Quick-Fill Bar (Mobile-Responsive Wrap)
 */
function DemoCredentialsQuickBar({ activeRole, redirectTarget }) {
  const { login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  async function loginAsDemoPatient() {
    toast.success('1-Click Demo: Signing in as Ramesh Kumar...');
    try {
      const res = await otpApi.verify('+919100000099', '123456');
      login('PATIENT', res.token);
      toast.success('Signed in as Ramesh Kumar (Demo)');
      navigate(redirectTarget || '/patient');
    } catch (e) {
      toast.error(e.message || 'Error signing in demo patient');
    }
  }

  async function loginAsDemoDoctor() {
    toast.success('1-Click Demo: Signing in as Dr. Rajesh Sharma...');
    try {
      await otpApi.verify('+919888877777', '123456');
      const docRes = await doctorApi.login('+919888877777');
      login('DOCTOR', docRes.token);
      toast.success('Signed in as Dr. Rajesh Sharma');
      navigate('/doctor/consultation');
    } catch (e) {
      toast.error(e.message || 'Error signing in demo doctor');
    }
  }

  async function loginAsDemoStaff() {
    toast.success('1-Click Demo: Signing in as Staff Admin...');
    try {
      const res = await queueApi.login('admin', 'admin123');
      login('ADMIN', res.token);
      toast.success('Signed in as Hospital Staff Admin');
      navigate('/admin');
    } catch (e) {
      toast.error(e.message || 'Error signing in admin');
    }
  }

  return (
    <div
      style={{
        marginTop: '16px',
        padding: '12px 14px',
        backgroundColor: '#ffffff',
        border: '1px solid #E2E8F0',
        borderRadius: '12px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        fontSize: '12px',
        color: '#64748B',
        boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
        flexWrap: 'wrap',
        gap: '8px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}>
        <Sparkles size={14} color="#0F4C3A" />
        <span>1-Click Demo:</span>
      </div>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={loginAsDemoPatient}
          style={{
            background: '#F0FDF4',
            border: '1px solid #BBF7D0',
            color: '#15803D',
            padding: '5px 10px',
            borderRadius: '6px',
            fontWeight: 700,
            fontSize: '11px',
            cursor: 'pointer',
          }}
        >
          Patient
        </button>
        <button
          type="button"
          onClick={loginAsDemoDoctor}
          style={{
            background: '#EFF6FF',
            border: '1px solid #BFDBFE',
            color: '#1D4ED8',
            padding: '5px 10px',
            borderRadius: '6px',
            fontWeight: 700,
            fontSize: '11px',
            cursor: 'pointer',
          }}
        >
          Doctor
        </button>
        <button
          type="button"
          onClick={loginAsDemoStaff}
          style={{
            background: '#FAF5FF',
            border: '1px solid #E9D5FF',
            color: '#7E22CE',
            padding: '5px 10px',
            borderRadius: '6px',
            fontWeight: 700,
            fontSize: '11px',
            cursor: 'pointer',
          }}
        >
          Staff
        </button>
      </div>
    </div>
  );
}
