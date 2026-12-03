import { DC_TYPE, SYSTEM_DEFAULTS } from 'floman-shared/constants';
import { roundQty } from 'floman-shared/quantity';
import { toISODate } from '@/components/DateField';
import type { Part } from '@/features/parts/api';
import type { Party } from '@/features/parties/api';
import { PRIMARY } from '@/features/parties/places';
import type { CustomFieldDefinition } from '@/features/quotations/api';
import { customPayload, shipToIdOf } from '@/features/quotations/form';
import type { SalesOrder } from '@/features/sales-orders/api';
import type { DcItem, DeliveryChallan } from './api';

// The party's places are the Quotation form's (one set for every sales document).
export { billingAddresses, defaultShipToId, deliveryAddresses, placeChoice, PRIMARY } from '@/features/quotations/form';

/** How the goods go, in the order the form offers them (the web's MODE_OF_DISPATCH is in shared/constants.ts). */
export { MODE_OF_DISPATCH } from 'floman-shared/constants';

/** What the header of the Outward DC form holds (the web form's Customer, Challan type, transport and Sales Order). */
export type DcHeader = {
  party: Party | null;
  /** The customer's delivery address (an address id), or PRIMARY. */
  shipToId: string;
  /** The customer's billing address (an address id); empty = its registered address. */
  billingAddressId: string;
  /** Our places; empty = the registered address. Billing from picks the numbering series. */
  billingLocationId: string;
  shippingLocationId: string;
  seriesId: string | null;
  dcDate: string;
  type: string;
  /** Expected return date (a Returnable DC only). */
  validityDate: string;
  /** The Sales Order it is made from (none = a blank DC). */
  so: { id: string; number: string } | null;
  poNo: string;
  poDate: string;
  modeOfDispatch: string;
  vehicleNo: string;
  transporterName: string;
  lrNo: string;
  goodWeight: string;
  eWayBillNo: string;
  notes: string;
  terms: string;
  /** The company's own fields, by field key. */
  customFields: Record<string, unknown>;
};

export type HeaderErrors = Partial<Record<'party' | 'dcDate' | 'validityDate' | 'vehicleNo' | 'series', string>> & { custom?: Record<string, string> };

/** A new Outward DC: today, Non-returnable, by road, nothing chosen yet. */
export function newHeader(): DcHeader {
  return {
    party: null,
    shipToId: PRIMARY,
    billingAddressId: '',
    billingLocationId: '',
    shippingLocationId: '',
    seriesId: null,
    dcDate: toISODate(new Date()),
    type: DC_TYPE.NON_RETURNABLE,
    validityDate: '',
    so: null,
    poNo: '',
    poDate: '',
    modeOfDispatch: 'Road',
    vehicleNo: '',
    transporterName: '',
    lrNo: '',
    goodWeight: '',
    eWayBillNo: '',
    notes: '',
    terms: '',
    customFields: {},
  };
}

const filledIn = (v: unknown) => v !== undefined && v !== null && v !== '';

/**
 * The web's checks on the header, in its words. A Draft needs only the customer; issuing it also needs the vehicle
 * number and, on a Returnable DC, the expected return date.
 */
export function headerErrors(h: DcHeader, fields: CustomFieldDefinition[] = [], issuing = false): HeaderErrors {
  const errors: HeaderErrors = {};
  if (!h.party) errors.party = 'Please select a consignee / customer party';
  if (!h.dcDate) errors.dcDate = 'Challan date is required';
  if (h.type === DC_TYPE.RETURNABLE && !h.validityDate) errors.validityDate = 'Expected Return Date is mandatory for Returnable Outward DCs.';
  if (issuing && !h.vehicleNo.trim()) errors.vehicleNo = 'Vehicle Number is required to issue the Outward DC';
  const custom: Record<string, string> = {};
  for (const f of fields) if (f.isRequired && f.fieldType !== 'checkbox' && !filledIn(h.customFields[f.fieldKey])) custom[f.fieldKey] = `${f.displayLabel} is required`;
  if (Object.keys(custom).length) errors.custom = custom;
  return errors;
}

// ── The lines ────────────────────────────────────────────────────────────────

/** One line of the form. Numbers are kept as typed (text), so "12." can be typed. */
export type DcLine = {
  key: string;
  /** The saved line this is (an edit keeps lines in place); none for a new line. */
  lineId: string | null;
  /** The Sales Order line it dispatches. */
  soItemId: string | null;
  /** The Sales Order line's part: another part drops the link. */
  linkPartId?: string | null;
  partId: string | null;
  partName: string;
  partDescription: string;
  hsn: string;
  qty: string;
  uom: string;
  /** Before GST (a DC shows its value only). */
  rate: string;
  remarks: string;
  /** Packs to pieces (e.g. 1 box = 10 pcs): kept as the line has them. */
  isConverted: boolean;
  convertedUnit: string;
  /** The Sales Order of the line (a DC can carry lines of several), its PO and the order line's unit. */
  soRef?: { soId: string; soNumber: string; po: string; poDate: string; uom: string | null } | null;
  /** Made from an Inward DC line (Convert): the customer's material it sends; `using` is typed by the user. */
  idcUse?: { inwardDcItemId: string; idcNumber: string; uom: string; left: number; using: string } | null;
  /** From a Sales Order line: what was ordered, and the drafts holding quantity of it. */
  ordered?: number;
  heldBy?: { qty: number; number: string }[];
};

let lineCounter = 0;
export const newLine = (): DcLine => ({
  key: `dc-line-${Date.now()}-${lineCounter++}`,
  lineId: null,
  soItemId: null,
  partId: null,
  partName: '',
  partDescription: '',
  hsn: '',
  qty: '',
  uom: '',
  rate: '',
  remarks: '',
  isConverted: false,
  convertedUnit: '',
});

const n = (text: string) => {
  const v = parseFloat(text);
  return Number.isFinite(v) ? v : 0;
};

/** Two decimals, no trailing zeros ("1180", "1180.5"): what a worked-out figure shows. */
const shown = (value: number) => (value === 0 ? '' : String(Number(value.toFixed(2))));

/** A part picked for a line: its name, unit, HSN and selling price. */
export const withPart = (line: DcLine, part: Part): DcLine => ({
  ...line,
  partId: part.id,
  partName: part.name,
  uom: part.uom || line.uom,
  hsn: (part as { hsn?: string | null }).hsn ?? line.hsn,
  rate: shown(Number(part.sellingPriceWithoutTax) || 0),
});

/** Packs to pieces (e.g. 1 box = 10 pcs): how many in one, or 1 when none is typed. */
const factorOf = (convertedUnit: string) => (Number(convertedUnit) > 0 ? Number(convertedUnit) : 1);

/** The line's total quantity: its quantity, times how many in one when it is converted (2 decimals, as the server). */
export const totalQty = (l: Pick<DcLine, 'qty' | 'isConverted' | 'convertedUnit'>) => (l.isConverted ? roundQty(n(l.qty) * factorOf(l.convertedUnit)) : n(l.qty));

/** The web's remark for a converted line: "10 BOX X 12 = 120". */
export const conversionRemark = (l: Pick<DcLine, 'qty' | 'uom' | 'convertedUnit'>) => {
  const f = factorOf(l.convertedUnit);
  const q = n(l.qty);
  return `${q}${l.uom.trim() ? ` ${l.uom.trim()}` : ''} X ${f} = ${roundQty(q * f)}`;
};

/** A remark the conversion wrote (the web clears it when the conversion is taken off). */
export const isConversionRemark = (remark: string) => remark.includes('X') && remark.includes('=');

/** What a line comes to before GST: quantity times rate. */
export const lineAmount = (l: Pick<DcLine, 'qty' | 'rate'>) => Math.round(n(l.qty) * n(l.rate) * 100) / 100;

/** A line with a part typed or picked (the web ignores lines with no name). */
export const usedLines = (lines: DcLine[]) => lines.filter((l) => l.partName.trim());

/** The web's checks on the lines, in its words: the first problem (a line key and the message), or none. */
export function lineProblem(lines: DcLine[]): { key: string; message: string } | null {
  const used = usedLines(lines);
  if (used.length === 0) return { key: lines[0]?.key ?? '', message: 'Outward DC must contain at least one line item' };
  const noPart = used.find((l) => !l.partId);
  if (noPart) return { key: noPart.key, message: 'All line items must be selected from Part Master catalog with valid partId.' };
  const noQty = used.find((l) => !(n(l.qty) > 0));
  if (noQty) return { key: noQty.key, message: `Quantity is mandatory. Please enter a valid quantity greater than 0 for "${noQty.partName}".` };
  const noUom = used.find((l) => !l.uom.trim());
  if (noUom) return { key: noUom.key, message: `UOM is mandatory. Please select a Unit of Measure for "${noUom.partName}".` };
  return null;
}

/** The line as the server takes it (its customer material, not sent, stays as it is). */
const linePayload = (l: DcLine) => ({
  ...(l.lineId && { lineId: l.lineId }),
  // Another part than the Sales Order line's: the link goes (the server refuses the mix).
  soItemId: !l.linkPartId || l.partId === l.linkPartId ? l.soItemId || null : null,
  partId: l.partId,
  partName: l.partName,
  partDescription: l.partDescription.trim() || undefined,
  hsn: l.hsn.trim() || undefined,
  qty: n(l.qty),
  uom: l.uom || SYSTEM_DEFAULTS.DEFAULT_UOM,
  unitPrice: n(l.rate),
  remarks: l.remarks.trim() || undefined,
  isConverted: l.isConverted,
  convertedUnit: l.isConverted && n(l.convertedUnit) > 0 ? n(l.convertedUnit) : undefined,
  // The customer's material, only on a line made from an Inward DC here (others keep what they have).
  ...(l.idcUse && l.partId === l.linkPartId && { inwardUses: n(l.idcUse.using) > 0 ? [{ inwardDcItemId: l.idcUse.inwardDcItemId, usedQty: n(l.idcUse.using) }] : [] }),
});

/** Everything a save sends (the web's payload), for the status chosen: Draft, issued, or (a sent DC) for approval. */
export function buildPayload(input: {
  header: DcHeader;
  status: string;
  number: string | undefined;
  /** New and draft-numbered challans send their series; a numbered one keeps its own. */
  sendSeries: boolean;
  lines: DcLine[];
  fields: CustomFieldDefinition[];
}) {
  const { header: h } = input;
  const text = (s: string) => s.trim() || undefined;
  return {
    dcNumber: input.number,
    seriesId: input.sendSeries ? h.seriesId : undefined,
    vendorId: h.party?.id,
    status: input.status,
    dcDate: h.dcDate,
    type: h.type,
    validityDate: h.type === DC_TYPE.RETURNABLE && h.validityDate ? h.validityDate : undefined,
    soId: h.so?.id || undefined,
    poNo: text(h.poNo),
    poDate: h.poDate || undefined,
    modeOfDispatch: text(h.modeOfDispatch),
    vehicleNo: text(h.vehicleNo),
    transporterName: text(h.transporterName),
    lrNo: text(h.lrNo),
    goodWeight: text(h.goodWeight),
    eWayBillNo: text(h.eWayBillNo),
    terms: text(h.terms),
    notes: text(h.notes),
    // The delivery address picked (none: the customer's own, Primary), in its own field.
    shippingAddressId: h.shipToId !== PRIMARY ? h.shipToId : null,
    billingAddressId: h.billingAddressId || null,
    billingLocationId: h.billingLocationId || null,
    shippingLocationId: h.shippingLocationId || null,
    customFields: customPayload(input.fields, h.customFields),
    items: usedLines(input.lines).map(linePayload),
  };
}

// ── A saved challan or a Sales Order into the form ───────────────────────────

const day = (iso?: string | null) => (iso ? iso.slice(0, 10) : '');

/** The address keys older forms put in customFields: not the company's own fields, so not shown or saved again. */
const OLD_ADDRESS_KEYS = ['billingAddressId', 'shippingAddressId', 'billToAddress', 'shipToAddress'];
const ownCustomFields = (fields: Record<string, unknown> | null | undefined) => Object.fromEntries(Object.entries(fields ?? {}).filter(([key]) => !OLD_ADDRESS_KEYS.includes(key)));

type RefOrder = { id: string; soNumber: string; customerPoNumber?: string | null; poDate?: string | null };
const soRefOf = (so: RefOrder, uom: string | null) => ({
  soId: so.id,
  soNumber: so.soNumber,
  po: so.customerPoNumber && so.customerPoNumber !== SYSTEM_DEFAULTS.DRAFT_CUSTOMER_PO ? so.customerPoNumber : '',
  poDate: so.poDate?.slice(0, 10) ?? '',
  uom,
});

/** The Sales Orders on the lines, once each (a line of another part has lost its order). */
export const ordersOnLines = (lines: DcLine[]) =>
  [...new Map(lines.filter((l) => l.soRef && (!l.linkPartId || l.partId === l.linkPartId)).map((l) => [l.soRef!.soId, l.soRef!])).values()];

/**
 * The header after the lines' orders change (the web's rules): the order and its PO when the lines are from one
 * Sales Order, none when from several. A PO typed by hand stays; one that came from a removed order goes.
 */
export function headerForOrders(header: DcHeader, before: DcLine[], after: DcLine[]): Partial<DcHeader> {
  const had = ordersOnLines(before);
  const has = ordersOnLines(after);
  if (had.map((o) => o.soId).join() === has.map((o) => o.soId).join()) return {};
  const only = has.length === 1 ? has[0]! : null;
  const so = only ? { id: only.soId, number: only.soNumber } : null;
  const fromAnOrder = !header.poNo || had.some((o) => o.po === header.poNo);
  if (!fromAnOrder) return { so };
  return { so, poNo: only?.po ?? '', poDate: only?.poDate ?? '' };
}

/** The lines of one picked order that still have something to send and are not on the DC yet. */
export function linesToAdd(so: SalesOrder, onDc: DcLine[]): DcLine[] {
  const on = new Set(onDc.map((l) => l.soItemId).filter(Boolean));
  const left = (it: NonNullable<SalesOrder['items']>[number]) => (Number(it.qty) || 0) - Math.max(Number(it.dispatchedQty) || 0, Number((it as { dcHeldQty?: number | string }).dcHeldQty) || 0);
  const wanted = new Set((so.items ?? []).filter((it) => left(it) > 0 && !on.has(it.id)).map((it) => it.id));
  return linesFromSalesOrder(so).filter((l) => wanted.has(l.soItemId!));
}

/** A saved line as a form line. `keep`: an edit keeps the line in place; a copy starts fresh. */
export function lineFromItem(it: DcItem, keep: boolean): DcLine {
  return {
    ...newLine(),
    lineId: keep ? it.id : null,
    soItemId: keep ? it.soItemId ?? null : null,
    linkPartId: keep && it.soItemId ? it.partId ?? it.part?.id ?? null : null,
    partId: it.partId ?? it.part?.id ?? null,
    partName: it.partName ?? it.part?.name ?? '',
    partDescription: it.partDescription ?? '',
    hsn: it.hsn ?? '',
    qty: shown(Number(it.qty) || 0),
    uom: it.uom,
    rate: shown(Number(it.unitPrice) || 0),
    remarks: it.remarks ?? '',
    isConverted: Boolean(it.isConverted),
    convertedUnit: shown(Number(it.convertedUnit) || 0),
    soRef: keep && it.soItem?.salesOrder ? soRefOf(it.soItem.salesOrder, it.soItem.uom ?? null) : null,
  };
}

/**
 * What the form starts with from a saved challan. An edit keeps everything. A copy (`duplicate`) keeps the customer,
 * lines, places and terms; the date, the transport and the number are new.
 */
export function formFromChallan(dc: DeliveryChallan, party: Party | null, duplicate: boolean) {
  const fresh = newHeader();
  const header: DcHeader = {
    party,
    shipToId: shipToIdOf({ shippingAddressId: dc.shippingAddressId, customFields: dc.customFields ?? null }) ?? PRIMARY,
    billingAddressId: dc.billingAddressId ?? '',
    billingLocationId: dc.billingLocationId ?? '',
    shippingLocationId: dc.shippingLocationId ?? '',
    seriesId: duplicate ? null : dc.seriesId ?? null,
    dcDate: duplicate ? fresh.dcDate : day(dc.dcDate) || fresh.dcDate,
    type: dc.type || DC_TYPE.NON_RETURNABLE,
    validityDate: duplicate ? '' : day(dc.validityDate),
    so: dc.salesOrder ? { id: dc.salesOrder.id, number: dc.salesOrder.soNumber } : null,
    poNo: dc.poNo ?? '',
    poDate: day(dc.poDate),
    modeOfDispatch: dc.modeOfDispatch || 'Road',
    vehicleNo: duplicate ? '' : dc.vehicleNo ?? '',
    transporterName: duplicate ? '' : dc.transporterName ?? '',
    lrNo: duplicate ? '' : dc.lrNo ?? '',
    goodWeight: duplicate ? '' : dc.goodWeight ?? '',
    eWayBillNo: duplicate ? '' : dc.eWayBillNo ?? '',
    notes: dc.notes ?? '',
    terms: dc.terms ?? '',
    customFields: duplicate ? {} : ownCustomFields(dc.customFields),
  };
  const lines = (dc.items ?? []).map((it) => lineFromItem(it, !duplicate));
  return { header, lines: lines.length ? lines : [newLine()] };
}

/**
 * The lines of a Sales Order for a new DC (the web's linesFromSalesOrder): each with what is left to dispatch, which
 * is the order's quantity less the larger of what sent DCs took and what DCs not cancelled hold (drafts too). Nothing
 * left starts at 1; sending more asks first on save.
 */
export function linesFromSalesOrder(so: SalesOrder): DcLine[] {
  return (so.items ?? []).map((it) => {
    const ordered = Number(it.qty) || 1;
    const held = Math.max(Number(it.dispatchedQty) || 0, Number((it as { dcHeldQty?: number | string }).dcHeldQty) || 0);
    const left = Math.max(1, ordered - held);
    return {
      ...newLine(),
      soItemId: it.id,
      partId: it.partId ?? null,
      partName: it.partName,
      partDescription: it.scopeOfWork ?? '',
      qty: shown(left),
      uom: it.uom,
      rate: shown(Number(it.unitPrice) || 0),
      remarks: it.scopeOfWork ?? '',
      ordered,
      soRef: soRefOf(so, it.uom),
      linkPartId: it.partId ?? null,
      heldBy: (it as { dcHeldBy?: { qty: number; number: string }[] }).dcHeldBy ?? [],
    };
  });
}

/** The header fields a Sales Order gives a DC made from it: its customer, places, Customer PO and PO date. */
export function headerFromSalesOrder(base: DcHeader, so: SalesOrder, party: Party | null): DcHeader {
  return {
    ...base,
    party: party ?? base.party,
    so: { id: so.id, number: so.soNumber },
    shipToId: shipToIdOf({ shippingAddressId: so.shippingAddressId, customFields: so.customFields ?? null }) ?? PRIMARY,
    billingAddressId: so.billingAddressId ?? '',
    billingLocationId: so.billingLocationId ?? '',
    shippingLocationId: so.shippingLocationId ?? '',
    poNo: so.customerPoNumber && so.customerPoNumber !== SYSTEM_DEFAULTS.DRAFT_CUSTOMER_PO ? so.customerPoNumber : base.poNo,
    poDate: day(so.orderDate) || base.poDate,
  };
}
