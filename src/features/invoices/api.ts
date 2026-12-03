import { api, apiWithMessage, type Meta } from '@/api/client';
import type { ReceivedPayment } from 'floman-shared/payments';
import type { EditBlock, HistoryEntry } from '@/features/quotations/api';

export type { EditBlock, HistoryEntry, ReceivedPayment };

export type InvoiceItem = {
  id: string;
  soItemId?: string | null;
  /** Made from an Outward DC line / Inward DC line (set on the web). */
  dcItemId?: string | null;
  idcItemId?: string | null;
  dcItem?: { dcId?: string; deliveryChallan?: { id: string } | null } | null;
  /** An Inward DC-made line: its Balance before this invoice (detail only). */
  idcLeft?: number | null;
  partId?: string | null;
  partName: string;
  partCode?: string | null;
  partDescription?: string | null;
  scopeOfWork?: string | null;
  hsn?: string | null;
  qty: number | string;
  freeQty?: number | string;
  uom: string;
  unitPrice: number | string;
  discount?: number | string | null;
  discountType?: string | null;
  taxRate: number | string;
  taxAmount?: number | string | null;
  totalAmount?: number | string | null;
  /** The Outward DCs and customer material it shows (Annexure); kept as they are when the app edits the invoice. */
  dcLinks?: { id: string; usedQty: number | string; dcItem?: { uom?: string; deliveryChallan?: { dcNumber: string } | null } | null }[];
  inwardLinks?: { id: string; usedQty: number | string; inwardDcItemId?: string; inwardDcItem?: { id?: string; uom?: string; qty?: number | string; customerDcNumber?: string | null; inwardDc?: { idcNumber: string; idcDate?: string } | null } | null }[];
};

type PartyAddressText = { text?: string } | null;

/** An Invoice as the list and its detail read it (server: Invoice). Money arrives as text or numbers. */
export type Invoice = {
  id: string;
  invoiceNumber: string;
  status: string;
  paymentStatus?: string | null;
  invoiceDate: string;
  dueDate?: string | null;
  paymentTerms?: string | null;
  customerPoNumber?: string | null;
  poDate?: string | null;
  reference?: string | null;
  projectName?: string | null;
  projectCode?: string | null;
  clientName?: string | null;
  notes?: string | null;
  terms?: string | null;
  /** The taxable amount. */
  totalAmount: number | string;
  taxAmount: number | string;
  grandTotal: number | string;
  paidAmount?: number | string | null;
  balanceAmount?: number | string | null;
  creditedAmount?: number | string | null;
  tdsAmount?: number | string | null;
  extraDiscount?: number | string | null;
  discountAmount?: number | string | null;
  tcsRate?: number | string | null;
  tcsAmount?: number | string | null;
  gstTdsRate?: number | string | null;
  gstTdsAmount?: number | string | null;
  incomeTdsRate?: number | string | null;
  incomeTdsAmount?: number | string | null;
  approvalRemarks?: string | null;
  approvedAt?: string | null;
  returnedAt?: string | null;
  cancellationReason?: string | null;
  cancelledAt?: string | null;
  editedAt?: string | null;
  approvedBy?: { id: string; firstName?: string | null; lastName?: string | null; email?: string | null } | null;
  createdAt: string;
  vendorId?: string;
  vendor?: { id: string; name: string; gstin?: string | null; city?: string | null; state?: string | null } & Record<string, unknown> | null;
  billTo?: PartyAddressText;
  shipTo?: PartyAddressText;
  customFields?: Record<string, unknown> | null;
  supplyType?: string | null;
  isRoundOff?: boolean | null;
  seriesId?: string | null;
  bankAccountId?: string | null;
  salesOrderId?: string | null;
  proformaInvoiceId?: string | null;
  billingAddressId?: string | null;
  billingLocationId?: string | null;
  shippingLocationId?: string | null;
  shippingAddressId?: string | null;
  ewayBillNo?: string | null;
  salesOrder?: { id: string; soNumber: string; status?: string; customerPoNumber?: string } | null;
  proformaInvoice?: { id: string; proformaNumber: string; status: string } | null;
  items?: InvoiceItem[];
  creditNotes?: { id: string; noteNumber: string; status: string; grandTotal: number | string; noteDate?: string }[];
  paymentLinks?: { id: string; amount: number | string; tdsAmount?: number | string | null; payment: { id: string; paymentDate: string; mode?: string; status: string; amount: number | string } }[];
  /** The payments that settle it, latest first (only on its detail): what an edit to less than received takes back. */
  receivedPayments?: ReceivedPayment[];
  auditLogs?: HistoryEntry[];
};

/** The cards' counts and money on the web's Invoices screen (the list's meta.stats). */
export type InvoiceStats = {
  total: number;
  draft: number;
  pendingApproval: number;
  returned: number;
  issued: number;
  unpaid: number;
  partiallyPaid: number;
  paid: number;
  cancelled: number;
  toCollectValue: number;
  overdue: number;
};

export type InvoiceFilters = { search?: string; status?: string; paymentStatus?: string; sort?: string; amount?: string; from?: string; to?: string; vendorId?: string };

const query = (params: Record<string, string | number | undefined>) => {
  const pairs = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  return pairs.length ? `?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : '';
};

/** One page of Invoices and the cards' counts (GET /invoices). */
export async function listInvoices(page: number, limit: number, f: InvoiceFilters) {
  const { data, meta } = await apiWithMessage<Invoice[]>(`/invoices${query({ page, limit, ...f })}`);
  return { rows: data, meta: meta as (Meta & { stats?: InvoiceStats }) | null };
}

/** One Invoice with its lines, payments, notes and history (GET /invoices/:id). */
export const getInvoice = (id: string) => api<Invoice>(`/invoices/${id}`);

/** What a save sends (server: CreateInvoiceSchema). Built in features/invoices/form.ts. */
export type InvoicePayload = Record<string, unknown>;

/** Saves a new Invoice: as a draft, for approval, or approved (the payload's status). */
export const createInvoice = (body: InvoicePayload) => apiWithMessage<Invoice>('/invoices', { method: 'POST', body });

/** Saves a Draft, a returned invoice or an approved one being edited (it goes for approval again). */
export const updateInvoice = (id: string, body: InvoicePayload) => apiWithMessage<Invoice>(`/invoices/${id}`, { method: 'PUT', body });

/** Voids an Invoice. The server refuses while payments or Credit Notes on it are live. */
export const cancelInvoice = (id: string, reason: string) => apiWithMessage<Invoice>(`/invoices/${id}/cancel`, { method: 'POST', body: { reason } });

/** A cancelled Invoice back as a Draft with the same number (only while the company's lock is off). */
export const restoreInvoice = (id: string, reason: string) => apiWithMessage<Invoice>(`/invoices/${id}/restore`, { method: 'POST', body: reason ? { reason } : {} });

/** What stops Edit on an approved Invoice (the lock, its own Credit Notes, an e-way bill), asked before its form opens. */
export const invoiceEditCheck = async (id: string) => (await api<{ block: EditBlock | null }>(`/invoices/${id}/edit-check`)).block;
