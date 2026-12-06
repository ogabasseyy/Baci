export function getReceiptPrintStyles(brandPrimary: string): string {
  return `
  @media print {
    .billing-pages > thead { display: table-header-group; break-inside: avoid; }
    /* Reserve the actual footer height on every page, including when a
       merchant's contact and social links wrap onto additional lines. */
    .billing-pages > tfoot {
      display: table-footer-group;
      break-inside: avoid;
      visibility: hidden;
    }
    .billing-pages > tfoot > tr > td { padding-bottom: 5px; }
    .print-page-end {
      display: flow-root;
      position: fixed;
      z-index: 2;
      left: 20px;
      width: calc(210mm - 40px);
      bottom: 5px;
    }
    .billing-pages.ticket { border: 0; box-shadow: none; background: transparent; }
    .billing-pages .header { border: 2px solid #18181b; }
    .billing-document { page: billing; }
    .billing-document::before {
      content: '';
      position: fixed;
      top: 0;
      bottom: 5px;
      left: 20px;
      width: calc(210mm - 40px);
      border-inline: 2px solid #18181b;
      border-radius: 22px;
      box-shadow: 5px 0 0 ${brandPrimary};
      background: #fff;
    }
    .billing-page-end {
      display: flow-root;
      background: #fff;
      border: 2px solid #18181b;
      border-top: 0;
      border-radius: 0 0 22px 22px;
      box-shadow: 5px 5px 0 ${brandPrimary};
    }
    .billing-document .page { padding-block: 0; background: transparent; }
    .items-wrapper > .watermark { display: none; }
    .print-watermark {
      display: block;
      position: fixed;
      top: 50%;
      left: 50%;
      z-index: 2;
    }
    .billing-document .print-watermark { top: calc(50% + 25px); }
    .billing-document .header { padding-block: 12px; }
    .billing-document .content { padding-block: 12px; }
    .billing-document .info-grid { margin-bottom: 8px; }
    .billing-document .ticket-divider { margin-bottom: 10px; }
    .billing-document .items-table { margin-bottom: 10px; }
    .billing-document .items-table th,
    .billing-document .items-table td { padding-block: 6px; }
    .billing-document .section-block { margin-bottom: 10px; }
    .billing-document .section-label { margin-bottom: 6px; }
    .billing-document .summary { margin-bottom: 10px; }
    .billing-document .sum-row { padding-block: 3px; }
    .billing-document .section-label:has(+ .bank-grid) { break-after: avoid; }
    .billing-document .bank-card { padding-block: 8px; }
    .billing-document .bank-row { padding-block: 2px; }
    .billing-document .footer-area { margin-top: 8px; padding-top: 8px; }
  }
`;
}
