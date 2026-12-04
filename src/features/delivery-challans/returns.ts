import { DC_TYPE } from 'floman-shared/constants';
import { roundQty } from 'floman-shared/quantity';
import { DC_STATUS } from 'floman-shared/statuses';
import type { DcItem, DeliveryChallan } from './api';

// Returns of a Returnable DC, as the web's (DeliveryChallans.tsx and InwardReturnModal.tsx). The server checks again.

/** What went out of the line (a converted line: its total). */
export function sentQty(item: DcItem): number {
  if (Number(item.totalQty) > 0) return Number(item.totalQty);
  const qty = Number(item.qty) || 0;
  return item.isConverted && Number(item.convertedUnit) > 0 ? roundQty(qty * Number(item.convertedUnit)) : qty;
}

/** What should come back: the approver's expected return if set, else what went out. */
export const expectedBack = (item: DcItem) => (item.expectedReturnQty !== undefined && item.expectedReturnQty !== null ? Number(item.expectedReturnQty) : sentQty(item));

export const returnedQty = (item: DcItem) => Number(item.returnedQty) || 0;

export const stillOut = (item: DcItem) => Math.max(0, roundQty(expectedBack(item) - returnedQty(item)));

/** Returns are open on a sent Returnable DC until it is fully returned. */
export const returnsOpen = (dc: Pick<DeliveryChallan, 'type' | 'status'>) =>
  dc.type === DC_TYPE.RETURNABLE && (dc.status === DC_STATUS.PENDING_RETURN || dc.status === DC_STATUS.PARTIALLY_RETURNED);

export const hasPendingReturn = (dc: DeliveryChallan) => returnsOpen(dc) && (dc.items ?? []).some((item) => stillOut(item) > 0);

/**
 * The customer's material of the line still out, per Inward DC use. `own`: what the return being edited gave back,
 * which counts as out again.
 */
export const materialOut = (item: DcItem, own: Record<string, number> = {}) =>
  (item.inwardUses ?? [])
    .map((u) => ({ ...u, out: roundQty(Number(u.usedQty) - Number(u.returnedQty ?? 0) - Number(u.wasteQty ?? 0) + (own[u.id] ?? 0)) }))
    .filter((u) => u.out > 0 || (own[u.id] ?? 0) > 0);
