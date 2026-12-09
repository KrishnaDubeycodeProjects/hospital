import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';
import AyushmanFooter from '../components/AyushmanFooter';
import { WhatsAppIcon } from '../components/Icons';
import { useAuth } from '../context/AuthContext';
import { getHomeStrings } from '../strings/home';
import {
  Calendar,
  Clock,
  FileText,
  Users,
  Stethoscope,
  Building2,
  ChevronRight,
  Ticket,
  Footprints,
  Droplet,
} from 'lucide-react';

const WHATSAPP_URL = 'https://wa.me/919120123877?text=Hi';
const WHATSAPP_BLOOD_URL = 'https://wa.me/919120123877?text=blood';
const LANGUAGE_STORAGE_KEY = 'aarogyaflow-home-language';

function readSavedLanguage() {
  try {
    return window.localStorage.getItem(LANGUAGE_STORAGE_KEY) === 'hi' ? 'hi' : 'en';
  } catch {
    return 'en';
  }
}

/**
 * Home page for first-time patients:
 *  - English and Hindi copy for the primary patient actions
 *  - a language choice that is saved on the device
 *  - a short three-step guide and separate staff / health-worker tools
 */
export default function Landing() {
  const navigate = useNavigate();
  const { patient } = useAuth();

  const [language, setLanguage] = useState(readSavedLanguage);
  const copy = getHomeStrings(language);

  function chooseLanguage(nextLanguage) {
    setLanguage(nextLanguage);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, nextLanguage);
    } catch {
      // Keep the current selection for this page when storage is unavailable.
    }
  }

  const primaryActions = [
    {
      id: 'book',
      title: copy.actions.book,
      icon: Calendar,
      onClick: () => navigate('/find-hospital'),
      style: { backgroundColor: '#0F4C3A', color: '#ffffff', border: '1px solid #0F4C3A' },
    },
    {
      id: 'track',
      title: copy.actions.track,
      icon: Clock,
      onClick: () => navigate('/track'),
      style: { backgroundColor: '#ffffff', color: '#0F172A', border: '1px solid #CBD5E1' },
    },
    {
      id: 'whatsapp',
      title: copy.actions.whatsapp,
      icon: null,
      onClick: () => window.open(WHATSAPP_URL, '_blank', 'noopener'),
      style: { backgroundColor: '#DCFCE7', color: '#14532D', border: '1px solid #86EFAC' },
    },
  ];

  const steps = [
    { icon: Building2, title: copy.steps[0] },
    { icon: Ticket, title: copy.steps[1] },
    { icon: Footprints, title: copy.steps[2] },
  ];

  const services = [
    {
      id: 'book',
      ...copy.services.book,
      icon: Calendar,
      color: '#E0F2FE',
      border: '#BAE6FD',
      iconColor: '#0284C7',
      route: '/find-hospital',
    },
    {
      id: 'track',
      ...copy.services.track,
      icon: Clock,
      color: '#FFEDD5',
      border: '#FED7AA',
      iconColor: '#EA580C',
      route: '/track',
    },
    {
      id: 'records',
      ...copy.services.records,
      icon: FileText,
      color: '#F3E8FF',
      border: '#E9D5FF',
      iconColor: '#9333EA',
      route: patient ? '/patient/records' : '/login/patient',
    },
    {
      id: 'family',
      ...copy.services.family,
      icon: Users,
      color: '#FFE4E6',
      border: '#FECDD3',
      iconColor: '#E11D48',
      route: patient ? '/patient/family' : '/login/patient',
    },
    {
      id: 'blood-connect',
      ...copy.services.bloodConnect,
      icon: Droplet,
      color: '#FEE2E2',
      border: '#FECACA',
      iconColor: '#B91C1C',
      route: '/blood-connect',
    },
  ];

  const staffLinks = [
    { id: 'doctor', label: copy.staff.doctor, icon: Stethoscope, color: '#1D4ED8', onClick: () => navigate('/login/doctor') },
    { id: 'admin', label: copy.staff.admin, icon: Building2, color: '#0F766E', onClick: () => navigate('/login/admin') },
    { id: 'mbmc', label: 'MBMC Health Admin', icon: Building2, color: '#0F4C3A', onClick: () => navigate('/mbmc/login') },
    { id: 'asha', label: copy.staff.asha, icon: Users, color: '#15803D', onClick: () => { window.location.href = '/asha'; } },
  ];

  return (
    <div lang={language} style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: '#F8FAFC' }}>
      <AppHeader activeNav="home" language={language} />

      <main style={{ flex: 1 }}>
        {/* Hero: one sentence, three big buttons */}
        <section
          style={{
            background: 'linear-gradient(180deg, #F0FDF4 0%, #FFFFFF 100%)',
            borderBottom: '1px solid #E2E8F0',
            padding: 'clamp(32px, 6vw, 52px) 20px clamp(28px, 5vw, 44px)',
          }}
        >
          <div style={{ maxWidth: '880px', margin: '0 auto', textAlign: 'center' }}>
            <div className="home-language-switcher" role="group" aria-label={copy.language.label}>
              <span className="home-language-switcher-label">{copy.language.label}</span>
              <button
                type="button"
                className={language === 'hi' ? 'active' : ''}
                aria-pressed={language === 'hi'}
                onClick={() => chooseLanguage('hi')}
              >
                {copy.language.hindi}
              </button>
              <button
                type="button"
                className={language === 'en' ? 'active' : ''}
                aria-pressed={language === 'en'}
                onClick={() => chooseLanguage('en')}
              >
                {copy.language.english}
              </button>
            </div>
            <h1
              style={{
                fontSize: 'clamp(28px, 5vw, 44px)',
                fontWeight: '900',
                color: '#0F4C3A',
                margin: '0 0 8px',
                letterSpacing: '-0.02em',
                lineHeight: 1.2,
              }}
            >
              {copy.hero.title}
              <br />
              <span style={{ color: '#059669' }}>{copy.hero.highlight}</span>
            </h1>
            <p style={{ fontSize: '16px', color: '#475569', maxWidth: '560px', margin: '0 auto 28px', lineHeight: 1.6 }}>
              {copy.hero.description}
            </p>

            <div className="landing-hero-actions" role="group" aria-label={copy.primaryActionsLabel}>
              {primaryActions.map((a) => {
                const Icon = a.icon;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={a.onClick}
                    style={{
                      ...a.style,
                      minHeight: '64px',
                      minWidth: '220px',
                      borderRadius: '14px',
                      padding: '12px 22px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '12px',
                      textAlign: 'left',
                      boxShadow: '0 2px 8px rgba(15, 76, 58, 0.10)',
                    }}
                  >
                    {Icon ? <Icon size={24} aria-hidden="true" /> : <WhatsAppIcon size={24} color={a.style.color} />}
                    <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.4, fontSize: '16px', fontWeight: '800' }}>
                      {a.title}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* How it works */}
            <ol
              aria-label={copy.howItWorksLabel}
              style={{
                listStyle: 'none',
                padding: 0,
                margin: '0 auto',
                maxWidth: '820px',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
                gap: '12px',
                textAlign: 'left',
              }}
            >
              {steps.map((s, i) => {
                const Icon = s.icon;
                return (
                  <li
                    key={s.title}
                    style={{
                      backgroundColor: '#ffffff',
                      border: '1px solid #E2E8F0',
                      borderRadius: '14px',
                      padding: '14px 16px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                    }}
                  >
                    <span
                      style={{
                        width: '36px',
                        height: '36px',
                        borderRadius: '50%',
                        backgroundColor: '#047857',
                        color: '#ffffff',
                        fontWeight: '800',
                        fontSize: '16px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      {i + 1}
                    </span>
                    <span style={{ display: 'flex', flexDirection: 'column', gap: '2px', flex: 1 }}>
                      <span style={{ fontSize: '16px', fontWeight: '700', color: '#1E293B', lineHeight: 1.4 }}>{s.title}</span>
                    </span>
                    <Icon size={22} style={{ color: '#059669', flexShrink: 0 }} />
                  </li>
                );
              })}
            </ol>
          </div>
        </section>

        {/* Patient services */}
        <section style={{ maxWidth: '1000px', margin: '0 auto', padding: 'clamp(28px, 5vw, 44px) clamp(16px, 4vw, 20px)' }}>
          <h2 style={{ fontSize: 'clamp(20px, 3.5vw, 24px)', fontWeight: '800', color: '#0F4C3A', margin: '0 0 20px', textAlign: 'center' }}>
            {copy.servicesHeading}
          </h2>

          <div className="landing-services-grid">
            {services.map((svc) => {
              const IconComp = svc.icon;
              return (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => navigate(svc.route)}
                  className="landing-service-card"
                  style={{
                    backgroundColor: '#ffffff',
                    border: '1px solid #E2E8F0',
                    borderRadius: '14px',
                    padding: '18px',
                    cursor: 'pointer',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                    display: 'flex',
                    gap: '16px',
                    alignItems: 'center',
                    textAlign: 'left',
                    width: '100%',
                    font: 'inherit',
                  }}
                >
                  <span
                    style={{
                      width: '52px',
                      height: '52px',
                      borderRadius: '14px',
                      backgroundColor: svc.color,
                      border: `1px solid ${svc.border}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <IconComp size={26} style={{ color: svc.iconColor }} />
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', margin: '0 0 4px', fontSize: '17px', fontWeight: '700', color: '#1E293B' }}>
                      {svc.title}
                    </span>
                    <span style={{ display: 'block', fontSize: '16px', color: '#475569', lineHeight: 1.45 }}>{svc.subtitle}</span>
                  </span>
                  <ChevronRight size={22} style={{ color: '#94A3B8', flexShrink: 0 }} />
                </button>
              );
            })}
          </div>
        </section>

        {/* Blood Connect banner: Web Portal + Universal WhatsApp */}
        <section style={{ padding: '0 clamp(16px, 4vw, 20px) clamp(18px, 3vw, 24px)' }}>
          <div
            style={{
              maxWidth: '1000px',
              margin: '0 auto',
              background: 'linear-gradient(135deg, #FFF1F2 0%, #FFFFFF 100%)',
              border: '1px solid #FECDD3',
              borderRadius: '16px',
              padding: '20px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flex: '1 1 280px' }}>
              <div
                style={{
                  width: '48px',
                  height: '48px',
                  borderRadius: '14px',
                  backgroundColor: '#DC2626',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Droplet size={24} color="#ffffff" />
              </div>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '17px', fontWeight: '800', color: '#991B1B' }}>
                  {copy.bloodBanner.heading}
                </h3>
                <p style={{ margin: 0, fontSize: '14px', color: '#7F1D1D', lineHeight: 1.5 }}>
                  {copy.bloodBanner.description}
                </p>
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              <button
                type="button"
                onClick={() => navigate('/blood-connect')}
                style={{
                  backgroundColor: '#B91C1C',
                  color: '#ffffff',
                  border: 'none',
                  padding: '11px 18px',
                  borderRadius: '10px',
                  fontWeight: '700',
                  fontSize: '15px',
                  minHeight: '46px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  cursor: 'pointer',
                }}
              >
                <Droplet size={17} />
                <span>{copy.bloodBanner.webAction}</span>
              </button>
              <a
                href={WHATSAPP_BLOOD_URL}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  backgroundColor: '#16A34A',
                  color: '#ffffff',
                  textDecoration: 'none',
                  padding: '11px 18px',
                  borderRadius: '10px',
                  fontWeight: '700',
                  fontSize: '15px',
                  minHeight: '46px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <WhatsAppIcon size={17} color="#ffffff" />
                <span>{copy.bloodBanner.waAction}</span>
              </a>
            </div>
          </div>
        </section>

        {/* WhatsApp */}
        <section style={{ padding: '0 clamp(16px, 4vw, 20px) clamp(28px, 4vw, 40px)' }}>
          <div className="landing-wa-banner">
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <div
                style={{
                  width: '48px',
                  height: '48px',
                  borderRadius: '50%',
                  backgroundColor: '#25D366',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <WhatsAppIcon size={24} color="#ffffff" />
              </div>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '17px', fontWeight: '800', color: '#166534' }}>
                  {copy.whatsapp.heading}
                </h3>
                <p style={{ margin: 0, fontSize: '14px', color: '#15803D', lineHeight: 1.5 }}>
                  {copy.whatsapp.descriptionBeforeHi}<strong>Hi</strong>{copy.whatsapp.descriptionAfterHi}
                </p>
              </div>
            </div>
            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                backgroundColor: '#16A34A',
                color: '#ffffff',
                textDecoration: 'none',
                padding: '12px 22px',
                borderRadius: '10px',
                fontWeight: '700',
                fontSize: '16px',
                minHeight: '48px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <WhatsAppIcon size={18} color="#ffffff" />
              <span>{copy.whatsapp.action}</span>
            </a>
          </div>
        </section>

        {/* Staff & health-worker tools: present, but out of the patient's way */}
        <section style={{ backgroundColor: '#F1F5F9', borderTop: '1px solid #E2E8F0', padding: '24px clamp(16px, 4vw, 20px)' }}>
          <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
            <div style={{ fontSize: '13px', fontWeight: '700', color: '#64748B', marginBottom: '12px', textAlign: 'center' }}>
              {copy.staff.heading}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', justifyContent: 'center' }}>
              {staffLinks.map((l) => {
                const Icon = l.icon;
                return (
                  <button
                    key={l.id}
                    type="button"
                    onClick={l.onClick}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      minHeight: '48px',
                      padding: '8px 16px',
                      backgroundColor: '#ffffff',
                      border: '1px solid #CBD5E1',
                      borderRadius: '10px',
                      fontSize: '16px',
                      fontWeight: '700',
                      color: l.color,
                      cursor: 'pointer',
                    }}
                  >
                    <Icon size={16} />
                    <span>{l.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <AyushmanFooter language={language} />
    </div>
  );
}
