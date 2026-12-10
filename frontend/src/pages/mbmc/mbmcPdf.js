import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

function safeCell(val) {
  if (val === 0) return '0';
  if (val == null || val === '') return '—';
  return String(val).replace(/₹/g, 'Rs. ');
}

function formatNow() {
  try {
    return new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date().toISOString().slice(0, 16);
  }
}

/**
 * Generates a structured, paginated A4 PDF report with municipal header,
 * summary cards, clean bordered table, optional cumulative totals foot row, and page numbers.
 */
export function downloadFormattedMbmcPdf({
  title = 'Public Health Summary Report',
  subtitle = '',
  scopeLabel = 'All MBMC Health Centres',
  generatedAt = '',
  summaryPairs = [],
  columns = [],
  rows = [],
  totalsRow = null,
  footerTotals = null,
  filename = 'mbmc_report.pdf',
}) {
  const safeCols = (columns || []).map((c) =>
    typeof c === 'string' ? { key: c, label: c } : c,
  );
  const landscape = safeCols.length >= 6;
  const doc = new jsPDF({
    orientation: landscape ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 36;

  // Municipal Top Header Banner
  doc.setFillColor(15, 118, 110); // #0F766E
  doc.rect(0, 0, pageWidth, 64, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('MIRA-BHAYANDAR MUNICIPAL CORPORATION · PUBLIC HEALTH DEPARTMENT', marginX, 24);

  doc.setFontSize(15);
  doc.text(safeCell(title), marginX, 46);

  // Sub-header metadata line
  let y = 84;
  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const printedLabel = generatedAt ? String(generatedAt) : formatNow();
  const metaParts = [`Scope: ${safeCell(scopeLabel)}`, `Generated: ${printedLabel}`];
  if (subtitle) metaParts.unshift(safeCell(subtitle));
  doc.text(metaParts.join('   |   '), marginX, y, { maxWidth: pageWidth - marginX * 2 });
  y += 18;

  // Clean KPI Summary Boxes Strip (if summaryPairs provided)
  if (Array.isArray(summaryPairs) && summaryPairs.length > 0) {
    const boxes = summaryPairs.slice(0, 4);
    const gap = 10;
    const usableW = pageWidth - marginX * 2;
    const boxW = (usableW - gap * (boxes.length - 1)) / boxes.length;
    const boxH = 44;

    boxes.forEach((pair, idx) => {
      const bx = marginX + idx * (boxW + gap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(bx, y, boxW, boxH, 5, 5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(safeCell(pair.label).toUpperCase(), bx + 8, y + 15, { maxWidth: boxW - 16 });

      doc.setFontSize(13);
      doc.setTextColor(15, 23, 42);
      doc.text(safeCell(pair.value), bx + 8, y + 34, { maxWidth: boxW - 16 });
    });

    y += boxH + 14;
  }

  // Main Structured Table via autoTable
  const head = [safeCols.map((c) => safeCell(c.label))];
  const body = (rows || []).map((row) =>
    safeCols.map((c) => (typeof c.pdfRender === 'function' ? safeCell(c.pdfRender(row)) : safeCell(row?.[c.key]))),
  );

  let footRowCells = null;
  if (totalsRow && body.length > 0 && safeCols.length > 0) {
    if (Array.isArray(totalsRow)) {
      footRowCells = safeCols.map((c, idx) => {
        const raw = totalsRow[idx];
        const text = idx === 0 && (raw == null || raw === '')
          ? 'Cumulative Total'
          : (raw == null || raw === '' ? '' : safeCell(raw));
        return {
          content: text,
          styles: { halign: c.align === 'right' ? 'right' : 'left' },
        };
      });
    } else if (typeof totalsRow === 'object') {
      footRowCells = safeCols.map((c, idx) => {
        const raw = totalsRow[c.key];
        const text = idx === 0 && (raw == null || raw === '')
          ? 'Cumulative Total'
          : (raw == null || raw === '' ? '' : safeCell(raw));
        return {
          content: text,
          styles: { halign: c.align === 'right' ? 'right' : 'left' },
        };
      });
    }
  }

  let tableEndY = y + 20;

  if (body.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(10.5);
    doc.setTextColor(100, 116, 139);
    doc.text('No records match the selected filters.', marginX, y + 16);
    tableEndY = y + 32;
  } else {
    const columnStyles = {};
    safeCols.forEach((c, idx) => {
      if (c.align === 'right') {
        columnStyles[idx] = { halign: 'right' };
      }
    });

    autoTable(doc, {
      startY: y,
      head,
      body,
      foot: footRowCells ? [footRowCells] : undefined,
      showFoot: 'lastPage',
      margin: { left: marginX, right: marginX, bottom: 42 },
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.5,
        cellPadding: 6,
        textColor: [15, 23, 42],
        lineColor: [226, 232, 240],
        lineWidth: 0.6,
        valign: 'middle',
      },
      headStyles: {
        fillColor: [15, 118, 110],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.5,
      },
      footStyles: {
        fillColor: [204, 251, 241], // #CCFBF1 light teal highlight
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: 8.5,
        lineColor: [153, 246, 228],
        lineWidth: 0.7,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles,
    });
    tableEndY = (doc.lastAutoTable?.finalY || y) + 14;
  }

  // Compact Cumulative Totals summary block at the bottom when totals exist
  const bottomTotals =
    Array.isArray(footerTotals) && footerTotals.length > 0
      ? footerTotals
      : (footRowCells && Array.isArray(summaryPairs) && summaryPairs.length > 0 ? summaryPairs : []);

  if (bottomTotals.length > 0) {
    const items = bottomTotals.slice(0, 5);
    const blockH = 50;
    if (tableEndY + blockH > pageHeight - 36) {
      doc.addPage();
      tableEndY = 36;
    }
    const usableW = pageWidth - marginX * 2;
    doc.setFillColor(240, 253, 250); // #F0FDFA
    doc.setDrawColor(153, 246, 228); // #99F6E4
    doc.roundedRect(marginX, tableEndY, usableW, blockH, 5, 5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 118, 110);
    doc.text('CUMULATIVE TOTALS', marginX + 10, tableEndY + 13);

    const colW = (usableW - 20) / items.length;
    items.forEach((pair, idx) => {
      const ix = marginX + 10 + idx * colW;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(71, 85, 105);
      doc.text(safeCell(pair.label).toUpperCase(), ix, tableEndY + 26, { maxWidth: colW - 8 });

      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.text(safeCell(pair.value), ix, tableEndY + 41, { maxWidth: colW - 8 });
    });
  }

  // Stamp municipal footer and total pages cleanly across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFillColor(255, 255, 255);
    doc.rect(marginX, pageHeight - 30, pageWidth - marginX * 2, 18, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Mira-Bhayandar Municipal Corporation · Health Administration Report', marginX, pageHeight - 18);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 18, { align: 'right' });
  }

  doc.save(filename);
}
