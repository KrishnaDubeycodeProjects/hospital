import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Lock, ShieldCheck, AlertCircle, Sparkles, Eye, EyeOff } from 'lucide-react';
import { mbmcApi, setMbmcToken } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';

const DEMO_ACCOUNTS = [
  { username: 'mho_admin', label: 'Dept Admin (MHO)', role: 'DEPT_ADMIN' },
  { username: 'mo_navghar', label: 'UHC Medical Officer (Navghar)', role: 'UHC_MEDICAL_OFFICER' },
  { username: 'prog_mch', label: 'Programme Officer (MCH)', role: 'PROGRAMME_OFFICER' },
  { username: 'accounts_mbmc', label: 'Accounts Officer', role: 'ACCOUNTS_OFFICER' },
  { username: 'auditor_mbmc', label: 'Auditor (Read-Only)', role: 'AUDITOR' },
  { username: 'sys_admin', label: 'System Admin', role: 'SYSTEM_ADMIN' },
];

export default function MbmcLogin() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirect = searchParams.get('redirect') || '/mbmc';
  const toast = useToast();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function submitLogin(u, p) {
    setLoading(true);
    setError('');
    try {
      const res = await mbmcApi.login(u, p);
      if (!res?.token) throw new Error('Authentication token missing');
      setMbmcToken(res.token);
      toast.success(`Signed in as ${res.user?.fullName || u}`);
      navigate(redirect, { replace: true });
    } catch (err) {
      setError(err.message || 'Sign in failed. Verify username and password.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    submitLogin(username, password);
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#F1F5F9', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: '24px 16px' }}>
      <div style={{ width: '100%', maxWidth: '460px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', padding: '28px', boxShadow: '0 10px 30px rgba(15, 23, 42, 0.06)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
          <Link to="/" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600, color: '#475569', textDecoration: 'none' }}>
            <ArrowLeft size={15} />
            <span>Home</span>
          </Link>
          <span style={{ fontSize: '11px', fontWeight: 700, color: '#0F766E', backgroundColor: '#F0FDFA', border: '1px solid #99F6E4', padding: '3px 8px', borderRadius: '9999px' }}>
            MBMC PUBLIC HEALTH
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '18px' }}>
          <div style={{ width: '44px', height: '44px', borderRadius: '10px', backgroundColor: '#0F766E', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <ShieldCheck size={24} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '19px', fontWeight: 800, color: '#0F172A' }}>
              MBMC ASHA Programme Admin
            </h1>
            <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#64748B' }}>
              Mira-Bhayandar Municipal Corporation · Public Health Department
            </p>
          </div>
        </div>

        {error && (
          <div style={{ backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', borderRadius: '8px', padding: '10px 12px', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <label htmlFor="mbmc-user" style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
              Official Username
            </label>
            <input
              id="mbmc-user"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. mho_admin or mo_navghar"
              required
              autoFocus
              style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '13.5px' }}
            />
          </div>

          <div>
            <label htmlFor="mbmc-pw" style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
              Password
            </label>
            <div style={{ position: 'relative' }}>
              <input
                id="mbmc-pw"
                type={showPw ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                required
                style={{ width: '100%', padding: '10px 40px 10px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '13.5px' }}
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                aria-label="Toggle password visibility"
                style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#64748B' }}
              >
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            style={{
              backgroundColor: '#0F766E',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '8px',
              padding: '11px 16px',
              fontSize: '14px',
              fontWeight: 700,
              cursor: loading ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
            }}
          >
            <Lock size={15} />
            <span>{loading ? 'Authenticating...' : 'Sign In to MBMC Console'}</span>
          </button>
        </form>

        <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid #E2E8F0', fontSize: '12px', color: '#64748B' }}>
          Field CHO / ANM?{' '}
          <Link to="/login/cho?redirect=/mbmc" style={{ color: '#0F766E', fontWeight: 700 }}>
            Sign in with OTP
          </Link>
        </div>

        {import.meta.env.VITE_DEMO_MODE === 'true' && (
          <div style={{ marginTop: '16px', padding: '12px', backgroundColor: '#F8FAFC', border: '1px dashed #CBD5E1', borderRadius: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
              <Sparkles size={13} color="#0F766E" />
              <span>Synthetic Demo Role Quick Sign-In (Development Only)</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.username}
                  type="button"
                  disabled={loading}
                  onClick={() => submitLogin(acc.username, 'mbmcDemo123')}
                  style={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    borderRadius: '6px',
                    padding: '5px 8px',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    color: '#0F172A',
                    cursor: 'pointer',
                  }}
                >
                  {acc.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
