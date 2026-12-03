import { api, apiWithMessage, type Meta } from '@/api/client';
import type { EditBlock, HistoryEntry } from '@/features/quotations/api';

// The pieces every document form shares live in features/documents/api.ts; the Quotation's history entry is the same.
export type { EditBlock, HistoryEntry };

export type SalesOrderItem = {
  id: string;
  partId?: string | null;
  partName: string;
  partCode?: string | null;
  scopeOfWork?: string | null;
  qty: number | string;
  freeQty?: number | string;
  invoicedQty?: number | string;
  rejectedQty?: number | string;
  dispatchedQty?: number | string;
  receivedQty?: number | string;
  uom: string;
  unitPrice: number | string;
  discount?: number | string | null;
  discountType?: string | null;
  taxRate: number | string;
  totalAmount?: number | string | null;
  status?: string;
  approverRemarks?: string | null;
  quotationItemId?: string | null;
};

type PartyAddressText = { text?: string } | null;

/** A Sales Order as the list and its detail read it (server: SalesOrder). Money arrives as text or numbers. */
export type SalesOrder = {
  id: string;
  soNumber: string;
  status: string;
  customerPoNumber: string;
  poDate?: string | null;
  orderDate?: string;
  deliveryDueDate?: string | null;
  projectName?: string | null;
  projectCode?: string | null;
  clientName?: string | null;
  notes?: string | null;
  terms?: string | null;
  /** The taxable amount. */
  totalAmount: number | string;
  taxAmount: number | string;
  grandTotal: number | string;
  extraDiscount?: number | string | null;
  discountAmount?: number | string | null;
  tcsRate?: number | string | null;
  tcsAmount?: number | string | null;
  approvalRemarks?: string | null;
  approvedAt?: string | null;
  returnedAt?: string | null;
  cancellationReason?: string | null;
  cancelledAt?: string | null;
  editedAt?: string | null;
  editedBy?: { firstName?: string | null; lastName?: string | null } | null;
  approvedBy?: { id: string; firstName?: string | null; lastName?: string | null; email?: string | null } | null;
  createdAt: string;
  vendor?: { id: string; name: string; gstin?: string | null; city?: string | null; state?: string | null } & Record<string, unknown> | null;
  billTo?: PartyAddressText;
  shipTo?: PartyAddressText;
  customFields?: Record<string, unknown> | null;
  supplyType?: string | null;
  isRoundOff?: boolean | null;
  seriesId?: string | null;
  quotationId?: string | null;
  proformaInvoiceId?: string | null;
  billingAddressId?: string | null;
  billingLocationId?: string | null;
  shippingLocationId?: string | null;
  shippingAddressId?: string | null;
  quotation?: { id: string; quotationNumber: string; status: string } | null;
  items?: SalesOrderItem[];
  invoices?: { id: string; invoiceNumber: string; status: string; grandTotal: number | string; invoiceDate: string }[];
  deliveryChallans?: { id: string; dcNumber: string; status: string; dcDate?: string }[];
  proformaInvoices?: { id: string; proformaNumber: string; status: string; grandTotal?: number | string; proformaDate?: string }[];
  inwardDcs?: { id: string; idcNumber: string; idcDate: string; status: string }[];
  auditLogs?: HistoryEntry[];
};

/** The cards' counts and money on the web's Sales Orders screen (the list's meta.stats). */
export type SalesOrderStats = {
  total: number;
  draft: number;
  pendingApproval: number;
  approved: number;
  returned: number;
  partiallyInvoiced: number;
  fullyInvoiced: number;
  cancelled: number;
  totalValue: number;
};

export type SalesOrderFilters = { search?: string; status?: string; sort?: string; amount?: string; from?: string; to?: string; vendorId?: string };

const query = (params: Record<string, string | number | undefined>) => {
  const pairs = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  return pairs.length ? `?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : '';
};

/** One page of Sales Orders and the cards' counts (GET /sales-orders). */
export async function listSalesOrders(page: number, limit: number, f: SalesOrderFilters) {
  const { data, meta } = await apiWithMessage<SalesOrder[]>(`/sales-orders${query({ page, limit, ...f })}`);
  return { rows: data, meta: meta as (Meta & { stats?: SalesOrderStats }) | null };
}

/**
 * One Sales Order with its lines, linked documents and history (GET /sales-orders/:id). `excludeInvoice`: the invoice
 * being edited, so what is left to bill on each line does not count it.
 */
export const getSalesOrder = (id: string, excludeInvoice?: string, excludeDc?: string) => {
  const query = [excludeInvoice && `excludeInvoice=${excludeInvoice}`, excludeDc && `excludeDc=${excludeDc}`].filter(Boolean).join('&');
  return api<SalesOrder>(`/sales-orders/${id}${query ? `?${query}` : ''}`);
};

/** What a save sends (server: CreateSalesOrderSchema). Built in features/sales-orders/form.ts. */
export type SalesOrderPayload = Record<string, unknown>;

/** Saves a new Sales Order: as a draft, for approval, or approved (the payload's status). */
export const createSalesOrder = (body: SalesOrderPayload) => api<SalesOrder>('/sales-orders', { method: 'POST', body });

/** Saves a Draft, a returned order or an approved one being edited (it goes for approval again). */
export const updateSalesOrder = (id: string, body: SalesOrderPayload) => api<SalesOrder>(`/sales-orders/${id}`, { method: 'PUT', body });

/** Voids a Sales Order. The server refuses while an Invoice, Outward DC or Proforma made from it is live. */
export const cancelSalesOrder = (id: string, reason: string) => api<SalesOrder>(`/sales-orders/${id}/cancel`, { method: 'POST', body: { reason } });

/** A cancelled Sales Order back as a Draft with the same number (only while the company's lock is off). */
export const restoreSalesOrder = (id: string, reason: string) => apiWithMessage<SalesOrder>(`/sales-orders/${id}/restore`, { method: 'POST', body: reason ? { reason } : {} });

/** What stops Edit on an approved Sales Order (only the company's lock), asked before its form opens. */
export const salesOrderEditCheck = async (id: string) => (await api<{ block: EditBlock | null }>(`/sales-orders/${id}/edit-check`)).block;

/** The order that already has this customer's PO that financial year, as the server words it (null: none). */
export const checkCustomerPo = async (p: { vendorId: string; customerPoNumber: string; poDate: string; excludeId?: string }) =>
  (await api<{ message: string | null }>(`/sales-orders/customer-po${query(p)}`)).message;
