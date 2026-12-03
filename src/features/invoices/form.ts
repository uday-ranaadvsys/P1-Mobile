import { SYSTEM_DEFAULTS } from 'floman-shared/constants';
import { isZeroRatedSupply, SUPPLY_TYPE } from 'floman-shared/gst';
import { toISODate } from '@/components/DateField';
import type { Party } from '@/features/parties/api';
import { addDays, PRIMARY } from '@/features/parties/places';
import type { CustomFieldDefinition, QuotationItem } from '@/features/quotations/api';
import { customPayload, lineFromItem, linkKept, newLine, shipToIdOf, usedLines, type FormLine } from '@/features/quotations/form';
import type { SalesOrder, SalesOrderItem } from '@/features/sales-orders/api';
import type { Invoice } from './api';

// The party's places, the lines and the money helpers are the Quotation form's (one set for every sales document).
export { billingAddresses, defaultShipToId, deliveryAddresses, newLine, placeChoice, PRIMARY, priced, type FormLine } from '@/features/quotations/form';

/** A new invoice is due this many days from today, on these terms (the web's defaults). */
const DEFAULT_DUE_DAYS = 30;
const DEFAULT_PAYMENT_TERMS = 'NET 30';

/** What the header of the Invoice form holds (the web form's Customer & dates, Project, Notes & terms). */
export type InvoiceHeader = {
  party: Party | null;
  /** The customer's delivery address (an address id), or PRIMARY. */
  shipToId: string;
  /** The customer's billing address (an address id); empty = its registered address. */
  billingAddressId: string;
  /** Our places; empty = the registered address. Billing from picks the numbering series. */
  billingLocationId: string;
  shippingLocationId: string;
  seriesId: string | null;
  invoiceDate: string;
  dueDate: string;
  paymentTerms: string;
  customerPoNumber: string;
  poDate: string;
  /** Free text (e.g. the customer's DC numbers). */
  reference: string;
  supplyType: string;
  /** The Sales Order it bills (none = a blank invoice). */
  so: { id: string; number: string } | null;
  /** The bank account printed on the PDF (an active account of the company); none = no bank details. */
  bankAccountId: string | null;
  projectName: string;
  projectCode: string;
  clientName: string;
  notes: string;
  terms: string;
  /** The company's own fields, by field key. */
  customFields: Record<string, unknown>;
};

export type HeaderErrors = Partial<Record<'party' | 'invoiceDate' | 'series', string>> & { custom?: Record<string, string> };

/** A new Invoice: today, due in 30 days on NET 30, nothing chosen yet. */
export function newHeader(): InvoiceHeader {
  const today = toISODate(new Date());
  return {
    party: null,
    shipToId: PRIMARY,
    billingAddressId: '',
    billingLocationId: '',
    shippingLocationId: '',
    seriesId: null,
    invoiceDate: today,
    dueDate: addDays(today, DEFAULT_DUE_DAYS),
    paymentTerms: DEFAULT_PAYMENT_TERMS,
    customerPoNumber: '',
    poDate: '',
    reference: '',
    supplyType: SUPPLY_TYPE.B2B,
    so: null,
    bankAccountId: null,
    projectName: '',
    projectCode: '',
    clientName: '',
    notes: '',
    terms: '',
    customFields: {},
  };
}

const filledIn = (v: unknown) => v !== undefined && v !== null && v !== '';

/** The web's checks on the header, in its words. `forApproval`: Submit / Approve asks for a different customer message. */
export function headerErrors(h: InvoiceHeader, fields: CustomFieldDefinition[] = [], forApproval = false, doc = 'Invoice'): HeaderErrors {
  const errors: HeaderErrors = {};
  if (!h.party) errors.party = forApproval ? `Please select a Customer / Buyer before finalizing the ${doc}.` : `Please select a Customer to save this ${doc}.`;
  if (!h.invoiceDate) errors.invoiceDate = `${doc === 'Invoice' ? 'Invoice' : 'Proforma'} Date is required`;
  const custom: Record<string, string> = {};
  for (const f of fields) if (f.isRequired && f.fieldType !== 'checkbox' && !filledIn(h.customFields[f.fieldKey])) custom[f.fieldKey] = `${f.displayLabel} is required`;
  if (Object.keys(custom).length) errors.custom = custom;
  return errors;
}

const n = (text: string) => {
  const v = parseFloat(text);
  return Number.isFinite(v) ? v : 0;
};

/** The lines that go on the invoice: filled in, and not an order line left unticked. */
export const billedLines = (lines: FormLine[]) => usedLines(lines).filter((l) => l.selected !== false);

/** The web's checks on the lines, in its words: the first problem (a line key and the message), or none. */
export function lineProblem(lines: FormLine[], forApproval: boolean, doc = 'Invoice'): { key: string; message: string } | null {
  const used = billedLines(lines);
  if (used.length === 0) return { key: lines[0]?.key ?? '', message: forApproval ? `Please specify at least one valid line item to issue this ${doc}.` : 'Add at least one part from the Part Master.' };
  if (forApproval) {
    const noQty = used.find((l) => !(n(l.qty) > 0));
    if (noQty) return { key: noQty.key, message: `Quantity is mandatory. Please enter a valid quantity greater than 0 for "${noQty.partName}".` };
    const noUom = used.find((l) => !l.uom.trim());
    if (noUom) return { key: noUom.key, message: `UOM is mandatory. Please select a Unit of Measure for "${noUom.partName}".` };
  }
  const noPart = used.find((l) => !l.partId);
  if (noPart) return { key: noPart.key, message: `Pick "${noPart.partName}" from the Part Master list (or create it with "Edit part"), then save.` };
  return null;
}

/** The line as the server takes it (its Outward DCs and customer material, not sent, stay as they are). */
const linePayload = (l: FormLine, exempt: boolean, fallbackUom: string) => ({
  ...(l.lineId && { lineId: l.lineId }),
  soItemId: linkKept(l) ? l.soItemId || null : null,
  // Made from a DC / Inward DC line: sent back, or the server would drop the link.
  ...(linkKept(l) && l.dcItemId && { dcItemId: l.dcItemId }),
  ...(linkKept(l) && l.idcItemId && { idcItemId: l.idcItemId }),
  partName: l.partName.trim(),
  partCode: l.partCode || null,
  partId: l.partId,
  hsn: l.hsn || null,
  scopeOfWork: l.scope.trim() || null,
  qty: n(l.qty),
  freeQty: n(l.freeQty),
  uom: l.uom || fallbackUom,
  unitPrice: n(l.rate),
  discount: n(l.discount),
  discountType: l.discountType,
  taxRate: exempt ? 0 : l.taxRate,
});

/** Everything a save sends (the web's payload), for the status chosen: Draft, Submit for approval or Approve. */
export function buildPayload(input: {
  header: InvoiceHeader;
  status: string;
  /** New and draft-numbered invoices send their series; a numbered one keeps its own. */
  sendSeries: boolean;
  lines: FormLine[];
  fields: CustomFieldDefinition[];
  extraDiscount: string;
  isRoundOff: boolean;
  deductions: Record<string, unknown>;
  /** An approved invoice edited to less than was received: what happens to the extra. */
  extraChoice?: string | null;
  /** Converting this approved Proforma (new invoices only): saving marks it Converted. */
  proformaInvoiceId?: string | null;
}) {
  const { header: h } = input;
  const exempt = isZeroRatedSupply(h.supplyType);
  const text = (s: string) => s.trim() || null;
  return {
    seriesId: input.sendSeries ? h.seriesId : undefined,
    vendorId: h.party?.id,
    bankAccountId: h.bankAccountId,
    // The delivery address picked (none: the customer's own, Primary), in its own field.
    shippingAddressId: h.shipToId !== PRIMARY ? h.shipToId : null,
    billingAddressId: h.billingAddressId || null,
    billingLocationId: h.billingLocationId || null,
    shippingLocationId: h.shippingLocationId || null,
    salesOrderId: h.so?.id ?? null,
    // Advances are used with Receive now (decided 2026-11-07): never from the order on approval.
    settleOrderAdvance: false,
    settleOrderAdvanceAmount: null,
    customerPoNumber: text(h.customerPoNumber),
    poDate: h.poDate || null,
    reference: text(h.reference),
    invoiceDate: h.invoiceDate,
    dueDate: h.dueDate || null,
    paymentTerms: text(h.paymentTerms),
    supplyType: h.supplyType,
    projectName: text(h.projectName),
    projectCode: text(h.projectCode),
    clientName: text(h.clientName),
    notes: h.notes,
    terms: h.terms,
    extraDiscount: n(input.extraDiscount),
    isRoundOff: input.isRoundOff,
    ...input.deductions,
    status: input.status,
    ...(input.extraChoice && { extraChoice: input.extraChoice }),
    ...(input.proformaInvoiceId && { proformaInvoiceId: input.proformaInvoiceId }),
    customFields: customPayload(input.fields, h.customFields),
    items: billedLines(input.lines).map((l) => linePayload(l, exempt, SYSTEM_DEFAULTS.DEFAULT_UOM)),
  };
}

// ── A saved invoice or a Sales Order into the form ───────────────────────────

/** Whole days from the invoice date to the due date; none when either is missing or the order is wrong. */
export function dueInDays(h: Pick<InvoiceHeader, 'invoiceDate' | 'dueDate'>): number | null {
  if (!h.invoiceDate || !h.dueDate) return null;
  const days = Math.round((new Date(`${h.dueDate}T00:00:00`).getTime() - new Date(`${h.invoiceDate}T00:00:00`).getTime()) / 86_400_000);
  return days >= 0 ? days : null;
}

/** The address keys older forms put in customFields: not the company's own fields, so not shown or saved again. */
const OLD_ADDRESS_KEYS = ['billingAddressId', 'shippingAddressId', 'billToAddress', 'shipToAddress'];
const ownCustomFields = (fields: Record<string, unknown> | null | undefined) => Object.fromEntries(Object.entries(fields ?? {}).filter(([key]) => !OLD_ADDRESS_KEYS.includes(key)));

const day = (iso?: string | null) => (iso ? iso.slice(0, 10) : '');
const shown = (value: number) => (value === 0 ? '' : String(Number(value.toFixed(2))));

/** A saved invoice line as a form line (an edit keeps it in place and keeps its order line). */
const invoiceLine = (it: Invoice['items'] extends (infer T)[] | undefined ? T : never, keep: boolean): FormLine => ({
  ...lineFromItem(it as unknown as QuotationItem, keep),
  hsn: it.hsn ?? '',
  partCode: it.partCode ?? null,
  soItemId: keep ? it.soItemId ?? null : null,
  dcItemId: keep ? it.dcItemId ?? null : null,
  idcItemId: keep ? it.idcItemId ?? null : null,
  linkPartId: keep && (it.soItemId || it.dcItemId || it.idcItemId) ? it.partId ?? null : null,
  // A line of its order: ticked (on this invoice).
  ...(keep && it.soItemId ? { selected: true } : {}),
});

/** What is left to bill on a Sales Order line: ordered less the larger of invoiced and held by invoices (drafts too), less rejected. */
export const leftToBill = (it: SalesOrderItem & { heldQty?: number | string }) =>
  Math.max(0, (Number(it.qty) || 0) - Math.max(Number(it.invoicedQty) || 0, Number(it.heldQty) || 0) - (Number(it.rejectedQty) || 0));

/** An order line as an invoice line: ticked at what is left (unticked when nothing is). */
function orderLine(it: SalesOrderItem & { heldQty?: number | string; heldBy?: { qty: number; number: string }[]; hsn?: string | null }, tick: boolean): FormLine {
  const left = leftToBill(it);
  return {
    ...lineFromItem(it as unknown as QuotationItem, false),
    qty: shown(left),
    hsn: it.hsn ?? '',
    soItemId: it.id,
    linkPartId: it.partId ?? null,
    selected: tick && left > 0,
    heldBy: it.heldBy ?? [],
  };
}

/**
 * What the form starts with from a saved invoice. An edit keeps everything; one made from an order also offers the
 * order's other lines with quantity left, unticked (`order`: that order read without this invoice). A copy
 * (`duplicate`) keeps the customer, lines, places and terms; the dates and the number are new, and it is not tied to
 * an order.
 */
export function formFromInvoice(inv: Invoice, party: Party | null, duplicate: boolean, order?: SalesOrder | null) {
  const fresh = newHeader();
  const header: InvoiceHeader = {
    party,
    shipToId: shipToIdOf({ shippingAddressId: inv.shippingAddressId, customFields: inv.customFields ?? null }) ?? PRIMARY,
    billingAddressId: inv.billingAddressId ?? '',
    billingLocationId: inv.billingLocationId ?? '',
    shippingLocationId: inv.shippingLocationId ?? '',
    seriesId: duplicate ? null : inv.seriesId ?? null,
    invoiceDate: duplicate ? fresh.invoiceDate : day(inv.invoiceDate) || fresh.invoiceDate,
    dueDate: duplicate ? fresh.dueDate : day(inv.dueDate),
    paymentTerms: inv.paymentTerms ?? '',
    customerPoNumber: inv.customerPoNumber ?? '',
    poDate: day(inv.poDate),
    reference: duplicate ? '' : inv.reference ?? '',
    supplyType: inv.supplyType || SUPPLY_TYPE.B2B,
    so: !duplicate && inv.salesOrder ? { id: inv.salesOrder.id, number: inv.salesOrder.soNumber } : null,
    bankAccountId: inv.bankAccountId ?? null,
    projectName: inv.projectName ?? '',
    projectCode: inv.projectCode ?? '',
    clientName: inv.clientName ?? '',
    notes: inv.notes ?? '',
    terms: inv.terms ?? '',
    customFields: duplicate ? {} : ownCustomFields(inv.customFields),
  };
  const lines = (inv.items ?? []).map((it) => invoiceLine(it, !duplicate));
  // The order's other lines with something left, unticked: ticking one bills it on this invoice too.
  if (!duplicate && order) {
    const onIt = new Set(lines.map((l) => l.soItemId).filter(Boolean));
    for (const it of order.items ?? []) if (!onIt.has(it.id) && leftToBill(it) > 0) lines.push(orderLine(it, false));
  }
  return {
    header,
    lines: lines.length ? lines : [newLine()],
    extraDiscount: shown(Number(inv.extraDiscount) || 0),
    isRoundOff: inv.isRoundOff ?? true,
  };
}

/**
 * A new invoice made from a Sales Order (the web's ?fromSo=): its customer, places, PO, terms, round-off and TCS come
 * along, and every line is offered at what is left to bill (ticked when something is). The supply type is the
 * order's (else the customer's).
 */
export function formFromSalesOrder(so: SalesOrder, party: Party | null) {
  const fresh = newHeader();
  const header: InvoiceHeader = {
    ...fresh,
    party,
    so: { id: so.id, number: so.soNumber },
    shipToId: shipToIdOf({ shippingAddressId: so.shippingAddressId, customFields: so.customFields ?? null }) ?? PRIMARY,
    billingAddressId: so.billingAddressId ?? '',
    billingLocationId: so.billingLocationId ?? '',
    shippingLocationId: so.shippingLocationId ?? '',
    customerPoNumber: so.customerPoNumber && so.customerPoNumber !== SYSTEM_DEFAULTS.DRAFT_CUSTOMER_PO ? so.customerPoNumber : '',
    poDate: day(so.poDate),
    supplyType: so.supplyType || party?.supplyType || SUPPLY_TYPE.B2B,
    projectName: so.projectName ?? '',
    projectCode: so.projectCode ?? '',
    clientName: so.clientName ?? '',
    notes: so.notes ?? '',
    terms: so.terms ?? '',
  };
  const lines = (so.items ?? []).map((it) => orderLine(it, true));
  return {
    header,
    lines,
    extraDiscount: shown(Number(so.extraDiscount) || 0),
    isRoundOff: so.isRoundOff ?? true,
  };
}
