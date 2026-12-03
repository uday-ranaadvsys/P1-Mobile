import { api, apiWithMessage, type Meta } from '@/api/client';
import type { EditBlock, HistoryEntry } from '@/features/quotations/api';

export type { EditBlock, HistoryEntry };

/** One file of the customer's challans kept on an Inward DC (uploaded through /uploads). */
export type IdcAttachment = { url: string; fileName: string; size?: number | null };

/** An Inward DC line: the part received, how much, and the customer's challan it came on. */
export type IdcLine = {
  id: string;
  soItemId?: string | null;
  partId: string;
  partName?: string | null;
  partDescription?: string | null;
  qty: number | string;
  uom?: string | null;
  unitPrice?: number | string | null;
  totalAmount?: number | string | null;
  customerDcNumber?: string | null;
  customerDcDate?: string | null;
  remarks?: string | null;
  hsn?: string | null;
  part?: { id: string; name: string; hsn?: string | null } | null;
  /** The Sales Order line it is on, with its price and order (detail only). */
  soItem?: {
    id: string; uom?: string | null; unitPrice: number | string; discount?: number | string | null; discountType?: string | null; taxRate?: number | string | null; scopeOfWork?: string | null;
    salesOrder?: { id: string; soNumber: string; customerPoNumber?: string | null; poDate?: string | null; supplyType?: string | null };
  } | null;
  /** A live Sales Order made from it (Convert to SO), draft or waiting too. */
  soLinesMade?: { salesOrder: { id: string; soNumber: string } }[];
  /** Received · Out (on Returnable DCs, pending) · Used · Left in the line's unit, from live DCs and invoices. */
  balance?: { received: number; out: number; used: number; left: number } | null;
  /** The Outward DCs that took this line's material (cancelled ones too, by status). */
  dcUses?: { usedQty: number; returnedQty: number; deliveryChallan: { id: string; dcNumber: string; dcDate?: string; type: string; status: string } }[];
  /** Invoices that used its material with no DC. */
  invoiceUses?: { usedQty: number; invoice: { id: string; invoiceNumber: string; status: string } }[];
};

/** An Inward DC as the list and its detail read it (server: InwardDc). */
export type InwardDc = {
  id: string;
  idcNumber: string;
  idcDate: string;
  status: string;
  seriesId?: string | null;
  vendorId: string;
  vendor?: { id: string; name: string; gstin?: string | null; city?: string | null } & Record<string, unknown> | null;
  soId?: string | null;
  salesOrder?: { id: string; soNumber: string; orderDate?: string; customerPoNumber?: string | null } | null;
  billingLocation?: { id: string; name: string } | null;
  notes?: string | null;
  projectName?: string | null;
  projectCode?: string | null;
  clientName?: string | null;
  customFields?: Record<string, unknown> | null;
  totalValue?: number | string | null;
  attachments?: IdcAttachment[] | null;
  approvalRemarks?: string | null;
  approvedAt?: string | null;
  returnedAt?: string | null;
  cancelledAt?: string | null;
  editedAt?: string | null;
  createdAt: string;
  createdBy?: { id: string; firstName?: string | null; lastName?: string | null } | null;
  approvedBy?: { id: string; firstName?: string | null; lastName?: string | null; email?: string | null } | null;
  items?: IdcLine[];
  /** Live Outward DCs holding its material: its Cancel waits for them. */
  usedOnDcs?: string[];
  auditLogs?: HistoryEntry[];
};

export type IdcStats = { total: number; created: number; pendingApproval: number; returned: number; draft: number; cancelled: number; totalValue: number };

export type IdcFilters = { search?: string; status?: string; sort?: string; amount?: string; from?: string; to?: string; vendorId?: string };

const query = (params: Record<string, string | number | undefined>) => {
  const pairs = Object.entries(params).filter(([, v]) => v !== undefined && v !== '');
  return pairs.length ? `?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : '';
};

/** One page of Inward DCs and the cards' counts (GET /inward-dcs). */
export async function listInwardDcs(page: number, limit: number, f: IdcFilters) {
  const { data, meta } = await apiWithMessage<InwardDc[]>(`/inward-dcs${query({ page, limit, ...f })}`);
  return { rows: data, meta: meta as (Meta & { stats?: IdcStats }) | null };
}

/** One Inward DC with each line's balance, the DCs using it and history (GET /inward-dcs/:id). */
export const getInwardDc = (id: string) => api<InwardDc>(`/inward-dcs/${id}`);

/** The customer's approved Sales Orders to receive against (no Sales Order rights needed). */
export type OpenSo = { id: string; soNumber: string; orderDate?: string | null; customerPoNumber?: string | null };
export const listOpenSalesOrders = (vendorId: string, search?: string) => api<OpenSo[]>(`/inward-dcs/sales-orders${query({ vendorId, search: search || undefined })}`);

/** A Sales Order line for the form: SO Qty, Received (made Inward DCs), held by drafts and Balance, in the line's unit. */
export type SoLine = {
  id: string;
  partId: string;
  partName: string;
  partDescription?: string | null;
  uom: string;
  soQty: number;
  receivedQty: number;
  /** What came in another unit than the line's (no balance for those). */
  receivedOtherUnits?: { uom: string; qty: number }[];
  heldQty: number;
  heldBy?: { qty: number; number: string }[];
  balanceQty: number;
};
export type SoLines = { id: string; soNumber: string; customerPoNumber?: string | null; vendorId: string; vendor?: { id: string; name: string } | null; projectName?: string | null; projectCode?: string | null; clientName?: string | null; open: boolean; items: SoLine[] };

/** The order's lines for the form (`exclude`: the Inward DC being edited). */
export const getSoLines = (soId: string, exclude?: string) => api<SoLines>(`/inward-dcs/sales-order/${soId}${query({ exclude })}`);

export type IdcPayload = Record<string, unknown>;

/** Saves a new Inward DC as a Draft or made (Created); `warnings`: the customer's challan already on another Inward DC. */
export const createInwardDc = (body: IdcPayload) => apiWithMessage<InwardDc>('/inward-dcs', { method: 'POST', body });

/** Saves a Draft, or a made one being edited (Pending Approval = send it; Created = save it approved). */
export const updateInwardDc = (id: string, body: IdcPayload) => apiWithMessage<InwardDc>(`/inward-dcs/${id}`, { method: 'PUT', body });

export const cancelInwardDc = (id: string, cancellationReason: string) => apiWithMessage<InwardDc>(`/inward-dcs/${id}/cancel`, { method: 'POST', body: { cancellationReason } });

export const restoreInwardDc = (id: string, reason: string) => apiWithMessage<InwardDc>(`/inward-dcs/${id}/restore`, { method: 'POST', body: reason ? { reason } : {} });

export const inwardDcEditCheck = async (id: string) => (await api<{ block: EditBlock | null }>(`/inward-dcs/${id}/edit-check`)).block;
