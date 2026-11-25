import { SO_STATUS, SO_STATUS_LABELS } from 'floman-shared/statuses';
import { fileSafe } from '@/lib/fileName';

export { addressCopy, money, personName, statusInWords } from '@/features/quotations/text';

/** A Sales Order's status in the words the screens use (shared/statuses.ts). */
export const statusLabel = (status: string) => (SO_STATUS_LABELS as Record<string, string>)[status] ?? status;

/** Orders that are finished or void: their delivery date no longer matters. */
export const CLOSED_STATUSES: string[] = [SO_STATUS.FULLY_INVOICED, SO_STATUS.CANCELLED];

/** The PDF's file name as the receiver sees it: Sales_Order_SO_26-27_0007.pdf (a "/" or ":" in the number would break a file name). */
export const pdfName = (so: { soNumber: string }) => `Sales_Order_${fileSafe(so.soNumber)}.pdf`;
