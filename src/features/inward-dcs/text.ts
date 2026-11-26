import { INWARD_DC_STATUS, INWARD_DC_STATUS_LABELS } from 'floman-shared/statuses';
import type { IdcLine } from './api';

export { money, personName, statusInWords } from '@/features/quotations/text';

/** An Inward DC's status in the screen's words (shared/statuses.ts). */
export const statusLabel = (status: string) => (INWARD_DC_STATUS_LABELS as Record<string, string>)[status] ?? status;

/** Made (not a draft, not cancelled): an edit of it goes for approval and never back to Draft. */
export const isMade = (status: string) => status !== INWARD_DC_STATUS.DRAFT && status !== INWARD_DC_STATUS.CANCELLED;

/** The customer's challan numbers on its lines, once each, comma-separated ("4512, 4513"), as the web's list. */
export const customerDcNumbers = (items?: IdcLine[] | null) => [...new Set((items ?? []).map((i) => i.customerDcNumber?.trim()).filter(Boolean))].join(', ');
