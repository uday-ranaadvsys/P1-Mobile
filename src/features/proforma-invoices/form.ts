import { SUPPLY_TYPE } from 'floman-shared/gst';
import type { Party } from '@/features/parties/api';
import { PRIMARY } from '@/features/parties/places';
import { billedLines, buildPayload as invoicePayload, formFromInvoice, newHeader, type InvoiceHeader } from '@/features/invoices/form';
import type { Quotation } from '@/features/quotations/api';
import { lineFromItem, shipToIdOf, type FormLine } from '@/features/quotations/form';
import { asInvoice, type Proforma } from './api';

// The header, lines, checks and the Sales Order helpers are the Invoice form's: a Proforma is the same form with
// Proforma date / Valid until, TCS only, no reference and no money received (the web's invoiceKinds.ts).
export { billedLines, formFromSalesOrder, headerErrors, newHeader, newLine, priced, type FormLine, type HeaderErrors, type InvoiceHeader as ProformaHeader } from '@/features/invoices/form';

/** The web's check on the lines, with the Proforma's words; the rest is the Invoice's. */
export { lineProblem } from '@/features/invoices/form';

/** Everything a save sends (the web's payload, under the Proforma's names), for the status chosen. */
export function buildPayload(input: Omit<Parameters<typeof invoicePayload>[0], 'extraChoice'> & { quotationId?: string | null; creating: boolean }) {
  const { reference: _reference, settleOrderAdvance: _s, settleOrderAdvanceAmount: _a, invoiceDate, dueDate, salesOrderId, items, ...rest } = invoicePayload(input);
  const lines = billedLines(input.lines);
  return {
    ...rest,
    proformaDate: invoiceDate,
    validUntil: dueDate,
    // What it is made from is fixed once it is made: sent only on a new one.
    ...(input.creating && { salesOrderId, quotationId: input.quotationId ?? null }),
    // A line made from a Quotation keeps its Quotation line.
    items: items.map((it, i) => ({ ...it, quotationItemId: lines[i]?.quotationItemId ?? null })),
  };
}

/** What the form starts with from a saved Proforma (an edit keeps everything; a copy is new and tied to nothing). */
export function formFromProforma(p: Proforma, party: Party | null, duplicate: boolean) {
  const f = formFromInvoice(asInvoice(p), party, duplicate, null);
  // An edit keeps each line's Quotation line (the server keeps it in place by its line id anyway).
  const lines = duplicate ? f.lines : f.lines.map((l, i) => ({ ...l, quotationItemId: p.items?.[i]?.quotationItemId ?? null }));
  return { ...f, lines };
}

/**
 * A new Proforma made from a Quotation (the web's ?fromQuotation=): its customer, places, project, terms, round-off and
 * TCS come along, and every line at its quoted quantity.
 */
export function formFromQuotation(q: Quotation, party: Party | null) {
  const shown = (value: number) => (value === 0 ? '' : String(Number(value.toFixed(2))));
  const header: InvoiceHeader = {
    ...newHeader(),
    party,
    shipToId: shipToIdOf(q) ?? PRIMARY,
    billingAddressId: q.billingAddressId ?? '',
    billingLocationId: q.billingLocationId ?? '',
    shippingLocationId: q.shippingLocationId ?? '',
    supplyType: q.supplyType || party?.supplyType || SUPPLY_TYPE.B2B,
    projectName: q.projectName ?? '',
    projectCode: q.projectCode ?? '',
    clientName: q.clientName ?? '',
    terms: q.terms ?? '',
  };
  const lines: FormLine[] = (q.items ?? []).map((it) => ({ ...lineFromItem(it, false), hsn: it.hsn ?? '', quotationItemId: it.id }));
  return { header, lines, extraDiscount: shown(Number(q.extraDiscount) || 0), isRoundOff: q.isRoundOff ?? true };
}
