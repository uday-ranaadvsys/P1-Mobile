import { api, apiWithMessage, type Meta } from '@/api/client';
import type { Invoice, InvoiceItem } from '@/features/invoices/api';
import type { EditBlock, HistoryEntry } from '@/features/quotations/api';

export type ProformaItem = InvoiceItem & { quotationItemId?: string | null };

/** A Proforma Invoice as the list and its detail read it (server: ProformaInvoice). Money arrives as text or numbers. */
export type Proforma = Omit<Invoice, 'invoiceNumber' | 'invoiceDate' | 'dueDate' | 'items' | 'totalAmount' | 'paymentStatus' | 'paidAmount' | 'balanceAmount' | 'receivedPayments' | 'paymentLinks' | 'creditNotes' | 'proformaInvoice'> & {
  proformaNumber: string;
  proformaDate: string;
  validUntil?: string | null;
  /** The taxable amount. */
  subtotal: number | string;
  quotationId?: string | null;
  quotation?: { id: string; quotationNumber: string } | null;
  convertedAt?: string | null;
  convertedSalesOrders?: { id: string; soNumber: string; status: string }[];
  convertedInvoices?: { id: string; invoiceNumber: string; status: string }[];
  items?: ProformaItem[];
  auditLogs?: HistoryEntry[];
};

/** The cards' counts on the web's Proforma screen (the list's meta.stats): one count per status code, and how many are expired. */
export type ProformaStats = Record<string, number> & { total: number; expired?: number };

export type ProformaFilters = { search?: string; status?: string; sort?: string; amount?: string; from?: string; to?: string; vendorId?: string };

const query = (params: Record<string, string | number | undefined>) => {
  const pairs = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  return pairs.length ? `?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : '';
};

/** One page of Proforma Invoices and the cards' counts (GET /proforma-invoices). */
export async function listProformas(page: number, limit: number, f: ProformaFilters) {
  const { data, meta } = await apiWithMessage<Proforma[]>(`/proforma-invoices${query({ page, limit, ...f })}`);
  return { rows: data, meta: meta as (Meta & { stats?: ProformaStats }) | null };
}

/** One Proforma with its lines, source, what it became and history (GET /proforma-invoices/:id). */
export const getProforma = (id: string) => api<Proforma>(`/proforma-invoices/${id}`);

/** What a save sends (server: CreateProformaSchema). Built in features/proforma-invoices/form.ts. */
export type ProformaPayload = Record<string, unknown>;

export const createProforma = (body: ProformaPayload) => apiWithMessage<Proforma>('/proforma-invoices', { method: 'POST', body });
export const updateProforma = (id: string, body: ProformaPayload) => apiWithMessage<Proforma>(`/proforma-invoices/${id}`, { method: 'PUT', body });

/** Voids a Proforma. The server refuses while what it became (a Sales Order or an Invoice) is live. */
export const cancelProforma = (id: string, reason: string) => apiWithMessage<Proforma>(`/proforma-invoices/${id}/cancel`, { method: 'POST', body: { reason } });

/** A cancelled Proforma back as a Draft with the same number (only while the company's lock is off). */
export const restoreProforma = (id: string, reason: string) => apiWithMessage<Proforma>(`/proforma-invoices/${id}/restore`, { method: 'POST', body: reason ? { reason } : {} });

/** What stops Edit on an approved or converted Proforma (only the company's lock), asked before its form opens. */
export const proformaEditCheck = async (id: string) => (await api<{ block: EditBlock | null }>(`/proforma-invoices/${id}/edit-check`)).block;

/** A Proforma in the Invoice's shape, so the Invoice form's helpers can read it (its date, valid-until and number under the Invoice's names). */
export const asInvoice = (p: Proforma): Invoice => ({
  ...(p as unknown as Invoice),
  invoiceNumber: p.proformaNumber,
  invoiceDate: p.proformaDate,
  dueDate: p.validUntil ?? null,
  totalAmount: p.subtotal,
  reference: null,
  salesOrderId: p.salesOrderId ?? null,
});
