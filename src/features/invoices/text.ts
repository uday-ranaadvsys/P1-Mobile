import { INVOICE_PAYMENT_LABELS, INVOICE_STATUS, INVOICE_STATUS_LABELS, PAYMENT_STATUS } from 'floman-shared/statuses';
import { fileSafe } from '@/lib/fileName';

export { addressCopy, money, personName, statusInWords } from '@/features/quotations/text';

/** An Invoice's status in the words the screens use (shared/statuses.ts). */
export const statusLabel = (status: string) => (INVOICE_STATUS_LABELS as Record<string, string>)[status] ?? status;

/** How far it is received, in words that can't be read as "we paid" (shared/statuses.ts). */
export const receivedLabel = (paymentStatus?: string | null) => (paymentStatus ? (INVOICE_PAYMENT_LABELS as Record<string, string>)[paymentStatus] ?? paymentStatus : null);

/** Approved and not fully received: money can still come in against it. */
export const takesPayment = (inv: { status: string; paymentStatus?: string | null }) => inv.status === INVOICE_STATUS.APPROVED && inv.paymentStatus !== PAYMENT_STATUS.PAID;

/** The PDF's file name as the receiver sees it: Invoice_INV_26-27_0007.pdf (a "/" or ":" in the number would break a file name). */
export const pdfName = (inv: { invoiceNumber: string }) => `Invoice_${fileSafe(inv.invoiceNumber)}.pdf`;
