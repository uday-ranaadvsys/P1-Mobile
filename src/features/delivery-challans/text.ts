import { DC_STATUS, DC_STATUS_LABELS } from 'floman-shared/statuses';
import { fileSafe } from '@/lib/fileName';

export { addressCopy, money, personName, statusInWords } from '@/features/quotations/text';

/** An Outward DC's status in the words the screens use (shared/statuses.ts). */
export const statusLabel = (status: string) => (DC_STATUS_LABELS as Record<string, string>)[status] ?? status;

/** Sent: issued and out of draft. The server keeps these lists in services/deliveryChallanEdit.service.ts, not in shared/ yet. */
export const SENT_DC_STATUSES: string[] = [DC_STATUS.CREATED, DC_STATUS.PENDING_RETURN, DC_STATUS.PARTIALLY_RETURNED, DC_STATUS.FULLY_RETURNED];
/** A sent DC that was edited and waits for approval, or was sent back to the editor. */
export const WAITING_DC_STATUSES: string[] = [DC_STATUS.PENDING_APPROVAL, DC_STATUS.RETURNED];
/** Sent or waiting: an Edit of it goes back for approval and never back to Draft. */
export const EDITABLE_AFTER_SENT: string[] = [...SENT_DC_STATUSES, ...WAITING_DC_STATUSES];
/** Still out with the customer: the return date matters. */
export const OUT_DC_STATUSES: string[] = [DC_STATUS.PENDING_RETURN, DC_STATUS.PARTIALLY_RETURNED];

/** The PDF's file name as the receiver sees it: Outward_DC_DC_26-27_0007.pdf (a "/" or ":" in the number would break a file name). */
export const pdfName = (dc: { dcNumber: string }) => `Outward_DC_${fileSafe(dc.dcNumber)}.pdf`;
