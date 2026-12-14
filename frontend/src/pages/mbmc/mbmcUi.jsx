import React, { createContext, useContext, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileWarning,
  Info,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  fmtDate as fmtDateHelper,
  fmtDateTime as fmtDateTimeHelper,
  humanStatusLabel as humanStatusLabelHelper,
  paginateRows,
  sortRows,
  statusTone as statusToneHelper,
} from './mbmcHelpers';

export const MbmcContext = createContext(null);

export function useMbmc() {
  const ctx = useContext(MbmcContext);
  if (!ctx) throw new Error('useMbmc must be used inside MbmcShell');
  return ctx;
}

export function MbmcRequirePerm({ perm, children, onBack }) {
  const { hasPerm } = useMbmc();
  if (!perm || hasPerm(perm)) return children;
  return (
    <div style={{ maxWidth: '520px', margin: '28px auto' }}>
      <NoticeBanner
        tone="warning"
        title="Access Restricted"
        action={
          onBack ? (
            <button type="button" onClick={onBack} style={mbmcBtnStyle('secondary')}>
              Overview
            </button>
          ) : null
        }
      >
        Your role does not include this section.
      </NoticeBanner>
    </div>
  );
}

export const fmtDate = fmtDateHelper;
export const fmtDateTime = fmtDateTimeHelper;
export const statusTone = statusToneHelper;
export const humanStatusLabel = humanStatusLabelHelper;

const TONE_MAP = {
  green: { bg: '#ECFDF5', color: '#065F46', border: '#A7F3D0' },
  blue: { bg: '#EFF6FF', color: '#1E40AF', border: '#BFDBFE' },
  amber: { bg: '#FFFBEB', color: '#92400E', border: '#FDE68A' },
  red: { bg: '#FEF2F2', color: '#991B1B', border: '#FECACA' },
  slate: { bg: '#F1F5F9', color: '#334155', border: '#CBD5E1' },
  teal: { bg: '#F0FDFA', color: '#115E59', border: '#99F6E4' },
};

export function StatusBadge({ label, tone, raw = false }) {
  const t = TONE_MAP[tone || statusTone(label)] || TONE_MAP.slate;
  const text = raw ? (label ?? '—') : humanStatusLabel(label);
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '3px 9px',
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
      {text}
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
        marginBottom: '18px',
      }}
    >
      <div>
        <h1 style={{ margin: 0, fontSize: '21px', fontWeight: 800, color: '#0F172A', letterSpacing: '-0.02em' }}>
          {title}
        </h1>
        {subtitle && (
          <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: '#475569', maxWidth: '740px' }}>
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
        padding: '15px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        cursor: onClick ? 'pointer' : 'default',
        boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
        transition: 'border-color 0.15s ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
          {label}
        </span>
        {Icon && <Icon size={16} color={accent} />}
      </div>
      <div style={{ fontSize: '25px', fontWeight: 800, color: accent, lineHeight: 1.15 }}>{value ?? '—'}</div>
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
            padding: '13px 16px',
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
      <div style={{ padding: noPadding ? 0 : '16px' }}>{children}</div>
    </section>
  );
}

export function NoticeBanner({ tone = 'info', title, children, action }) {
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
        justifyContent: 'space-between',
        gap: '10px',
        fontSize: '13px',
        lineHeight: 1.45,
        marginBottom: '16px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
        <Icon size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
        <div>
          {title && <strong style={{ display: 'block', marginBottom: '2px' }}>{title}</strong>}
          {children}
        </div>
      </div>
      {action}
    </div>
  );
}

export function LoadingBlock({ text = 'Loading...', rows = 4, compact = false }) {
  return (
    <div role="status" aria-live="polite" style={{ padding: compact ? '20px 16px' : '22px 20px' }}>
      <div
        style={{
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '12px',
          overflow: 'hidden',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div className="mbmc-progress-track">
          <div className="mbmc-progress-bar" />
        </div>

        <div
          style={{
            padding: compact ? '16px' : '18px 20px',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <span
            className="mbmc-pulse-badge"
            style={{
              width: '34px',
              height: '34px',
              borderRadius: '9999px',
              backgroundColor: '#F0FDFA',
              border: '1px solid #99F6E4',
              color: '#0F766E',
              flexShrink: 0,
            }}
          >
            <Loader2 size={17} className="spin" />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>{text}</div>
            <div style={{ fontSize: '12px', color: '#64748B', marginTop: '1px' }}>
              Fetching latest records…
            </div>
          </div>
        </div>

        {!compact && rows > 0 && (
          <div
            style={{
              padding: '0 20px 18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            {Array.from({ length: rows }).map((_, i) => (
              <div
                key={i}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1.4fr 1fr 0.7fr',
                  gap: '10px',
                  alignItems: 'center',
                }}
              >
                <div className="mbmc-skeleton" style={{ height: '14px', width: `${88 - (i % 3) * 10}%` }} />
                <div className="mbmc-skeleton" style={{ height: '12px', width: `${72 - (i % 2) * 14}%` }} />
                <div className="mbmc-skeleton" style={{ height: '18px', borderRadius: '9999px', width: '68%', justifySelf: 'end' }} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function EmptyState({ title = 'No records', description, action }) {
  return (
    <div style={{ padding: '34px 20px', textAlign: 'center', color: '#64748B' }}>
      <Clock size={26} style={{ opacity: 0.45, marginBottom: '8px' }} />
      <div style={{ fontWeight: 700, fontSize: '14.5px', color: '#334155' }}>{title}</div>
      {description && <div style={{ fontSize: '13px', marginTop: '4px' }}>{description}</div>}
      {action && <div style={{ marginTop: '12px' }}>{action}</div>}
    </div>
  );
}

/**
 * Unified responsive table with sorting, pagination, optional row selection,
 * loading/error/empty recovery states, and automatic mobile card layout on <=768px.
 */
export function DataTable({
  columns,
  rows,
  emptyText = 'No records found',
  emptyDescription,
  onRowClick,
  loading = false,
  error = '',
  onRetry,
  pageSize = 15,
  paginate = true,
  sortable = true,
  selectable = false,
  selectedIds,
  onSelectionChange,
  getRowId = (r, idx) => r?.id ?? r?.phone ?? idx,
  bulkActions,
}) {
  const [sortKey, setSortKey] = useState('');
  const [sortDir, setSortDir] = useState('asc');
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    if (!sortable || !sortKey) return rows || [];
    return sortRows(rows || [], sortKey, sortDir);
  }, [rows, sortable, sortKey, sortDir]);

  const paged = useMemo(() => {
    if (!paginate) {
      const list = sorted || [];
      return { items: list, total: list.length, page: 0, pageSize: list.length || 1, totalPages: 1, startIndex: list.length ? 1 : 0, endIndex: list.length };
    }
    return paginateRows(sorted, page, pageSize);
  }, [sorted, paginate, page, pageSize]);

  if (loading) {
    return <LoadingBlock />;
  }

  if (error) {
    return (
      <div style={{ padding: '18px' }}>
        <NoticeBanner
          tone="error"
          title="Could not load records"
          action={
            onRetry && (
              <button type="button" onClick={onRetry} style={mbmcBtnStyle('secondary')}>
                <RotateCcw size={13} /> Retry
              </button>
            )
          }
        >
          {error}
        </NoticeBanner>
      </div>
    );
  }

  if (!rows || rows.length === 0) {
    return <EmptyState title={emptyText} description={emptyDescription} />;
  }

  function handleSort(col) {
    if (!sortable || col.sortable === false || col.key === 'actions') return;
    if (sortKey === col.key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(col.key);
      setSortDir('asc');
    }
    setPage(0);
  }

  const selectedSet = new Set(selectedIds || []);
  const pageIds = paged.items.map((r, i) => getRowId(r, i));
  const allOnPageSelected = selectable && pageIds.length > 0 && pageIds.every((id) => selectedSet.has(id));

  function toggleOne(id) {
    if (!onSelectionChange) return;
    const next = new Set(selectedSet);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelectionChange(Array.from(next));
  }

  function toggleAllPage() {
    if (!onSelectionChange) return;
    const next = new Set(selectedSet);
    if (allOnPageSelected) {
      pageIds.forEach((id) => next.delete(id));
    } else {
      pageIds.forEach((id) => next.add(id));
    }
    onSelectionChange(Array.from(next));
  }

  const primaryCol = columns[0];
  const actionCol = columns.find((c) => c.key === 'actions');
  const detailCols = columns.filter((c) => c !== primaryCol && c !== actionCol);

  return (
    <div>
      {selectable && selectedSet.size > 0 && (
        <div
          style={{
            padding: '8px 14px',
            backgroundColor: '#F0FDFA',
            borderBottom: '1px solid #99F6E4',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
            fontSize: '12.5px',
          }}
        >
          <strong style={{ color: '#115E59' }}>{selectedSet.size} selected</strong>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {bulkActions}
            <button type="button" onClick={() => onSelectionChange?.([])} style={mbmcBtnStyle('secondary')}>
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Desktop Table */}
      <div className="mbmc-table-desktop" style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
          <thead>
            <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
              {selectable && (
                <th style={{ width: '36px', padding: '10px 12px', textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    aria-label="Select all rows on page"
                    checked={allOnPageSelected}
                    onChange={toggleAllPage}
                  />
                </th>
              )}
              {columns.map((c) => {
                const canSort = sortable && c.sortable !== false && c.key !== 'actions';
                const isSorted = sortKey === c.key;
                return (
                  <th
                    key={c.key}
                    onClick={() => canSort && handleSort(c)}
                    style={{
                      textAlign: c.align || 'left',
                      padding: '10px 14px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      color: isSorted ? '#0F766E' : '#475569',
                      textTransform: 'uppercase',
                      letterSpacing: '0.03em',
                      whiteSpace: 'nowrap',
                      cursor: canSort ? 'pointer' : 'default',
                      userSelect: 'none',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      {c.label}
                      {isSorted && (sortDir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {paged.items.map((row, idx) => {
              const rowId = getRowId(row, idx);
              const isSelected = selectedSet.has(rowId);
              return (
                <tr
                  key={rowId}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  style={{
                    borderBottom: '1px solid #F1F5F9',
                    cursor: onRowClick ? 'pointer' : 'default',
                    backgroundColor: isSelected ? '#F0FDFA' : idx % 2 === 1 ? '#FCFDFF' : '#FFFFFF',
                  }}
                >
                  {selectable && (
                    <td
                      style={{ padding: '11px 12px', textAlign: 'center' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select row ${rowId}`}
                        checked={isSelected}
                        onChange={() => toggleOne(rowId)}
                      />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      onClick={c.key === 'actions' ? (e) => e.stopPropagation() : undefined}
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
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Card List (<=768px) */}
      <div className="mbmc-cards-mobile" style={{ padding: '10px', flexDirection: 'column', gap: '10px' }}>
        {paged.items.map((row, idx) => {
          const rowId = getRowId(row, idx);
          const isSelected = selectedSet.has(rowId);
          return (
            <div
              key={rowId}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              style={{
                backgroundColor: isSelected ? '#F0FDFA' : '#FFFFFF',
                border: isSelected ? '1px solid #5EEAD4' : '1px solid #E2E8F0',
                borderRadius: '12px',
                padding: '13px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                cursor: onRowClick ? 'pointer' : 'default',
                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px' }}>
                <div style={{ fontSize: '14px', fontWeight: 700, color: '#0F172A', minWidth: 0, flex: 1 }}>
                  {primaryCol?.render ? primaryCol.render(row) : (row[primaryCol?.key] ?? '—')}
                </div>
                {selectable && (
                  <label
                    onClick={(e) => e.stopPropagation()}
                    style={{ minWidth: '44px', minHeight: '44px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', margin: '-10px -10px -10px 0' }}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Select card ${rowId}`}
                      checked={isSelected}
                      onChange={() => toggleOne(rowId)}
                      style={{ width: '18px', height: '18px' }}
                    />
                  </label>
                )}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(128px, 1fr))', gap: '8px 12px', fontSize: '12.5px' }}>
                {detailCols.slice(0, 6).map((c) => (
                  <div key={c.key} style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: '2px' }}>
                      {c.label}
                    </div>
                    <div style={{ color: '#0F172A', overflowWrap: 'anywhere' }}>
                      {c.render ? c.render(row) : (row[c.key] ?? '—')}
                    </div>
                  </div>
                ))}
              </div>
              {actionCol && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{ paddingTop: '8px', borderTop: '1px solid #F1F5F9', display: 'flex', flexWrap: 'wrap', gap: '8px' }}
                >
                  {actionCol.render ? actionCol.render(row) : null}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Pagination Bar */}
      {paginate && paged.total > pageSize && (
        <div
          style={{
            padding: '10px 14px',
            borderTop: '1px solid #E2E8F0',
            backgroundColor: '#F8FAFC',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            fontSize: '12.5px',
            color: '#475569',
          }}
        >
          <span>
            Showing <strong>{paged.startIndex}</strong>–<strong>{paged.endIndex}</strong> of <strong>{paged.total}</strong>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              disabled={paged.page <= 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              style={{ ...mbmcBtnStyle('secondary'), minHeight: '44px', padding: '6px 12px' }}
            >
              <ChevronLeft size={14} /> Prev
            </button>
            <span style={{ fontWeight: 700 }}>
              Page {paged.page + 1} / {paged.totalPages}
            </span>
            <button
              type="button"
              disabled={paged.page >= paged.totalPages - 1}
              onClick={() => setPage((p) => Math.min(paged.totalPages - 1, p + 1))}
              style={{ ...mbmcBtnStyle('secondary'), minHeight: '44px', padding: '6px 12px' }}
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Organised Detail Drawer with Breadcrumbs and Back button,
 * natively responsive across mobile and desktop viewports.
 */
export function DetailDrawer({
  open,
  breadcrumbs = [],
  title,
  subtitle,
  onClose,
  backLabel = 'Back to list',
  children,
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.45)',
        zIndex: 85,
        display: 'flex',
        justifyContent: 'flex-end',
      }}
    >
      <div
        className="mbmc-drawer-panel"
        style={{
          backgroundColor: '#FFFFFF',
          width: '100%',
          maxWidth: '860px',
          height: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          borderLeft: '1px solid #E2E8F0',
          boxShadow: '-12px 0 36px rgba(15, 23, 42, 0.16)',
        }}
      >
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <button
              type="button"
              onClick={onClose}
              style={{ ...mbmcBtnStyle('secondary'), minHeight: '44px', padding: '6px 12px' }}
            >
              <ArrowLeft size={15} /> {backLabel}
            </button>
            <button
              type="button"
              aria-label="Close detail view"
              onClick={onClose}
              style={{ ...mbmcBtnStyle('secondary'), minHeight: '44px', minWidth: '44px', padding: '6px 10px', justifyContent: 'center' }}
            >
              <X size={16} />
            </button>
          </div>

          {breadcrumbs.length > 0 && (
            <div style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 600, marginBottom: '4px' }}>
              {breadcrumbs.join(' / ')}
            </div>
          )}
          <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#0F172A' }}>{title}</h3>
          {subtitle && <div style={{ fontSize: '12.5px', color: '#475569', marginTop: '2px' }}>{subtitle}</div>}
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '16px' }}>
          {children}
        </div>
      </div>
    </div>
  );
}

export function DetailSection({ title, children }) {
  return (
    <div style={{ marginBottom: '16px', border: '1px solid #E2E8F0', borderRadius: '10px', overflow: 'hidden' }}>
      <div style={{ padding: '10px 14px', backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>
        {title}
      </div>
      <div style={{ padding: '12px 14px' }}>{children}</div>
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
        padding: '12px',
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
          borderRadius: '14px',
          width: '100%',
          maxWidth: width,
          maxHeight: '92dvh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 20px 45px rgba(15, 23, 42, 0.22)',
          border: '1px solid #E2E8F0',
        }}
      >
        <div style={{ padding: '14px 16px', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0F172A' }}>{title}</h3>
            {subtitle && <div style={{ fontSize: '12.5px', color: '#64748B', marginTop: '2px' }}>{subtitle}</div>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            style={{
              background: '#F1F5F9',
              border: '1px solid #E2E8F0',
              borderRadius: '8px',
              minWidth: '44px',
              minHeight: '44px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              fontWeight: 700,
              color: '#334155',
              flexShrink: 0,
            }}
          >
            <X size={16} />
          </button>
        </div>
        <div style={{ padding: '16px', overflowY: 'auto' }}>{children}</div>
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
      borderRadius: '8px',
      padding: '8px 14px',
      minHeight: '44px',
      fontSize: '13px',
      fontWeight: 700,
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '6px',
      whiteSpace: 'nowrap',
    };
  }
  if (variant === 'danger') {
    return {
      backgroundColor: '#FEF2F2',
      color: '#B91C1C',
      border: '1px solid #FECACA',
      borderRadius: '8px',
      padding: '8px 12px',
      minHeight: '44px',
      fontSize: '12.5px',
      fontWeight: 700,
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '6px',
      whiteSpace: 'nowrap',
    };
  }
  return {
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
    border: '1px solid #CBD5E1',
    borderRadius: '8px',
    padding: '8px 12px',
    minHeight: '44px',
    fontSize: '12.5px',
    fontWeight: 600,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    whiteSpace: 'nowrap',
  };
};

export const inputStyle = {
  width: '100%',
  minHeight: '44px',
  padding: '9px 12px',
  fontSize: '13.5px',
  borderRadius: '8px',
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
