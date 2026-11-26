import { NOTE_STATUS } from 'floman-shared/statuses';
import { fileSafe } from '@/lib/fileName';
import type { CreditNote } from './api';

/** The unused pill: issued notes with an amount not linked or refunded yet (the web's UNUSED). */
export const UNUSED = 'UNUSED';

/**
 * A Credit Note's status as people read it (the web's STATUS_FILTER_OPTIONS in Notes.tsx; the saved codes stay as they
 * are). Copied here until the web moves it into shared/.
 */
export const STATUS_LABEL: Record<string, string> = {
  [NOTE_STATUS.DRAFT]: 'Draft',
  [NOTE_STATUS.PENDING_APPROVAL]: 'Waiting for approval',
  [NOTE_STATUS.RETURNED]: 'Returned',
  [NOTE_STATUS.APPROVED]: 'Approved',
  [UNUSED]: 'Unused',
  [NOTE_STATUS.CANCELLED]: 'Cancelled',
};
export const statusLabel = (status: string) => STATUS_LABEL[status] ?? status;

/** A note can be edited until it is issued (or cancelled); an approved one goes for approval again. */
export const EDITABLE: string[] = [NOTE_STATUS.DRAFT, NOTE_STATUS.PENDING_APPROVAL, NOTE_STATUS.RETURNED];

/** The PDF's file name: the note's own number (the slash as a look-alike, see fileSafe); "CN_" only when the number does not start with "DN". */
export const pdfName = (note: Pick<CreditNote, 'noteNumber'>) => {
  const safe = fileSafe(note.noteNumber);
  return `${/^CN/i.test(safe) ? '' : 'CN_'}${safe}.pdf`;
};

/** The Invoice it is against, in a few words (its customer PO labelled, as the standard says). */
export const sourceText = (note: Pick<CreditNote, 'invoice'>) => (note.invoice ? [note.invoice.invoiceNumber, note.invoice.customerPoNumber && `PO No: ${note.invoice.customerPoNumber}`].filter(Boolean).join(' · ') : '');
