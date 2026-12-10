import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, Eye, FileText, Image as ImageIcon, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import DocumentPreviewModal from './DocumentPreviewModal';
import {
  DOC_TYPE_LABELS,
  ENTITY_TYPE_LABELS,
  formatFileSize,
  isPdfMime,
} from './mbmcHelpers';
import {
  DataTable,
  ModalDialog,
  PageHeader,
  Panel,
  StatusBadge,
  fmtDateTime,
  inputStyle,
  labelStyle,
  mbmcBtnStyle,
  useMbmc,
} from './mbmcUi';

const touchBtn = (variant = 'primary', extra = {}) => ({
  ...mbmcBtnStyle(variant),
  minHeight: '44px',
  padding: '8px 14px',
  ...extra,
});

const touchInput = {
  ...inputStyle,
  minHeight: '44px',
  minWidth: 0,
  boxSizing: 'border-box',
};

export default function MbmcDocumentsPage() {
  const { selectedFacilityId, facilities, hasPerm } = useMbmc();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();

  const [docs, setDocs] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [docType, setDocType] = useState(searchParams.get('docType') || '');
  const [entityType, setEntityType] = useState(searchParams.get('entityType') || '');
  const [mimeFilter, setMimeFilter] = useState('');

  const [previewDoc, setPreviewDoc] = useState(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [removeReason, setRemoveReason] = useState('');
  const [form, setForm] = useState({
    file: null,
    title: '',
    docType: 'PROGRAMME_GUIDELINE',
    linkedEntityType: 'GENERAL',
    facilityId: '',
    programme: '',
    notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await mbmcApi.listDocuments({
        facilityId: selectedFacilityId || undefined,
        search: search || undefined,
        docType: docType || undefined,
        linkedEntityType: entityType || undefined,
        contentType: mimeFilter || undefined,
        page: 0,
        size: 100,
      });
      setDocs(res.items || []);
      setTotal(res.total ?? (res.items || []).length);
    } catch (e) {
      setError(e.message || 'Could not load health forms and circulars');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, search, docType, entityType, mimeFilter]);

  useEffect(() => {
    load();
  }, [load]);

  function updateSearch(val) {
    setSearch(val);
    const next = new URLSearchParams(searchParams);
    if (val) next.set('q', val);
    else next.delete('q');
    setSearchParams(next, { replace: true });
  }

  async function handleUpload(e) {
    e.preventDefault();
    if (!form.file) {
      toast.error('Please choose a PDF, PNG, or JPEG file.');
      return;
    }
    if (form.file.size > 10 * 1024 * 1024) {
      toast.error('File exceeds 10 MB limit.');
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', form.file);
      if (form.title.trim()) fd.append('title', form.title.trim());
      fd.append('docType', form.docType);
      fd.append('linkedEntityType', form.linkedEntityType);
      const facId = form.facilityId || selectedFacilityId;
      if (facId) fd.append('facilityId', String(facId));
      if (form.programme) fd.append('programme', form.programme);
      if (form.notes.trim()) fd.append('notes', form.notes.trim());

      await mbmcApi.uploadDocument(fd);
      toast.success('File uploaded');
      setUploadOpen(false);
      setForm({
        file: null,
        title: '',
        docType: 'PROGRAMME_GUIDELINE',
        linkedEntityType: 'GENERAL',
        facilityId: '',
        programme: '',
        notes: '',
      });
      load();
    } catch (err) {
      toast.error(err.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload(doc) {
    try {
      const res = await mbmcApi.fetchDocumentBlob(doc.id, { download: true });
      const a = document.createElement('a');
      a.href = res.url;
      a.download = doc.fileName || res.fileName || `document-${doc.id}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(res.url), 1000);
      toast.success('File downloaded');
    } catch (e) {
      toast.error(e.message || 'Download failed');
    }
  }

  async function submitDelete(e) {
    e.preventDefault();
    if (!removeTarget || !removeReason.trim()) return;
    try {
      await mbmcApi.deleteDocument(removeTarget.id, removeReason.trim());
      toast.success('File removed');
      setRemoveTarget(null);
      setRemoveReason('');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Health Forms & Circulars"
        subtitle="Official MBMC circulars, health guidelines, referral slips, and uploaded field forms."
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%' }}>
            <button type="button" onClick={load} style={touchBtn('secondary')}>
              <RefreshCw size={15} /> Refresh
            </button>
            {hasPerm('DOCUMENT_MANAGE') && (
              <button type="button" onClick={() => setUploadOpen(true)} style={touchBtn('primary')}>
                <Plus size={15} /> Upload File
              </button>
            )}
          </div>
        }
      />

      <Panel
        title="Forms & Circulars"
        subtitle={`${total} file${total === 1 ? '' : 's'}`}
        right={
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', width: '100%' }}>
            <input
              type="search"
              placeholder="Search title or notes..."
              value={search}
              onChange={(e) => updateSearch(e.target.value)}
              style={{ ...touchInput, flex: '1 1 190px' }}
            />
            <select value={docType} onChange={(e) => setDocType(e.target.value)} style={{ ...touchInput, flex: '1 1 155px' }}>
              <option value="">All Categories</option>
              {Object.entries(DOC_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <select value={entityType} onChange={(e) => setEntityType(e.target.value)} style={{ ...touchInput, flex: '1 1 150px' }}>
              <option value="">All Records</option>
              {Object.entries(ENTITY_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <select value={mimeFilter} onChange={(e) => setMimeFilter(e.target.value)} style={{ ...touchInput, flex: '1 1 130px' }}>
              <option value="">All Formats</option>
              <option value="application/pdf">PDF</option>
              <option value="image/png">PNG Image</option>
              <option value="image/jpeg">JPEG Image</option>
            </select>
          </div>
        }
        noPadding
      >
        <DataTable
          loading={loading}
          error={error}
          onRetry={load}
          onRowClick={(r) => setPreviewDoc(r)}
          emptyText="No forms or circulars found"
          emptyDescription="Upload a PDF or image file, or clear your active filters."
          columns={[
            {
              key: 'title',
              label: 'File Name',
              render: (r) => (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '34px',
                      height: '34px',
                      borderRadius: '8px',
                      backgroundColor: isPdfMime(r.contentType) ? '#FEF2F2' : '#EFF6FF',
                      color: isPdfMime(r.contentType) ? '#B91C1C' : '#1D4ED8',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {isPdfMime(r.contentType) ? <FileText size={16} /> : <ImageIcon size={16} />}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: '#0F172A' }}>{r.title}</div>
                    <div style={{ fontSize: '12px', color: '#64748B' }}>
                      {r.fileName} {r.isDemo ? '· Sample' : ''}
                    </div>
                  </div>
                </div>
              ),
            },
            {
              key: 'docType',
              label: 'Category',
              render: (r) => <StatusBadge label={DOC_TYPE_LABELS[r.docType] || r.docType} tone="slate" />,
            },
            {
              key: 'linkedEntityType',
              label: 'Related To',
              render: (r) => (
                <div style={{ fontSize: '12.5px' }}>
                  <div style={{ fontWeight: 600 }}>{ENTITY_TYPE_LABELS[r.linkedEntityType] || r.linkedEntityType}</div>
                  <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                    {r.beneficiaryName || r.familyHeadName || r.facilityName || r.programme || 'All Centres'}
                  </div>
                </div>
              ),
            },
            {
              key: 'fileSize',
              label: 'Format & Size',
              render: (r) => (
                <div style={{ fontSize: '12px' }}>
                  <StatusBadge label={isPdfMime(r.contentType) ? 'PDF' : 'Image'} tone={isPdfMime(r.contentType) ? 'blue' : 'teal'} />
                  <span style={{ marginLeft: '6px', color: '#475569' }}>{formatFileSize(r.fileSize)}</span>
                </div>
              ),
            },
            {
              key: 'createdAt',
              label: 'Added On',
              render: (r) => (
                <div style={{ fontSize: '12px' }}>
                  <div>{fmtDateTime(r.createdAt)}</div>
                  <div style={{ color: '#64748B', fontSize: '11px' }}>by {r.uploadedBy}</div>
                </div>
              ),
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (r) => (
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button type="button" onClick={() => setPreviewDoc(r)} style={touchBtn('primary')}>
                    <Eye size={14} /> View
                  </button>
                  <button type="button" onClick={() => handleDownload(r)} style={touchBtn('secondary')} aria-label={`Download ${r.title}`}>
                    <Download size={14} />
                  </button>
                  {hasPerm('DOCUMENT_MANAGE') && (
                    <button
                      type="button"
                      onClick={() => {
                        setRemoveTarget(r);
                        setRemoveReason('');
                      }}
                      style={touchBtn('danger')}
                      aria-label={`Remove ${r.title}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ),
            },
          ]}
          rows={docs}
        />
      </Panel>

      <ModalDialog open={uploadOpen} title="Upload Form or Circular" subtitle="Accepted files: PDF, PNG, JPEG (up to 10 MB)" onClose={() => setUploadOpen(false)}>
        <form onSubmit={handleUpload} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Choose File *</label>
            <input
              type="file"
              required
              accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
              onChange={(e) => {
                const f = e.target.files?.[0] || null;
                setForm((prev) => ({
                  ...prev,
                  file: f,
                  title: prev.title || (f ? f.name.replace(/\.[^.]+$/, '') : ''),
                }));
              }}
              style={touchInput}
            />
          </div>
          <div>
            <label style={labelStyle}>Title *</label>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Pregnant Mother Referral Slip"
              style={touchInput}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Category</label>
              <select value={form.docType} onChange={(e) => setForm({ ...form, docType: e.target.value })} style={touchInput}>
                {Object.entries(DOC_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Related Record</label>
              <select value={form.linkedEntityType} onChange={(e) => setForm({ ...form, linkedEntityType: e.target.value })} style={touchInput}>
                {Object.entries(ENTITY_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Health Centre</label>
              <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={touchInput}>
                <option value="">All Centres</option>
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Health Programme</label>
              <select value={form.programme} onChange={(e) => setForm({ ...form, programme: e.target.value })} style={touchInput}>
                <option value="">None</option>
                <option value="MATERNAL">Maternal &amp; Child Care</option>
                <option value="CHILD_IMMUNIZATION">Child Vaccinations</option>
                <option value="NCD">BP &amp; Sugar Care</option>
                <option value="TB">TB Follow-up</option>
                <option value="VECTOR">Mosquito &amp; Fever Check</option>
              </select>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Notes</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Optional short note"
              style={{ ...touchInput, minHeight: '64px' }}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
            <button type="button" onClick={() => setUploadOpen(false)} style={touchBtn('secondary')}>
              Cancel
            </button>
            <button type="submit" disabled={uploading} style={touchBtn('primary')}>
              <Upload size={15} /> {uploading ? 'Uploading...' : 'Upload File'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(removeTarget)} title={`Remove "${removeTarget?.title || removeTarget?.fileName || ''}"`} onClose={() => setRemoveTarget(null)}>
        <form onSubmit={submitDelete} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Reason for Removal *</label>
            <input
              required
              value={removeReason}
              onChange={(e) => setRemoveReason(e.target.value)}
              placeholder="e.g. Replaced by updated circular"
              style={touchInput}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setRemoveTarget(null)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn('danger')}>Remove File</button>
          </div>
        </form>
      </ModalDialog>

      <DocumentPreviewModal
        doc={previewDoc}
        onClose={() => setPreviewDoc(null)}
        canDownload={hasPerm('DOCUMENT_VIEW')}
      />
    </div>
  );
}
