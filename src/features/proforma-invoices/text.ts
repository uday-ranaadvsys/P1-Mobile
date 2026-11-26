import { PROFORMA_STATUS } from 'floman-shared/statuses';
import { fileSafe } from '@/lib/fileName';

export { addressCopy, money, personName, statusInWords } from '@/features/quotations/text';

/**
 * A Proforma's status in words: the web's list words (client features/proforma-invoices/pages/ProformaInvoices.tsx).
 * Copied here until the web moves them into shared/ (there is no PROFORMA_STATUS_LABELS yet).
 */
export const STATUS_LABEL: Record<string, string> = {
  [PROFORMA_STATUS.DRAFT]: 'Draft',
  [PROFORMA_STATUS.PENDING_APPROVAL]: 'Waiting for approval',
  [PROFORMA_STATUS.RETURNED]: 'Returned',
  [PROFORMA_STATUS.APPROVED]: 'Approved',
  [PROFORMA_STATUS.CONVERTED]: 'Converted',
  [PROFORMA_STATUS.CANCELLED]: 'Cancelled',
};
export const statusLabel = (status: string) => STATUS_LABEL[status] ?? status;

/** Converted or cancelled: how long it stays valid no longer matters. */
export const CLOSED_STATUSES: string[] = [PROFORMA_STATUS.CONVERTED, PROFORMA_STATUS.CANCELLED];

/** Edited from these, it goes for approval again with the same number (the web's invoiceKinds.ts approvedStatuses). */
export const APPROVED_PROFORMA_STATUSES: string[] = [PROFORMA_STATUS.APPROVED, PROFORMA_STATUS.CONVERTED];

/** The PDF's file name as the receiver sees it: Proforma_PI_26-27_0007.pdf (a "/" or ":" in the number would break a file name). */
export const pdfName = (p: { proformaNumber: string }) => `Proforma_${fileSafe(p.proformaNumber)}.pdf`;
