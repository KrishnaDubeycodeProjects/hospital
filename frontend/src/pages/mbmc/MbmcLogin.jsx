import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Lock, ShieldCheck, AlertCircle, Sparkles, Eye, EyeOff } from 'lucide-react';
import { mbmcApi, setMbmcToken } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';

const DEMO_ACCOUNTS = [
  { username: 'mho_admin', label: 'Medical Officer of Health', role: 'DEPT_ADMIN' },
  { username: 'mo_navghar', label: 'UHC Medical Officer (Navghar)', role: 'UHC_MEDICAL_OFFICER' },
  { username: 'prog_mch', label: 'Programme Officer (MCH)', role: 'PROGRAMME_OFFICER' },
  { username: 'accounts_mbmc', label: 'Accounts Officer', role: 'ACCOUNTS_OFFICER' },
  { username: 'auditor_mbmc', label: 'Viewer', role: 'AUDITOR' },
  { username: 'sys_admin', label: 'Admin', role: 'SYSTEM_ADMIN' },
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
      if (!res?.token) throw new Error('Could not complete sign in');
      setMbmcToken(res.token);
      toast.success(`Signed in as ${res.user?.fullName || u}`);
      navigate(redirect, { replace: true });
    } catch (err) {
      setError(err.message || 'Sign in failed. Check your username and password.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    submitLogin(username, password);
  }

  return (
    <div style={{ minHeight: '100dvh', backgroundColor: '#F8FAFC', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: '16px' }}>
      <div style={{ width: '100%', maxWidth: '440px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '14px', overflow: 'hidden', boxShadow: '0 4px 16px rgba(15, 23, 42, 0.05)' }}>
        {loading && (
          <div className="mbmc-progress-track">
            <div className="mbmc-progress-bar" />
          </div>
        )}
        <div style={{ padding: '22px 20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px', gap: '8px' }}>
          <Link to="/" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '44px', padding: '0 4px', fontSize: '13.5px', fontWeight: 600, color: '#475569', textDecoration: 'none' }}>
            <ArrowLeft size={16} />
            <span>Home</span>
          </Link>
          <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0F766E', backgroundColor: '#F0FDFA', border: '1px solid #99F6E4', padding: '4px 10px', borderRadius: '9999px' }}>
            MBMC Health Control
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
          <div style={{ width: '44px', height: '44px', borderRadius: '10px', backgroundColor: '#0F766E', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <ShieldCheck size={24} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#0F172A' }}>
              Officer Sign In
            </h1>
            <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#64748B' }}>
              Mira-Bhayandar Municipal Corporation · Public Health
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
            <label htmlFor="mbmc-user" style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
              Username
            </label>
            <input
              id="mbmc-user"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. mho_admin or mo_navghar"
              required
              autoFocus
              style={{ width: '100%', minHeight: '44px', padding: '10px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '14px', boxSizing: 'border-box' }}
            />
          </div>

          <div>
            <label htmlFor="mbmc-pw" style={{ display: 'block', fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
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
                style={{ width: '100%', minHeight: '44px', padding: '10px 48px 10px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '14px', boxSizing: 'border-box' }}
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                aria-label="Toggle password visibility"
                style={{ position: 'absolute', right: '2px', top: '50%', transform: 'translateY(-50%)', minWidth: '44px', minHeight: '44px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', cursor: 'pointer', color: '#64748B' }}
              >
                {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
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
              minHeight: '48px',
              padding: '12px 16px',
              fontSize: '14.5px',
              fontWeight: 700,
              cursor: loading ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
            }}
          >
            {loading ? <Loader2 size={16} className="spin" /> : <Lock size={16} />}
            <span>{loading ? 'Signing in...' : 'Sign In'}</span>
          </button>
        </form>

        <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid #E2E8F0', fontSize: '13px', color: '#64748B', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
          <span>CHO or ANM?</span>
          <Link to="/login/cho?redirect=/mbmc" style={{ color: '#0F766E', fontWeight: 700, minHeight: '44px', display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>
            Sign in with OTP
          </Link>
        </div>

        {import.meta.env.VITE_DEMO_MODE === 'true' && (
          <div style={{ marginTop: '14px', padding: '12px', backgroundColor: '#F8FAFC', border: '1px dashed #CBD5E1', borderRadius: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '8px' }}>
              <Sparkles size={14} color="#0F766E" />
              <span>Quick Sign-In</span>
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
                    borderRadius: '8px',
                    minHeight: '40px',
                    padding: '6px 10px',
                    fontSize: '12px',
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
    </div>
  );
}
