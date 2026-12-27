import { Organization } from '../types/nexora.ts';

export interface PrintableDocumentItem {
  sku?: string | null;
  description?: string;
  productName?: string;
  quantity: number;
  unitPrice: number | string;
  discountAmount?: number | string;
  taxRate?: number | string;
  taxAmount?: number | string;
  lineTotal: number | string;
}

export interface PrintablePaymentRecord {
  id: number;
  amount: number | string;
  method: string;
  referenceNumber?: string | null;
  paidAt: string;
}

export interface PrintableCommercialDocument {
  type: 'INVOICE' | 'QUOTATION';
  documentNumber: string;
  status: string;
  issueDate: string;
  dueDateOrValidUntil: string;
  organization: Organization | null;
  clientName: string;
  clientEmail?: string | null;
  clientAddress?: string | null;
  clientTaxId?: string | null;
  subtotalAmount: number | string;
  discountAmount: number | string;
  taxRate: number | string;
  taxAmount: number | string;
  totalAmount: number | string;
  amountPaid?: number | string;
  balanceDue?: number | string;
  linkedOrderNumber?: string | null;
  linkedQuotationNumber?: string | null;
  paymentStatusLabel?: string | null;
  notes?: string | null;
  items: PrintableDocumentItem[];
  payments?: PrintablePaymentRecord[];
  formatCurrency: (val: number | string) => string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildCommercialDocumentHtml(doc: PrintableCommercialDocument): string {
  const orgName = escapeHtml(doc.organization?.name || 'NEXORA BUSINESS AI WORKSPACE');
  const orgIndustry = escapeHtml(doc.organization?.industry || 'Enterprise Operations');
  const orgAddress = escapeHtml(
    doc.organization?.businessAddress || 'Registered Corporate Headquarters'
  );
  const orgTaxId = escapeHtml(doc.organization?.taxId || 'TAX-REG-VERIFIED');
  const orgCurrency = escapeHtml(doc.organization?.currency || 'USD');
  const rawLogoUrl = String(doc.organization?.logoUrl || '').trim();
  const safeLogoUrl =
    /^https?:\/\//i.test(rawLogoUrl) || /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(rawLogoUrl) || /^\/api\/organizations\/\d+\/storage\/download\/\d+/i.test(rawLogoUrl)
      ? escapeHtml(rawLogoUrl)
      : '';

  const itemsRowsHtml = doc.items
    .map((item, index) => {
      const label = escapeHtml(item.description || item.productName || `Item #${index + 1}`);
      const sku = escapeHtml(item.sku || '—');
      return `
        <tr>
          <td class="num">${index + 1}</td>
          <td>
            <div class="item-title">${label}</div>
            <div class="item-sku">SKU: ${sku}</div>
          </td>
          <td class="num">${Number(item.quantity || 1)}</td>
          <td class="num">${escapeHtml(doc.formatCurrency(item.unitPrice || 0))}</td>
          <td class="num">${escapeHtml(doc.formatCurrency(item.discountAmount || 0))}</td>
          <td class="num">${Number(item.taxRate || 0).toFixed(2)}% (${escapeHtml(
            doc.formatCurrency(item.taxAmount || 0)
          )})</td>
          <td class="num strong">${escapeHtml(doc.formatCurrency(item.lineTotal || 0))}</td>
        </tr>
      `;
    })
    .join('');

  const paymentsHtml =
    doc.type === 'INVOICE' && doc.payments && doc.payments.length > 0
      ? `
      <div class="section">
        <div class="section-title">Payment &amp; Settlement Ledger</div>
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Method</th>
              <th>Reference</th>
              <th class="num">Amount Settled</th>
            </tr>
          </thead>
          <tbody>
            ${doc.payments
              .map(
                (p) => `
              <tr>
                <td class="mono">${escapeHtml(
                  new Date(p.paidAt || Date.now()).toISOString().slice(0, 10)
                )}</td>
                <td>${escapeHtml(p.method)}</td>
                <td class="mono">${escapeHtml(p.referenceNumber || '—')}</td>
                <td class="num strong">${escapeHtml(doc.formatCurrency(p.amount))}</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(doc.type)} ${escapeHtml(doc.documentNumber)} — ${orgName}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: #0f172a;
      background: #ffffff;
      padding: 40px;
      line-height: 1.5;
      font-size: 13px;
    }
    .page {
      max-width: 840px;
      margin: 0 auto;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 40px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 24px;
      margin-bottom: 28px;
    }
    .brand-box {
      max-width: 55%;
    }
    .brand-mark {
      display: inline-block;
      background: #0f172a;
      color: #ffffff;
      font-weight: 700;
      font-size: 11px;
      letter-spacing: 0.14em;
      padding: 4px 10px;
      border-radius: 4px;
      text-transform: uppercase;
      margin-bottom: 10px;
    }
    .brand-logo {
      max-height: 44px;
      max-width: 180px;
      object-fit: contain;
      display: block;
      margin-bottom: 10px;
    }
    .org-name {
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #0f172a;
    }
    .org-meta {
      color: #475569;
      font-size: 12px;
      margin-top: 4px;
    }
    .doc-meta {
      text-align: right;
    }
    .doc-type {
      font-size: 24px;
      font-weight: 800;
      letter-spacing: -0.03em;
      color: #4f46e5;
    }
    .doc-number {
      font-family: 'JetBrains Mono', monospace;
      font-size: 14px;
      font-weight: 600;
      color: #0f172a;
      margin-top: 4px;
    }
    .status-badge {
      display: inline-block;
      margin-top: 8px;
      padding: 3px 10px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      border-radius: 4px;
      background: #f1f5f9;
      color: #334155;
      border: 1px solid #cbd5e1;
    }
    .grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
      margin-bottom: 28px;
    }
    .panel {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 16px;
    }
    .panel-label {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      color: #64748b;
      margin-bottom: 6px;
    }
    .client-name {
      font-size: 15px;
      font-weight: 700;
      color: #0f172a;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      padding: 4px 0;
      border-bottom: 1px dashed #e2e8f0;
    }
    .meta-row:last-child {
      border-bottom: none;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 24px;
    }
    th {
      background: #0f172a;
      color: #ffffff;
      text-align: left;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      padding: 10px 12px;
    }
    td {
      padding: 12px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
      font-size: 12.5px;
    }
    .num {
      text-align: right;
      font-family: 'JetBrains Mono', monospace;
      font-variant-numeric: tabular-nums;
    }
    .mono {
      font-family: 'JetBrains Mono', monospace;
    }
    .strong {
      font-weight: 700;
    }
    .item-title {
      font-weight: 600;
      color: #0f172a;
    }
    .item-sku {
      font-size: 11px;
      color: #64748b;
      font-family: 'JetBrains Mono', monospace;
    }
    .totals-wrap {
      display: flex;
      justify-content: flex-end;
      margin-bottom: 28px;
    }
    .totals-box {
      width: 340px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 16px;
      background: #f8fafc;
    }
    .total-row {
      display: flex;
      justify-content: space-between;
      padding: 6px 0;
      font-size: 13px;
      color: #334155;
    }
    .total-row.grand {
      border-top: 2px solid #0f172a;
      margin-top: 8px;
      padding-top: 10px;
      font-size: 16px;
      font-weight: 800;
      color: #0f172a;
    }
    .total-row.balance {
      color: #4f46e5;
      font-weight: 700;
    }
    .section {
      margin-top: 20px;
    }
    .section-title {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #475569;
      margin-bottom: 8px;
    }
    .notes-box {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 12px 16px;
      background: #ffffff;
      color: #475569;
      font-size: 12px;
    }
    .footer {
      margin-top: 32px;
      padding-top: 16px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: #64748b;
    }
    @page {
      size: A4;
      margin: 12mm;
    }
    .sig-row {
      margin-top: 32px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 32px;
    }
    .sig-box {
      border-top: 1px solid #cbd5e1;
      padding-top: 8px;
      font-size: 11px;
      color: #475569;
    }
    @media print {
      body { padding: 0; }
      .page { border: none; padding: 16px; max-width: 100%; }
    }
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      <div class="brand-box">
        ${
          safeLogoUrl
            ? `<img src="${safeLogoUrl}" alt="${orgName} logo" class="brand-logo" referrerpolicy="no-referrer" onerror="this.style.display='none'" />`
            : `<div class="brand-mark">${orgName}</div>`
        }
        <div class="org-name">${orgName}</div>
        <div class="org-meta">${orgIndustry}</div>
        <div class="org-meta">${orgAddress}</div>
        <div class="org-meta mono">GST / Tax ID: ${orgTaxId} · Base Currency: ${orgCurrency}</div>
      </div>
      <div class="doc-meta">
        <div class="doc-type">${escapeHtml(doc.type)}</div>
        <div class="doc-number">${escapeHtml(doc.documentNumber)}</div>
        <div class="status-badge">${escapeHtml(
          (doc.paymentStatusLabel || doc.status).replace(/_/g, ' ')
        )}</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-label">Billed / Quoted To</div>
        <div class="client-name">${escapeHtml(doc.clientName)}</div>
        ${doc.clientEmail ? `<div class="org-meta">${escapeHtml(doc.clientEmail)}</div>` : ''}
        ${doc.clientAddress ? `<div class="org-meta">${escapeHtml(doc.clientAddress)}</div>` : ''}
        ${
          doc.clientTaxId
            ? `<div class="org-meta mono">Customer GST / Tax ID: ${escapeHtml(doc.clientTaxId)}</div>`
            : ''
        }
      </div>
      <div class="panel">
        <div class="panel-label">Document Telemetry</div>
        <div class="meta-row">
          <span>Document Number</span>
          <span class="mono strong">${escapeHtml(doc.documentNumber)}</span>
        </div>
        <div class="meta-row">
          <span>Issue Date</span>
          <span class="mono">${escapeHtml(doc.issueDate)}</span>
        </div>
        <div class="meta-row">
          <span>${doc.type === 'INVOICE' ? 'Payment Due Date' : 'Valid Until'}</span>
          <span class="mono strong">${escapeHtml(doc.dueDateOrValidUntil)}</span>
        </div>
        <div class="meta-row">
          <span>Currency</span>
          <span class="mono">${orgCurrency}</span>
        </div>
        ${
          doc.linkedOrderNumber
            ? `
        <div class="meta-row">
          <span>Sales Order Ref</span>
          <span class="mono">${escapeHtml(doc.linkedOrderNumber)}</span>
        </div>`
            : ''
        }
        ${
          doc.linkedQuotationNumber
            ? `
        <div class="meta-row">
          <span>Quotation Ref</span>
          <span class="mono">${escapeHtml(doc.linkedQuotationNumber)}</span>
        </div>`
            : ''
        }
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width: 40px;" class="num">#</th>
          <th>Item Description &amp; SKU</th>
          <th style="width: 70px;" class="num">Qty</th>
          <th style="width: 110px;" class="num">Unit Price</th>
          <th style="width: 100px;" class="num">Discount</th>
          <th style="width: 140px;" class="num">GST / Tax</th>
          <th style="width: 120px;" class="num">Line Total</th>
        </tr>
      </thead>
      <tbody>
        ${itemsRowsHtml}
      </tbody>
    </table>

    <div class="totals-wrap">
      <div class="totals-box">
        <div class="total-row">
          <span>Subtotal</span>
          <span class="num">${escapeHtml(doc.formatCurrency(doc.subtotalAmount))}</span>
        </div>
        <div class="total-row">
          <span>Total Discount</span>
          <span class="num">-${escapeHtml(doc.formatCurrency(doc.discountAmount))}</span>
        </div>
        <div class="total-row">
          <span>GST / Tax (${Number(doc.taxRate || 0).toFixed(2)}%)</span>
          <span class="num">${escapeHtml(doc.formatCurrency(doc.taxAmount))}</span>
        </div>
        <div class="total-row grand">
          <span>Grand Total</span>
          <span class="num">${escapeHtml(doc.formatCurrency(doc.totalAmount))}</span>
        </div>
        ${
          doc.type === 'INVOICE'
            ? `
          <div class="total-row" style="margin-top: 6px;">
            <span>Amount Paid</span>
            <span class="num">${escapeHtml(doc.formatCurrency(doc.amountPaid || 0))}</span>
          </div>
          <div class="total-row balance">
            <span>Balance Due</span>
            <span class="num">${escapeHtml(doc.formatCurrency(doc.balanceDue ?? doc.totalAmount))}</span>
          </div>
        `
            : ''
        }
      </div>
    </div>

    ${paymentsHtml}

    ${
      doc.notes
        ? `
      <div class="section">
        <div class="section-title">Terms &amp; Commercial Notes</div>
        <div class="notes-box">${escapeHtml(doc.notes)}</div>
      </div>
    `
        : ''
    }

    <div class="sig-row">
      <div class="sig-box">
        <div><strong>Prepared / Authorized By</strong></div>
        <div style="margin-top: 18px;">${orgName}</div>
      </div>
      <div class="sig-box">
        <div><strong>Customer Acceptance</strong></div>
        <div style="margin-top: 18px;">${escapeHtml(doc.clientName)}</div>
      </div>
    </div>

    <div class="footer">
      <span>Generated by ${orgName}</span>
      <span class="mono">Verified Commercial Record · ${escapeHtml(doc.documentNumber)}</span>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Triggers browser print / Save-as-PDF using an in-DOM hidden iframe (no window.open needed).
 */
export function printCommercialDocumentPdf(doc: PrintableCommercialDocument) {
  const html = buildCommercialDocumentHtml(doc);
  const existingFrame = document.getElementById('nexora-print-frame');
  if (existingFrame) {
    existingFrame.remove();
  }

  const iframe = document.createElement('iframe');
  iframe.id = 'nexora-print-frame';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const frameDoc = iframe.contentWindow?.document;
  if (frameDoc) {
    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    }, 250);
  }
}

/**
 * Downloads a standalone printable commercial document file.
 */
export function downloadCommercialDocumentFile(doc: PrintableCommercialDocument) {
  const html = buildCommercialDocumentHtml(doc);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${doc.documentNumber.toLowerCase().replace(/[^a-z0-9-_]/g, '-')}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
