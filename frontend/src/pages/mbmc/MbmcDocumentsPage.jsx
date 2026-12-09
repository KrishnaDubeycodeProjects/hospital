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
  NoticeBanner,
  PageHeader,
  Panel,
  StatusBadge,
  fmtDateTime,
  inputStyle,
  labelStyle,
  mbmcBtnStyle,
  useMbmc,
} from './mbmcUi';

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
      setError(e.message || 'Could not load documents');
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
      toast.error('Please select a PDF, PNG, or JPEG file.');
      return;
    }
    if (form.file.size > 10 * 1024 * 1024) {
      toast.error('File exceeds 10 MB maximum size.');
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
      toast.success('Document uploaded securely');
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
      toast.success('Document downloaded');
    } catch (e) {
      toast.error(e.message || 'Download failed');
    }
  }

  async function handleDelete(doc) {
    const reason = window.prompt(`Enter reason to remove "${doc.title || doc.fileName}":`);
    if (!reason || !reason.trim()) return;
    try {
      await mbmcApi.deleteDocument(doc.id, reason.trim());
      toast.success('Document removed');
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Documents & Attachments"
        subtitle="Securely stored PDFs and field images linked to families, beneficiaries, activities, and health programmes. All views and downloads are authenticated and audited."
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={load} style={mbmcBtnStyle('secondary')}>
              <RefreshCw size={14} /> Refresh
            </button>
            {hasPerm('DOCUMENT_MANAGE') && (
              <button type="button" onClick={() => setUploadOpen(true)} style={mbmcBtnStyle('primary')}>
                <Plus size={14} /> Upload Document
              </button>
            )}
          </div>
        }
      />

      <NoticeBanner tone="info" title="Authenticated Access & Audit Trail">
        Documents are never exposed via public links. Previews stream securely with your active staff credentials and record view/download audit events automatically.
      </NoticeBanner>

      <Panel
        title="Document Register"
        subtitle={`${total} document${total === 1 ? '' : 's'} in authorised scope`}
        right={
          <>
            <input
              type="search"
              placeholder="Search title, filename, notes..."
              value={search}
              onChange={(e) => updateSearch(e.target.value)}
              style={{ ...inputStyle, width: '210px' }}
            />
            <select value={docType} onChange={(e) => setDocType(e.target.value)} style={{ ...inputStyle, width: '165px' }}>
              <option value="">All Categories</option>
              {Object.entries(DOC_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <select value={entityType} onChange={(e) => setEntityType(e.target.value)} style={{ ...inputStyle, width: '155px' }}>
              <option value="">All Linked Records</option>
              {Object.entries(ENTITY_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <select value={mimeFilter} onChange={(e) => setMimeFilter(e.target.value)} style={{ ...inputStyle, width: '130px' }}>
              <option value="">All Formats</option>
              <option value="application/pdf">PDF</option>
              <option value="image/png">PNG Image</option>
              <option value="image/jpeg">JPEG Image</option>
            </select>
          </>
        }
        noPadding
      >
        <DataTable
          loading={loading}
          error={error}
          onRetry={load}
          onRowClick={(r) => setPreviewDoc(r)}
          emptyText="No documents found"
          emptyDescription="Upload a PDF or image attachment, or clear your active filters."
          columns={[
            {
              key: 'title',
              label: 'Document',
              render: (r) => (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '7px',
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
                    <div style={{ fontSize: '11.5px', color: '#64748B' }}>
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
              label: 'Linked Record',
              render: (r) => (
                <div style={{ fontSize: '12.5px' }}>
                  <div style={{ fontWeight: 600 }}>{ENTITY_TYPE_LABELS[r.linkedEntityType] || r.linkedEntityType}</div>
                  <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                    {r.beneficiaryName || r.familyHeadName || r.facilityName || r.programme || 'Department-wide'}
                  </div>
                </div>
              ),
            },
            {
              key: 'fileSize',
              label: 'Format & Size',
              render: (r) => (
                <div style={{ fontSize: '12px' }}>
                  <StatusBadge label={isPdfMime(r.contentType) ? 'PDF' : 'IMAGE'} tone={isPdfMime(r.contentType) ? 'blue' : 'teal'} />
                  <span style={{ marginLeft: '6px', color: '#475569' }}>{formatFileSize(r.fileSize)}</span>
                </div>
              ),
            },
            {
              key: 'createdAt',
              label: 'Uploaded',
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
                  <button type="button" onClick={() => setPreviewDoc(r)} style={mbmcBtnStyle('primary')}>
                    <Eye size={13} /> Preview
                  </button>
                  <button type="button" onClick={() => handleDownload(r)} style={mbmcBtnStyle('secondary')} aria-label={`Download ${r.title}`}>
                    <Download size={13} />
                  </button>
                  {hasPerm('DOCUMENT_MANAGE') && (
                    <button type="button" onClick={() => handleDelete(r)} style={mbmcBtnStyle('danger')} aria-label={`Remove ${r.title}`}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ),
            },
          ]}
          rows={docs}
        />
      </Panel>

      <ModalDialog open={uploadOpen} title="Upload Document" subtitle="Allowed formats: PDF, PNG, JPEG (max 10 MB)" onClose={() => setUploadOpen(false)}>
        <form onSubmit={handleUpload} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Select File *</label>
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
              style={inputStyle}
            />
          </div>
          <div>
            <label style={labelStyle}>Document Title *</label>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. ANC High-Risk Referral Slip"
              style={inputStyle}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Document Category</label>
              <select value={form.docType} onChange={(e) => setForm({ ...form, docType: e.target.value })} style={inputStyle}>
                {Object.entries(DOC_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Linked Record Type</label>
              <select value={form.linkedEntityType} onChange={(e) => setForm({ ...form, linkedEntityType: e.target.value })} style={inputStyle}>
                {Object.entries(ENTITY_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Facility Scope</label>
              <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={inputStyle}>
                <option value="">Current / Department-wide</option>
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Programme (Optional)</label>
              <select value={form.programme} onChange={(e) => setForm({ ...form, programme: e.target.value })} style={inputStyle}>
                <option value="">None</option>
                <option value="MATERNAL">Maternal &amp; Child Care</option>
                <option value="CHILD_IMMUNIZATION">Immunisation</option>
                <option value="NCD">Chronic Care (NCD)</option>
                <option value="TB">TB &amp; Referrals</option>
                <option value="VECTOR">Vector Control</option>
              </select>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Notes</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Optional administrative summary"
              style={inputStyle}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
            <button type="button" onClick={() => setUploadOpen(false)} style={mbmcBtnStyle('secondary')}>
              Cancel
            </button>
            <button type="submit" disabled={uploading} style={mbmcBtnStyle('primary')}>
              <Upload size={14} /> {uploading ? 'Uploading...' : 'Upload Securely'}
            </button>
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
