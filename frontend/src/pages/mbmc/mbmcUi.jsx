import React, { createContext, useContext } from 'react';
import { AlertCircle, CheckCircle2, Clock, FileWarning, Info, Loader2 } from 'lucide-react';

export const MbmcContext = createContext(null);

export function useMbmc() {
  const ctx = useContext(MbmcContext);
  if (!ctx) throw new Error('useMbmc must be used inside MbmcShell');
  return ctx;
}

export function fmtDate(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtDateTime(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const TONE_MAP = {
  green: { bg: '#ECFDF5', color: '#065F46', border: '#A7F3D0' },
  blue: { bg: '#EFF6FF', color: '#1E40AF', border: '#BFDBFE' },
  amber: { bg: '#FFFBEB', color: '#92400E', border: '#FDE68A' },
  red: { bg: '#FEF2F2', color: '#991B1B', border: '#FECACA' },
  slate: { bg: '#F1F5F9', color: '#334155', border: '#CBD5E1' },
  teal: { bg: '#F0FDFA', color: '#115E59', border: '#99F6E4' },
};

export function statusTone(status) {
  const s = String(status || '').toUpperCase();
  if (['ACTIVE', 'VERIFIED', 'COMPLETED', 'PAID', 'MO_APPROVED', 'ACCOUNTS_APPROVED', 'PRESENT', 'CAPTURED', 'NEGATIVE'].includes(s)) return 'green';
  if (['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'EXPORTED', 'PLANNED', 'SYNCED_FROM_MOBILE'].includes(s)) return 'blue';
  if (['PENDING_VERIFICATION', 'DRAFT', 'DUE', 'DUE_SOON', 'ROUTINE', 'RETURNED', 'ON_LEAVE', 'TRAINING', 'DEFERRED', 'HOUSE LOCKED', 'FOLLOW-UP NEEDED'].includes(s)) return 'amber';
  if (['OVERDUE', 'MISSED', 'REJECTED', 'INACTIVE', 'CANCELLED', 'HIGH', 'URGENT', 'HIGH_RISK', 'BREEDING_DETECTED', 'ESCALATED', 'ABSENT'].includes(s)) return 'red';
  return 'slate';
}

export function StatusBadge({ label, tone }) {
  const t = TONE_MAP[tone || statusTone(label)] || TONE_MAP.slate;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '2px 8px',
        borderRadius: '9999px',
        fontSize: '11.5px',
        fontWeight: 700,
        letterSpacing: '0.01em',
        backgroundColor: t.bg,
        color: t.color,
        border: `1px solid ${t.border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {label || '—'}
    </span>
  );
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: '12px',
        marginBottom: '20px',
      }}
    >
      <div>
        <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 800, color: '#0F172A', letterSpacing: '-0.02em' }}>
          {title}
        </h1>
        {subtitle && (
          <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: '#475569', maxWidth: '720px' }}>
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>{actions}</div>}
    </div>
  );
}

export function StatCard({ label, value, hint, icon: Icon, tone = 'slate', onClick }) {
  const accent = {
    slate: '#0F172A',
    teal: '#0F766E',
    blue: '#1D4ED8',
    green: '#15803D',
    amber: '#B45309',
    red: '#B91C1C',
  }[tone] || '#0F172A';

  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => (e.key === 'Enter' || e.key === ' ') && onClick() : undefined}
      style={{
        backgroundColor: '#FFFFFF',
        border: '1px solid #E2E8F0',
        borderRadius: '10px',
        padding: '16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        cursor: onClick ? 'pointer' : 'default',
        boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <span style={{ fontSize: '12px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
          {label}
        </span>
        {Icon && <Icon size={16} color={accent} />}
      </div>
      <div style={{ fontSize: '26px', fontWeight: 800, color: accent, lineHeight: 1.15 }}>{value ?? '—'}</div>
      {hint && <div style={{ fontSize: '12px', color: '#64748B' }}>{hint}</div>}
    </div>
  );
}

export function Panel({ title, subtitle, right, children, noPadding = false }) {
  return (
    <section
      style={{
        backgroundColor: '#FFFFFF',
        border: '1px solid #E2E8F0',
        borderRadius: '10px',
        boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
        overflow: 'hidden',
      }}
    >
      {(title || right) && (
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid #E2E8F0',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
          }}
        >
          <div>
            {title && <h2 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0F172A' }}>{title}</h2>}
            {subtitle && <div style={{ fontSize: '12.5px', color: '#64748B', marginTop: '2px' }}>{subtitle}</div>}
          </div>
          {right && <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>{right}</div>}
        </div>
      )}
      <div style={{ padding: noPadding ? 0 : '16px 18px' }}>{children}</div>
    </section>
  );
}

export function NoticeBanner({ tone = 'info', title, children }) {
  const styles = {
    info: { bg: '#F0F9FF', border: '#BAE6FD', color: '#0C4A6E', Icon: Info },
    warning: { bg: '#FFFBEB', border: '#FDE68A', color: '#78350F', Icon: FileWarning },
    error: { bg: '#FEF2F2', border: '#FECACA', color: '#7F1D1D', Icon: AlertCircle },
    success: { bg: '#ECFDF5', border: '#A7F3D0', color: '#065F46', Icon: CheckCircle2 },
  }[tone] || { bg: '#F0F9FF', border: '#BAE6FD', color: '#0C4A6E', Icon: Info };

  const Icon = styles.Icon;
  return (
    <div
      style={{
        backgroundColor: styles.bg,
        border: `1px solid ${styles.border}`,
        color: styles.color,
        borderRadius: '8px',
        padding: '11px 14px',
        display: 'flex',
        alignItems: 'flex-start',
        gap: '10px',
        fontSize: '13px',
        lineHeight: 1.45,
        marginBottom: '16px',
      }}
    >
      <Icon size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
      <div>
        {title && <strong style={{ display: 'block', marginBottom: '2px' }}>{title}</strong>}
        {children}
      </div>
    </div>
  );
}

export function LoadingBlock({ text = 'Loading operational data...' }) {
  return (
    <div style={{ padding: '36px 20px', textAlign: 'center', color: '#64748B', fontSize: '13.5px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px' }}>
      <Loader2 size={18} className="spin" />
      <span>{text}</span>
    </div>
  );
}

export function EmptyState({ title = 'No records found', description }) {
  return (
    <div style={{ padding: '36px 20px', textAlign: 'center', color: '#64748B' }}>
      <Clock size={26} style={{ opacity: 0.45, marginBottom: '8px' }} />
      <div style={{ fontWeight: 700, fontSize: '14.5px', color: '#334155' }}>{title}</div>
      {description && <div style={{ fontSize: '13px', marginTop: '4px' }}>{description}</div>}
    </div>
  );
}

export function DataTable({ columns, rows, emptyText = 'No records match your filters.', onRowClick }) {
  if (!rows || rows.length === 0) {
    return <EmptyState title={emptyText} />;
  }
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
        <thead>
          <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
            {columns.map((c) => (
              <th
                key={c.key}
                style={{
                  textAlign: c.align || 'left',
                  padding: '10px 14px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  color: '#475569',
                  textTransform: 'uppercase',
                  letterSpacing: '0.03em',
                  whiteSpace: 'nowrap',
                }}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr
              key={row.id ?? idx}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              style={{
                borderBottom: '1px solid #F1F5F9',
                cursor: onRowClick ? 'pointer' : 'default',
                backgroundColor: idx % 2 === 1 ? '#FCFDFF' : '#FFFFFF',
              }}
            >
              {columns.map((c) => (
                <td
                  key={c.key}
                  style={{
                    padding: '11px 14px',
                    textAlign: c.align || 'left',
                    color: '#0F172A',
                    verticalAlign: 'middle',
                  }}
                >
                  {c.render ? c.render(row) : (row[c.key] ?? '—')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ModalDialog({ open, title, subtitle, onClose, children, width = '560px' }) {
  if (!open) return null;
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.45)',
        zIndex: 80,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        style={{
          backgroundColor: '#FFFFFF',
          borderRadius: '12px',
          width: '100%',
          maxWidth: width,
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 20px 45px rgba(15, 23, 42, 0.22)',
          border: '1px solid #E2E8F0',
        }}
      >
        <div style={{ padding: '16px 20px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0F172A' }}>{title}</h3>
            {subtitle && <div style={{ fontSize: '12.5px', color: '#64748B', marginTop: '2px' }}>{subtitle}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            style={{ background: '#F1F5F9', border: '1px solid #E2E8F0', borderRadius: '6px', padding: '4px 10px', cursor: 'pointer', fontWeight: 700, color: '#334155' }}
          >
            ✕
          </button>
        </div>
        <div style={{ padding: '18px 20px', overflowY: 'auto' }}>{children}</div>
      </div>
    </div>
  );
}

export const mbmcBtnStyle = (variant = 'primary') => {
  if (variant === 'primary') {
    return {
      backgroundColor: '#0F766E',
      color: '#FFFFFF',
      border: '1px solid #0F766E',
      borderRadius: '7px',
      padding: '8px 14px',
      fontSize: '13px',
      fontWeight: 700,
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
    };
  }
  if (variant === 'danger') {
    return {
      backgroundColor: '#FEF2F2',
      color: '#B91C1C',
      border: '1px solid #FECACA',
      borderRadius: '7px',
      padding: '7px 12px',
      fontSize: '12.5px',
      fontWeight: 700,
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
    };
  }
  return {
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
    border: '1px solid #CBD5E1',
    borderRadius: '7px',
    padding: '7px 12px',
    fontSize: '12.5px',
    fontWeight: 600,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
  };
};

export const inputStyle = {
  width: '100%',
  padding: '8px 11px',
  fontSize: '13px',
  borderRadius: '7px',
  border: '1px solid #CBD5E1',
  backgroundColor: '#FFFFFF',
  color: '#0F172A',
};

export const labelStyle = {
  display: 'block',
  fontSize: '12px',
  fontWeight: 700,
  color: '#334155',
  marginBottom: '5px',
};

export function exportRowsToCsv(filename, rows) {
  if (!rows || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.map(esc).join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
