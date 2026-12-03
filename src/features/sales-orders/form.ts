import { SYSTEM_DEFAULTS } from 'floman-shared/constants';
import { isZeroRatedSupply, SUPPLY_TYPE } from 'floman-shared/gst';
import { QUOTATION_ITEM_STATUS } from 'floman-shared/statuses';
import { toISODate } from '@/components/DateField';
import type { Party } from '@/features/parties/api';
import { addDays, PRIMARY } from '@/features/parties/places';
import type { CustomFieldDefinition, Quotation } from '@/features/quotations/api';
import { customPayload, lineFromItem, linkKept, newLine, shipToIdOf, usedLines, type FormLine } from '@/features/quotations/form';
import type { Proforma } from '@/features/proforma-invoices/api';
import type { SalesOrder } from './api';

// The party's places, the lines and the money helpers are the Quotation form's (one set for every sales document).
export { billingAddresses, defaultShipToId, deliveryAddresses, newLine, placeChoice, PRIMARY, priced, type FormLine } from '@/features/quotations/form';

/**
 * What the Quotation's line decision says to the server (the web sends these words; they are not in shared/ yet).
 * A line taken in full is ACCEPT, taken for less than is left is PARTIAL.
 */
const LINE_DECISION = { ACCEPT: 'ACCEPT', PARTIAL: 'PARTIAL', REJECT: 'REJECT' } as const;

/** A new order is due this many days from today (the web's default). */
const DEFAULT_DUE_DAYS = 30;

/** What the header of the Sales Order form holds (the web form's Customer & dates, Project, Notes & terms). */
export type SalesOrderHeader = {
  party: Party | null;
  /** The customer's delivery address (an address id), or PRIMARY. */
  shipToId: string;
  /** The customer's billing address (an address id); empty = its registered address. */
  billingAddressId: string;
  /** Our places; empty = the registered address. Billing from picks the numbering series. */
  billingLocationId: string;
  shippingLocationId: string;
  seriesId: string | null;
  orderDate: string;
  deliveryDueDate: string;
  customerPoNumber: string;
  poDate: string;
  supplyType: string;
  projectName: string;
  projectCode: string;
  clientName: string;
  notes: string;
  terms: string;
  /** The company's own fields, by field key. */
  customFields: Record<string, unknown>;
};

export type HeaderErrors = Partial<Record<'party' | 'orderDate' | 'customerPoNumber' | 'poDate' | 'series', string>> & { custom?: Record<string, string> };

/** A new Sales Order: today, due in 30 days, the customer's PO date today, nothing chosen yet. */
export function newHeader(): SalesOrderHeader {
  const today = toISODate(new Date());
  return {
    party: null,
    shipToId: PRIMARY,
    billingAddressId: '',
    billingLocationId: '',
    shippingLocationId: '',
    seriesId: null,
    orderDate: today,
    deliveryDueDate: addDays(today, DEFAULT_DUE_DAYS),
    customerPoNumber: '',
    poDate: today,
    supplyType: SUPPLY_TYPE.B2B,
    projectName: '',
    projectCode: '',
    clientName: '',
    notes: '',
    terms: '',
    customFields: {},
  };
}

const filledIn = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * The web's checks on the header, in its words. A Draft needs the customer and the PO date; Submit / Approve also the
 * Customer PO number.
 */
export function headerErrors(h: SalesOrderHeader, fields: CustomFieldDefinition[] = [], forApproval = false): HeaderErrors {
  const errors: HeaderErrors = {};
  if (!h.party) errors.party = forApproval ? 'Please select a Customer for this Sales Order.' : 'Please select a Customer to save this Draft.';
  if (forApproval && !h.customerPoNumber.trim()) errors.customerPoNumber = 'Customer PO Number is mandatory for approved Sales Orders and approval requests.';
  if (!h.orderDate) errors.orderDate = 'Order Date is required';
  if (!h.poDate) errors.poDate = 'Customer PO Date is mandatory';
  const custom: Record<string, string> = {};
  for (const f of fields) if (f.isRequired && f.fieldType !== 'checkbox' && !filledIn(h.customFields[f.fieldKey])) custom[f.fieldKey] = `${f.displayLabel} is required`;
  if (Object.keys(custom).length) errors.custom = custom;
  return errors;
}

const n = (text: string) => {
  const v = parseFloat(text);
  return Number.isFinite(v) ? v : 0;
};

/** The web's checks on the lines, in its words: the first problem (a line key and the message), or none. */
export function lineProblem(lines: FormLine[], forApproval: boolean): { key: string; message: string } | null {
  // A line left out of the order (a Quotation line unticked) is not checked.
  const used = usedLines(lines).filter((l) => l.selected !== false);
  if (used.length === 0) return { key: lines[0]?.key ?? '', message: forApproval ? 'Please specify at least one valid line item for the order.' : 'Add at least one part from the Part Master.' };
  if (forApproval) {
    const noQty = used.find((l) => !(n(l.qty) > 0));
    if (noQty) return { key: noQty.key, message: `Quantity is mandatory. Please enter a valid quantity greater than 0 for "${noQty.partName}".` };
    const noUom = used.find((l) => !l.uom.trim());
    if (noUom) return { key: noUom.key, message: `UOM is mandatory. Please select a Unit of Measure for "${noUom.partName}".` };
  }
  const noPart = used.find((l) => !l.partId);
  if (noPart) return { key: noPart.key, message: `Pick "${noPart.partName}" from the Part Master list (or create it with "Edit part"), then save.` };
  // An order made from a Quotation can't take more of a line than is left on it.
  const over = used.find((l) => l.maxQty !== undefined && n(l.qty) > l.maxQty);
  if (over) return { key: over.key, message: `Only ${over.maxQty} of "${over.partName}" is left on the quotation.` };
  return null;
}

/** The line as the server takes it. */
const linePayload = (l: FormLine, exempt: boolean, fallbackUom: string) => ({
  ...(l.lineId && { lineId: l.lineId }),
  ...(l.quotationItemId && { quotationItemId: l.quotationItemId }),
  // Made from an Inward DC line (Convert to SO): the IDC links to the order once it is approved.
  ...(l.fromIdcItemId && linkKept(l) && { fromIdcItemId: l.fromIdcItemId }),
  approverRemarks: l.approverRemarks || undefined,
  partName: l.partName,
  partId: l.partId,
  scopeOfWork: l.scope.trim() || undefined,
  qty: n(l.qty) || 1,
  freeQty: n(l.freeQty),
  uom: l.uom || fallbackUom,
  unitPrice: n(l.rate),
  discount: n(l.discount),
  discountType: l.discountType,
  taxRate: exempt ? 0 : l.taxRate,
});

/** Everything a save sends (the web's payload), for the status chosen: Draft, Submit for approval or Approve. */
export function buildPayload(input: {
  header: SalesOrderHeader;
  status: string;
  number: string | undefined;
  /** New and draft-numbered orders send their series; a numbered one keeps its own. */
  sendSeries: boolean;
  lines: FormLine[];
  fields: CustomFieldDefinition[];
  extraDiscount: string;
  isRoundOff: boolean;
  deductions: Record<string, unknown>;
  fallbackUom: string;
  /** Made from this Quotation (new orders only): it takes the lines' quantities. */
  quotationId?: string;
  /** Converting this approved Proforma (new orders only): saving marks it Converted. */
  proformaInvoiceId?: string | null;
}) {
  const { header: h, fields } = input;
  const exempt = isZeroRatedSupply(h.supplyType);
  const text = (s: string) => s.trim() || undefined;
  const taken = usedLines(input.lines).filter((l) => l.selected !== false);
  // What each Quotation line gave: all of what was left (ACCEPT) or less (PARTIAL).
  // A line the customer declined: REJECT (qty 0), marked rejected on the Quotation.
  const decisions = input.quotationId
    ? Object.fromEntries([
        ...taken
          .filter((l) => l.quotationItemId)
          .map((l) => [l.quotationItemId as string, { action: l.maxQty !== undefined && n(l.qty) < l.maxQty ? LINE_DECISION.PARTIAL : LINE_DECISION.ACCEPT, qty: n(l.qty) }]),
        ...input.lines.filter((l) => l.rejected && l.quotationItemId).map((l) => [l.quotationItemId as string, { action: LINE_DECISION.REJECT, qty: 0 }]),
      ])
    : undefined;
  return {
    soNumber: input.number,
    seriesId: input.sendSeries ? h.seriesId : undefined,
    vendorId: h.party?.id,
    status: input.status,
    orderDate: h.orderDate,
    deliveryDueDate: h.deliveryDueDate || undefined,
    // A draft can be saved without the customer's PO: the server keeps a placeholder for it.
    customerPoNumber: text(h.customerPoNumber) ?? SYSTEM_DEFAULTS.DRAFT_CUSTOMER_PO,
    poDate: h.poDate,
    projectName: text(h.projectName),
    projectCode: text(h.projectCode),
    clientName: text(h.clientName),
    terms: text(h.terms),
    notes: text(h.notes),
    // The delivery address picked (none: the customer's own, Primary), in its own field.
    shippingAddressId: h.shipToId !== PRIMARY ? h.shipToId : null,
    billingAddressId: h.billingAddressId || null,
    billingLocationId: h.billingLocationId || null,
    shippingLocationId: h.shippingLocationId || null,
    customFields: customPayload(fields, h.customFields),
    extraDiscount: n(input.extraDiscount),
    isRoundOff: input.isRoundOff,
    ...input.deductions,
    supplyType: h.supplyType,
    ...(input.quotationId && { quotationId: input.quotationId, quotationLineDecisions: decisions }),
    ...(input.proformaInvoiceId && { proformaInvoiceId: input.proformaInvoiceId }),
    items: taken.map((l) => linePayload(l, exempt, input.fallbackUom)),
  };
}

// ── A saved order or a Quotation into the form ───────────────────────────────

/** Whole days from the order date to the delivery date; none when either is missing or the order is wrong. */
export function dueInDays(h: Pick<SalesOrderHeader, 'orderDate' | 'deliveryDueDate'>): number | null {
  if (!h.orderDate || !h.deliveryDueDate) return null;
  const days = Math.round((new Date(`${h.deliveryDueDate}T00:00:00`).getTime() - new Date(`${h.orderDate}T00:00:00`).getTime()) / 86_400_000);
  return days >= 0 ? days : null;
}

/** The address keys older forms put in customFields: not the company's own fields, so not shown or saved again. */
const OLD_ADDRESS_KEYS = ['billingAddressId', 'shippingAddressId', 'billToAddress', 'shipToAddress'];
const ownCustomFields = (fields: Record<string, unknown> | null | undefined) => Object.fromEntries(Object.entries(fields ?? {}).filter(([key]) => !OLD_ADDRESS_KEYS.includes(key)));

const day = (iso?: string | null) => (iso ? iso.slice(0, 10) : '');
const shown = (value: number) => (value === 0 ? '' : String(Number(value.toFixed(2))));

/**
 * What the form starts with from a saved order. An edit keeps everything (the PO placeholder of a draft shows as an
 * empty box). A copy (`duplicate`) keeps the customer, lines, places and terms; the dates, the Customer PO (the
 * customer's own for that one) and the number are new.
 */
export function formFromSalesOrder(so: SalesOrder, party: Party | null, duplicate: boolean) {
  const fresh = newHeader();
  const header: SalesOrderHeader = {
    party,
    shipToId: shipToIdOf({ shippingAddressId: so.shippingAddressId, customFields: so.customFields ?? null }) ?? PRIMARY,
    billingAddressId: so.billingAddressId ?? '',
    billingLocationId: so.billingLocationId ?? '',
    shippingLocationId: so.shippingLocationId ?? '',
    seriesId: duplicate ? null : so.seriesId ?? null,
    orderDate: duplicate ? fresh.orderDate : day(so.orderDate) || fresh.orderDate,
    deliveryDueDate: duplicate ? fresh.deliveryDueDate : day(so.deliveryDueDate),
    customerPoNumber: duplicate || so.customerPoNumber === SYSTEM_DEFAULTS.DRAFT_CUSTOMER_PO ? '' : so.customerPoNumber ?? '',
    poDate: duplicate ? fresh.poDate : day(so.poDate) || fresh.poDate,
    supplyType: so.supplyType || SUPPLY_TYPE.B2B,
    projectName: so.projectName ?? '',
    projectCode: so.projectCode ?? '',
    clientName: so.clientName ?? '',
    notes: so.notes ?? '',
    terms: so.terms ?? '',
    customFields: duplicate ? {} : ownCustomFields(so.customFields),
  };
  const lines = (so.items ?? []).map((it) => lineFromItem(it as never, !duplicate));
  return {
    header,
    lines: lines.length ? lines : [newLine()],
    extraDiscount: shown(Number(so.extraDiscount) || 0),
    isRoundOff: so.isRoundOff ?? true,
  };
}

/** What is left to order on a Quotation line: its quantity less what earlier orders took. */
export const leftOnQuotation = (it: { qty: number | string; convertedQty?: number | string }) => Math.max(0, (Number(it.qty) || 0) - (Number(it.convertedQty) || 0));

/**
 * A new order made from a Quotation (the web's Convert): its customer, places, project, notes, terms, round-off and TCS
 * come along, and every line with something left is ticked at what is left. Lines already ordered in full, or rejected,
 * are not offered (`skipped` counts them). The customer's PO number comes from the Quotation when it has one.
 */
export function formFromQuotation(q: Quotation, party: Party | null) {
  const fresh = newHeader();
  const header: SalesOrderHeader = {
    ...fresh,
    party,
    shipToId: shipToIdOf(q) ?? PRIMARY,
    billingAddressId: q.billingAddressId ?? '',
    billingLocationId: q.billingLocationId ?? '',
    shippingLocationId: q.shippingLocationId ?? '',
    customerPoNumber: q.poNumber ?? '',
    supplyType: q.supplyType || party?.supplyType || SUPPLY_TYPE.B2B,
    projectName: q.projectName ?? '',
    projectCode: q.projectCode ?? '',
    clientName: q.clientName ?? '',
    notes: q.notes ?? '',
    terms: q.terms ?? '',
  };
  const items = q.items ?? [];
  const open = items.filter((it) => leftOnQuotation(it) > 0 && it.status !== QUOTATION_ITEM_STATUS.REJECTED && it.status !== QUOTATION_ITEM_STATUS.CONVERTED);
  const lines = open.map((it): FormLine => {
    const left = leftOnQuotation(it);
    return { ...lineFromItem(it, false), qty: shown(left), selected: true, quotationItemId: it.id, maxQty: left };
  });
  return {
    header,
    lines,
    skipped: items.length - open.length,
    extraDiscount: shown(Number(q.extraDiscount) || 0),
    isRoundOff: q.isRoundOff ?? true,
  };
}

/**
 * A new order converting a Proforma made directly (the web's ?fromProforma=): its customer, places, Customer PO and
 * date, supply type, notes, terms, round-off and TCS come along, and its lines as they are. Saving marks it Converted.
 */
export function formFromProforma(p: Proforma, party: Party | null) {
  const fresh = newHeader();
  const header: SalesOrderHeader = {
    ...fresh,
    party,
    shipToId: shipToIdOf({ shippingAddressId: p.shippingAddressId, customFields: p.customFields ?? null }) ?? PRIMARY,
    billingAddressId: p.billingAddressId ?? '',
    billingLocationId: p.billingLocationId ?? '',
    shippingLocationId: p.shippingLocationId ?? '',
    customerPoNumber: p.customerPoNumber ?? '',
    poDate: day(p.poDate) || fresh.poDate,
    supplyType: p.supplyType || party?.supplyType || SUPPLY_TYPE.B2B,
    projectName: p.projectName ?? '',
    projectCode: p.projectCode ?? '',
    clientName: p.clientName ?? '',
    notes: p.notes ?? '',
    terms: p.terms ?? '',
  };
  const lines = (p.items ?? []).map((it) => lineFromItem(it as never, false));
  return { header, lines: lines.length ? lines : [newLine()], extraDiscount: shown(Number(p.extraDiscount) || 0), isRoundOff: p.isRoundOff ?? true };
}
