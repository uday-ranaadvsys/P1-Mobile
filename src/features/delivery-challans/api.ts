import { api, apiWithMessage, type Meta } from '@/api/client';
import type { EditBlock, HistoryEntry } from '@/features/quotations/api';

export type { EditBlock, HistoryEntry };

export type DcItem = {
  id: string;
  partId?: string | null;
  partName?: string | null;
  partDescription?: string | null;
  hsn?: string | null;
  qty: number | string;
  returnedQty?: number | string;
  /** A converted line's total (qty × conversion). */
  totalQty?: number | string | null;
  /** The approver's "should come back", when changed. */
  expectedReturnQty?: number | string | null;
  /** What live invoices billed of it, in its own unit. */
  invoicedQty?: number | string;
  uom: string;
  unitPrice?: number | string | null;
  totalAmount?: number | string | null;
  remarks?: string | null;
  soItemId?: string | null;
  soItem?: { uom?: string | null; salesOrder?: { id: string; soNumber: string; customerPoNumber?: string | null; poDate?: string | null } | null } | null;
  isConverted?: boolean;
  convertedUnit?: number | string | null;
  part?: { id: string; name: string; uom?: string | null; hsn?: string | null } | null;
  /** The customer's material the line carries (Inward DC lines and how much of each). */
  inwardUses?: { id: string; usedQty: number | string; returnedQty?: number | string; wasteQty?: number | string; inwardDcItem?: { uom?: string; customerDcNumber?: string | null; inwardDc?: { idcNumber: string } | null } | null }[];
};

type PartyAddressText = { text?: string } | null;

/** One return of a Returnable DC (what the customer sent back). */
export type DcReturn = {
  id: string;
  inwardNumber?: string;
  inwardDate: string;
  vendorDcNumber?: string | null;
  vendorDcDate?: string | null;
  vehicleNo?: string | null;
  remarks?: string | null;
  isCancelled?: boolean;
  cancellationReason?: string | null;
  receivedBy?: { firstName?: string | null; lastName?: string | null } | null;
  items?: {
    id: string;
    dcItemId?: string | null;
    receivedQty: number | string;
    notes?: string | null;
    part?: { name: string } | null;
    dcItem?: { partName?: string | null; uom?: string | null } | null;
    /** What it gave back to each Inward DC. */
    inwardShares?: { qty: number | string; useId?: string; use?: { inwardDcItem?: { uom?: string; inwardDc?: { idcNumber: string } | null } | null } | null }[];
  }[];
};

/** An Outward DC as the list and its detail read it (server: DeliveryChallan). Money arrives as text or numbers. */
export type DeliveryChallan = {
  id: string;
  dcNumber: string;
  status: string;
  type: string;
  dcDate: string;
  validityDate?: string | null;
  poNo?: string | null;
  poDate?: string | null;
  soId?: string | null;
  modeOfDispatch?: string | null;
  vehicleNo?: string | null;
  transporterName?: string | null;
  lrNo?: string | null;
  goodWeight?: string | null;
  eWayBillNo?: string | null;
  terms?: string | null;
  notes?: string | null;
  totalValue?: number | string | null;
  taxAmount?: number | string | null;
  approvalRemarks?: string | null;
  approvedAt?: string | null;
  returnedAt?: string | null;
  editedAt?: string | null;
  createdAt: string;
  approvedBy?: { id: string; firstName?: string | null; lastName?: string | null; email?: string | null } | null;
  vendor?: { id: string; name: string; gstin?: string | null; city?: string | null; state?: string | null } & Record<string, unknown> | null;
  billTo?: PartyAddressText;
  shipTo?: PartyAddressText;
  customFields?: Record<string, unknown> | null;
  seriesId?: string | null;
  billingAddressId?: string | null;
  billingLocationId?: string | null;
  shippingLocationId?: string | null;
  shippingAddressId?: string | null;
  salesOrder?: { id: string; soNumber: string; orderDate?: string; customerPoNumber?: string } | null;
  items?: DcItem[];
  /** Returns of a Returnable DC, newest first. */
  inwardLogs?: DcReturn[];
  /** Why the approver marked it fully returned. */
  returnClosureNote?: string | null;
  /** The live invoices using it (list only): its Cancel waits for them. */
  usedOnInvoices?: string[];
  /** Can be invoiced now (Non-returnable Created or Returnable sent, with something left). */
  canInvoice?: boolean;
  auditLogs?: HistoryEntry[];
};

/** The cards' counts and money on the web's Outward DC screen (the list's meta.stats). */
export type DcStats = {
  total: number;
  returnable: number;
  nonReturnable: number;
  pendingReturn: number;
  fullyReturned: number;
  cancelled: number;
  totalValue: number;
  outValue: number;
  overdueReturn: number;
};

export type DcFilters = { search?: string; status?: string; type?: string; sort?: string; amount?: string; from?: string; to?: string; vendorId?: string };

const query = (params: Record<string, string | number | undefined>) => {
  const pairs = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  return pairs.length ? `?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : '';
};

/** One page of Outward DCs and the cards' counts (GET /delivery-challans). */
export async function listDeliveryChallans(page: number, limit: number, f: DcFilters) {
  const { data, meta } = await apiWithMessage<DeliveryChallan[]>(`/delivery-challans${query({ page, limit, ...f })}`);
  return { rows: data, meta: meta as (Meta & { stats?: DcStats }) | null };
}

/** One Outward DC with its lines, returns and history (GET /delivery-challans/:id). */
export const getDeliveryChallan = (id: string) => api<DeliveryChallan>(`/delivery-challans/${id}`);

/** What a save sends (server: CreateDeliveryChallanSchema). Built in features/delivery-challans/form.ts. */
export type DcPayload = Record<string, unknown>;

/** Saves a new Outward DC: as a draft or issued (the payload's status). `data.message` is not used here. */
export const createDeliveryChallan = (body: DcPayload) => apiWithMessage<DeliveryChallan>('/delivery-challans', { method: 'POST', body });

/** Saves a Draft, or a sent DC being edited (it goes for approval again, or is saved approved). */
export const updateDeliveryChallan = (id: string, body: DcPayload) => apiWithMessage<DeliveryChallan>(`/delivery-challans/${id}`, { method: 'PUT', body });

/** Voids an Outward DC. The server refuses while returns or live invoices use it. */
export const cancelDeliveryChallan = (id: string, cancellationReason: string) =>
  apiWithMessage<DeliveryChallan>(`/delivery-challans/${id}/cancel`, { method: 'POST', body: { cancellationReason } });

/** A cancelled Outward DC back as a Draft with the same number (only while the company's lock is off). */
export const restoreDeliveryChallan = (id: string, reason: string) => apiWithMessage<DeliveryChallan>(`/delivery-challans/${id}/restore`, { method: 'POST', body: reason ? { reason } : {} });

/** What stops Edit on a sent Outward DC (only the company's lock), asked before its form opens. */
export const dcEditCheck = async (id: string) => (await api<{ block: EditBlock | null }>(`/delivery-challans/${id}/edit-check`)).block;

/** Records goods that came back on a Returnable DC (POST /delivery-challans/:id/inwards). */
export const recordDcReturn = (id: string, body: Record<string, unknown>) => apiWithMessage<{ inwardNumber: string }>(`/delivery-challans/${id}/inwards`, { method: 'POST', body });

/** Corrects a recorded return: its own lines and what each gave back (PUT; the DC's Update). */
export const editDcReturn = (id: string, inwardId: string, body: Record<string, unknown>) => apiWithMessage<unknown>(`/delivery-challans/${id}/inwards/${inwardId}`, { method: 'PUT', body });

/** Cancels a recorded return: its quantities come off the DC (the DC's Approve). */
export const cancelDcReturn = (id: string, inwardId: string, reason: string) => apiWithMessage<unknown>(`/delivery-challans/${id}/inwards/${inwardId}/cancel`, { method: 'POST', body: { reason } });

/** Closes the returns, with the customer material used up (the DC's Approve). */
export const markDcFullyReturned = (id: string, body: { reason: string; waste: { inwardUseId: string; qty: number }[] }) => apiWithMessage<unknown>(`/delivery-challans/${id}/mark-fully-returned`, { method: 'POST', body });

/** Changes how much should come back on a line (the DC's Approve). */
export const setDcExpectedReturn = (id: string, itemId: string, body: { expectedReturnQty: number; reason: string }) => apiWithMessage<unknown>(`/delivery-challans/${id}/items/${itemId}/expected-return`, { method: 'PATCH', body });
