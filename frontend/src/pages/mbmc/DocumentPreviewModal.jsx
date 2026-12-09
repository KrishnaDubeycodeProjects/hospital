import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  RotateCcw,
  Smartphone,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import {
  clampZoom,
  DOC_TYPE_LABELS,
  ENTITY_TYPE_LABELS,
  estimatePdfPageCount,
  fmtDateTime,
  formatFileSize,
  isImageMime,
  isPdfMime,
  isPreviewableMime,
} from './mbmcHelpers';

export default function DocumentPreviewModal({ doc, onClose, canDownload = true }) {
  const toast = useToast();
  const [blobUrl, setBlobUrl] = useState(null);
  const [resolvedMime, setResolvedMime] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(100);
  const [fitMode, setFitMode] = useState('width'); // 'width' | 'page' | 'custom'
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [mobileViewport, setMobileViewport] = useState(false);
  const [mobileWidth, setMobileWidth] = useState(390);
  const [downloading, setDownloading] = useState(false);

  const loadContent = useCallback(async () => {
    if (!doc?.id) return;
    setLoading(true);
    setError('');
    setPage(1);
    setTotalPages(1);
    try {
      const res = await mbmcApi.fetchDocumentBlob(doc.id, { download: false });
      const mime = (res.contentType || doc.contentType || '').split(';')[0].trim().toLowerCase();
      setResolvedMime(mime);
      if (isPdfMime(mime) && res.blob) {
        const buf = await res.blob.arrayBuffer();
        setTotalPages(estimatePdfPageCount(new Uint8Array(buf)));
      }
      setBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return res.url;
      });
    } catch (e) {
      setError(e.message || 'Could not load document preview');
    } finally {
      setLoading(false);
    }
  }, [doc?.id, doc?.contentType]);

  useEffect(() => {
    if (!doc?.id) return undefined;
    loadContent();
    return () => {
      setBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, [doc?.id, loadContent]);

  useEffect(() => {
    if (!doc) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doc, onClose]);

  if (!doc) return null;

  const mime = resolvedMime || String(doc.contentType || '').toLowerCase();
  const pdf = isPdfMime(mime);
  const image = isImageMime(mime);
  const previewable = isPreviewableMime(mime);

  async function handleDownload() {
    if (!canDownload) return;
    setDownloading(true);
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
    } finally {
      setDownloading(false);
    }
  }

  function stepZoom(delta) {
    setFitMode('custom');
    setZoom((z) => clampZoom(z + delta));
  }

  const pdfFragment = fitMode === 'width'
    ? `#page=${page}&view=FitH`
    : fitMode === 'page'
    ? `#page=${page}&view=Fit`
    : `#page=${page}&zoom=${zoom}`;

  const toolbarBtn = (active = false) => ({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '5px',
    minHeight: '38px',
    padding: '6px 10px',
    borderRadius: '7px',
    border: active ? '1px solid #0F766E' : '1px solid #CBD5E1',
    backgroundColor: active ? '#0F766E' : '#FFFFFF',
    color: active ? '#FFFFFF' : '#0F172A',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${doc.title || doc.fileName}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.6)',
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: fullscreen ? 0 : '12px',
      }}
    >
      <div
        style={{
          backgroundColor: '#FFFFFF',
          width: '100%',
          maxWidth: fullscreen ? '100vw' : '1080px',
          height: fullscreen ? '100dvh' : '92dvh',
          borderRadius: fullscreen ? 0 : '12px',
          border: fullscreen ? 'none' : '1px solid #CBD5E1',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 24px 50px rgba(15, 23, 42, 0.25)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid #E2E8F0',
            backgroundColor: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '8px',
                backgroundColor: '#F0FDFA',
                border: '1px solid #99F6E4',
                color: '#0F766E',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <FileText size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {doc.title || doc.fileName}
              </div>
              <div style={{ fontSize: '12px', color: '#64748B', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                <span>{DOC_TYPE_LABELS[doc.docType] || doc.docType}</span>
                <span>·</span>
                <span>{ENTITY_TYPE_LABELS[doc.linkedEntityType] || doc.linkedEntityType}</span>
                <span>·</span>
                <span>{formatFileSize(doc.fileSize)}</span>
                {doc.createdAt && (
                  <>
                    <span>·</span>
                    <span>{fmtDateTime(doc.createdAt)}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setMobileViewport((m) => !m)}
              style={toolbarBtn(mobileViewport)}
              title="Toggle mobile preview viewport"
            >
              {mobileViewport ? <Monitor size={14} /> : <Smartphone size={14} />}
              <span>{mobileViewport ? 'Desktop View' : 'Mobile Preview'}</span>
            </button>
            {mobileViewport && (
              <select
                aria-label="Mobile preview width"
                value={mobileWidth}
                onChange={(e) => setMobileWidth(Number(e.target.value))}
                style={{ ...toolbarBtn(false), padding: '6px 8px' }}
              >
                <option value={360}>360px</option>
                <option value={390}>390px</option>
              </select>
            )}
            {canDownload && (
              <button type="button" onClick={handleDownload} disabled={downloading} style={toolbarBtn(false)}>
                <Download size={14} />
                <span>{downloading ? 'Downloading...' : 'Download'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setFullscreen((f) => !f)}
              style={toolbarBtn(false)}
              aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            >
              {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{ ...toolbarBtn(false), backgroundColor: '#F1F5F9' }}
              aria-label="Close document preview"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Viewer Stage */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            backgroundColor: '#E2E8F0',
            overflow: 'auto',
            touchAction: 'pan-x pan-y pinch-zoom',
            display: 'flex',
            justifyContent: 'center',
            alignItems: loading || error || !previewable ? 'center' : 'flex-start',
            padding: mobileViewport ? '16px 10px' : '16px',
          }}
        >
          <div
            style={{
              width: mobileViewport ? `${mobileWidth}px` : '100%',
              maxWidth: '100%',
              minHeight: mobileViewport ? '620px' : '100%',
              backgroundColor: mobileViewport ? '#0F172A' : 'transparent',
              borderRadius: mobileViewport ? '22px' : 0,
              padding: mobileViewport ? '10px' : 0,
              boxShadow: mobileViewport ? '0 16px 40px rgba(15, 23, 42, 0.25)' : 'none',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {mobileViewport && (
              <div style={{ color: '#CBD5E1', fontSize: '11px', fontWeight: 700, marginBottom: '6px' }}>
                Mobile Preview ({mobileWidth}px) · Fit to Width
              </div>
            )}
            <div
              style={{
                width: '100%',
                flex: 1,
                backgroundColor: '#FFFFFF',
                borderRadius: mobileViewport ? '14px' : '8px',
                border: '1px solid #CBD5E1',
                overflow: 'auto',
                display: 'flex',
                alignItems: loading || error || !previewable ? 'center' : 'flex-start',
                justifyContent: 'center',
                minHeight: mobileViewport ? '560px' : '540px',
              }}
            >
              {loading && (
                <div style={{ padding: '40px 20px', textAlign: 'center', color: '#475569' }}>
                  <RefreshCw size={22} className="spin" style={{ marginBottom: '8px' }} />
                  <div style={{ fontWeight: 700, fontSize: '14px' }}>Loading document securely...</div>
                </div>
              )}

              {!loading && error && (
                <div style={{ padding: '32px 20px', textAlign: 'center', maxWidth: '420px' }}>
                  <div style={{ fontWeight: 800, fontSize: '15px', color: '#B91C1C', marginBottom: '6px' }}>
                    Unable to open document preview
                  </div>
                  <div style={{ fontSize: '13px', color: '#475569', marginBottom: '14px' }}>{error}</div>
                  <button type="button" onClick={loadContent} style={toolbarBtn(true)}>
                    <RotateCcw size={14} /> Retry
                  </button>
                </div>
              )}

              {!loading && !error && !previewable && (
                <div style={{ padding: '32px 20px', textAlign: 'center', maxWidth: '420px' }}>
                  <FileText size={32} color="#64748B" style={{ marginBottom: '8px' }} />
                  <div style={{ fontWeight: 800, fontSize: '15px', color: '#0F172A', marginBottom: '6px' }}>
                    Preview not available for this file type
                  </div>
                  <div style={{ fontSize: '13px', color: '#475569', marginBottom: '14px' }}>
                    Supported inline preview formats are PDF, PNG, and JPEG. You can download the file directly.
                  </div>
                  {canDownload && (
                    <button type="button" onClick={handleDownload} style={toolbarBtn(true)}>
                      <Download size={14} /> Download File
                    </button>
                  )}
                </div>
              )}

              {!loading && !error && previewable && blobUrl && image && (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    overflow: 'auto',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '12px',
                  }}
                >
                  <img
                    src={blobUrl}
                    alt={doc.title || doc.fileName}
                    style={{
                      width: fitMode === 'width' ? '100%' : fitMode === 'page' ? 'auto' : `${zoom}%`,
                      maxWidth: fitMode === 'page' ? '100%' : 'none',
                      maxHeight: fitMode === 'page' ? '72dvh' : 'none',
                      height: 'auto',
                      objectFit: 'contain',
                      borderRadius: '6px',
                      border: '1px solid #E2E8F0',
                    }}
                  />
                </div>
              )}

              {!loading && !error && previewable && blobUrl && pdf && (
                <iframe
                  key={`${doc.id}-${page}-${fitMode}-${zoom}`}
                  title={doc.title || doc.fileName}
                  src={`${blobUrl}${pdfFragment}`}
                  style={{
                    width: fitMode === 'custom' ? `${Math.max(100, zoom)}%` : '100%',
                    height: mobileViewport ? '560px' : '74dvh',
                    border: 'none',
                    display: 'block',
                  }}
                />
              )}
            </div>
          </div>
        </div>

        {/* Sticky Bottom Controls (Mobile-friendly with 38-44px targets and zero clipping) */}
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
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => stepZoom(-25)} disabled={zoom <= 50} style={toolbarBtn(false)} aria-label="Zoom out">
              <ZoomOut size={14} />
            </button>
            <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A', minWidth: '48px', textAlign: 'center' }}>
              {fitMode === 'width' ? 'Width' : fitMode === 'page' ? 'Page' : `${zoom}%`}
            </span>
            <button type="button" onClick={() => stepZoom(25)} disabled={zoom >= 250} style={toolbarBtn(false)} aria-label="Zoom in">
              <ZoomIn size={14} />
            </button>
            <button type="button" onClick={() => setFitMode('width')} style={toolbarBtn(fitMode === 'width')}>
              Fit to Width
            </button>
            <button type="button" onClick={() => setFitMode('page')} style={toolbarBtn(fitMode === 'page')}>
              Fit to Page
            </button>
          </div>

          {pdf && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                style={toolbarBtn(false)}
                aria-label="Previous page"
              >
                <ChevronLeft size={14} /> Prev
              </button>
              <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#334155', padding: '0 6px' }}>
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                style={toolbarBtn(false)}
                aria-label="Next page"
              >
                Next <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
