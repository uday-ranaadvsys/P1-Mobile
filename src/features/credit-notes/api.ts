import { api, apiWithMessage, type Meta } from '@/api/client';
import type { NoteDeductionSource } from 'floman-shared/taxDeduction';
import type { NoteLine } from 'floman-shared/notes';
import type { EditBlock, HistoryEntry } from '@/features/quotations/api';

type Person = { id?: string; firstName?: string | null; lastName?: string | null; email?: string | null };

/** The Invoice a Credit Note is against (as the server sends it). */
export type CreditNoteSource = {
  id: string;
  invoiceNumber: string;
  invoiceDate?: string | null;
  customerPoNumber?: string | null;
  poDate?: string | null;
  grandTotal: number | string;
  balanceAmount?: number | string | null;
  status?: string;
  extraDiscount?: number | string | null;
  isRoundOff?: boolean | null;
  /** An Invoice's bank account (a Credit Note starts with it); a GRN has none. */
  bankAccountId?: string | null;
  /** Our location the Invoice is billed to: the note is numbered by that location's series. */
  billingLocationId?: string | null;
  vendor?: { id: string; name: string; gstin?: string | null; city?: string | null; state?: string | null } | null;
};

export type CreditNoteItem = {
  id: string;
  invoiceItemId: string | null;
  partName: string;
  partCode?: string | null;
  hsn?: string | null;
  qty: number | string;
  uom: string;
  unitPrice: number | string;
  discount?: number | string | null;
  discountType?: string | null;
  taxRate: number | string;
  taxableAmount?: number | string | null;
  taxAmount?: number | string | null;
  totalAmount?: number | string | null;
};

/** A link of the note's leftover amount to a document (its own Invoice, or another one). */
export type CreditNoteLink = { id: string; invoiceId: string | null; amount: number | string; invoice?: { id: string; invoiceNumber: string } | null };

/** A Credit Note as the list and its detail read it (server: AdjustmentNote, type DEBIT). */
export type CreditNote = {
  id: string;
  noteNumber: string;
  seriesId?: string | null;
  /** The bank account printed on its PDF. */
  bankAccountId?: string | null;
  status: string;
  invoiceId: string | null;
  vendorId: string;
  noteDate: string;
  reason: string;
  partyNoteNumber?: string | null;
  partyNoteDate?: string | null;
  notes?: string | null;
  terms?: string | null;
  approvalRemarks?: string | null;
  returnedAt?: string | null;
  cancellationReason?: string | null;
  cancelledAt?: string | null;
  approvedAt?: string | null;
  editedAt?: string | null;
  editedBy?: Person | null;
  subtotal: number | string;
  discountAmount?: number | string | null;
  extraDiscount?: number | string | null;
  taxAmount: number | string;
  isRoundOff?: boolean | null;
  roundOffAmount?: number | string | null;
  grandTotal: number | string;
  appliedAmount?: number | string | null;
  refundedAmount?: number | string | null;
  unappliedAmount?: number | string | null;
  customFields?: Record<string, unknown> | null;
  createdAt: string;
  vendor?: { id: string; name: string; gstin?: string | null; city?: string | null; state?: string | null } | null;
  invoice?: CreditNoteSource | null;
  items?: CreditNoteItem[];
  allocations?: CreditNoteLink[];
  refunds?: { id: string; amount: number | string; payment: { id: string; paymentDate: string; mode: string; referenceNo?: string | null } }[];
  createdBy?: Person | null;
  approvedBy?: Person | null;
  cancelledBy?: Person | null;
  auditLogs?: HistoryEntry[];
};

/** The cards' counts on the web's Credit Notes screen (the list's `meta.stats`). */
export type CreditNoteStats = {
  total: number;
  draft: number;
  pendingApproval: number;
  returned: number;
  issued: number;
  cancelled: number;
  totalValue: number;
  unlinked: number;
  unused: number;
  pendingApprovalValue: number;
};

export type CreditNoteFilters = { search?: string; status?: string; unused?: boolean; sort?: string; amount?: string; from?: string; to?: string; vendorId?: string };

const query = (params: Record<string, string | number | undefined>) => {
  const pairs = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  return pairs.length ? `?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : '';
};

/** One page of Credit Notes and the cards' counts (GET /credit-notes). */
export async function listCreditNotes(page: number, limit: number, f: CreditNoteFilters) {
  const { unused, ...rest } = f;
  const { data, meta } = await apiWithMessage<CreditNote[]>(`/credit-notes${query({ page, limit, ...rest, unused: unused ? 'true' : undefined })}`);
  return { rows: data, meta: meta as (Meta & { stats?: CreditNoteStats }) | null };
}

/** One Credit Note with its lines, links, refunds and history (GET /credit-notes/:id). */
export const getCreditNote = (id: string) => api<CreditNote>(`/credit-notes/${id}`);

/** A Invoice a note can be raised against, for the picker (GET /credit-notes/sources). */
export type CreditNoteSourceChoice = { id: string; number: string; reference: string | null; date: string | null; amount: number | string; partyId: string; partyName: string };
export const listSources = (search: string) => api<CreditNoteSourceChoice[]>(`/credit-notes/sources${query({ search: search || undefined })}`);

/** The Invoice and its lines with what is still left to take off each (not counting the note being edited), and its TDS / TCS. */
export type SourceLines = { source: CreditNoteSource; lines: NoteLine[]; deductions?: Partial<Record<'TCS' | 'GST_TDS' | 'TDS', NoteDeductionSource>> };
export const getSourceLines = (sourceId: string, noteId?: string) => api<SourceLines>(`/credit-notes/source-lines${query({ sourceId, noteId })}`);

export type CreditNotePayload = Record<string, unknown>;

/** Saves a new Credit Note as a Draft, for approval, or approved (POST /credit-notes). */
export const createCreditNote = (body: CreditNotePayload) => apiWithMessage<CreditNote>('/credit-notes', { method: 'POST', body });

/** Saves a Draft, waiting or returned note, or an approved one being edited (it goes for approval again): PUT /credit-notes/:id. */
export const updateCreditNote = (id: string, body: CreditNotePayload) => apiWithMessage<CreditNote>(`/credit-notes/${id}`, { method: 'PUT', body });

export const cancelCreditNote = (id: string, reason: string) => apiWithMessage<CreditNote>(`/credit-notes/${id}/cancel`, { method: 'POST', body: { reason } });

/** A cancelled note back as a Draft with the same number (only while the company's lock is off). */
export const restoreCreditNote = (id: string, reason: string) => apiWithMessage<CreditNote>(`/credit-notes/${id}/restore`, { method: 'POST', body: reason ? { reason } : {} });

/** What stops Edit on an approved note (the company's lock, or money refunded from it). */
export const creditNoteEditCheck = async (id: string) => (await api<{ block: EditBlock | null }>(`/credit-notes/${id}/edit-check`)).block;
