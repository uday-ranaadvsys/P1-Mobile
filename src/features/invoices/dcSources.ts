import { DC_INVOICE_TEXT, DC_TYPE, DISCOUNT_TYPE, REFERENCE_LABEL, referenceText } from 'floman-shared/constants';
import { calculateWithTax } from 'floman-shared/priceConversion';
import { api } from '@/api/client';
import type { PickRow } from '@/components/MultiPickSheet';
import { newLine, type FormLine } from '@/features/quotations/form';
import { formatDate } from '@/lib/format';
import { PRIMARY } from '@/features/parties/places';
import type { InvoiceHeader } from './form';

// DC → Invoice (the web's FromDcPicker and addDcs, 2026-12-01 / 12-02).

export type DcSalesOrder = { id: string; soNumber: string; customerPoNumber: string | null; poDate: string | null; supplyType: string };

export type DcSourceLine = {
  dcItemId: string;
  partId: string;
  partName: string;
  scopeOfWork: string | null;
  hsn: string | null;
  qty: number;
  uom: string;
  /** What is left to invoice, in the DC's own unit. */
  left: number;
  returned: number;
  invoiced: number;
  soItemId: string | null;
  salesOrder: DcSalesOrder | null;
  unitPrice: number;
  discount: number;
  discountType: string | null;
  taxRate: number;
};

export type DcSource = {
  id: string;
  dcNumber: string;
  dcDate: string;
  type: string;
  billingAddressId: string | null;
  shippingAddressId: string | null;
  salesOrder: DcSalesOrder | null;
  lines: DcSourceLine[];
};

/** What an invoice line made from a DC keeps to show under its part and to fill the header from. */
export type DcRef = {
  dcId: string;
  shippingAddressId: string | null;
  order: DcSalesOrder | null;
};

/** The customer's DCs with something left to invoice. On an edit, `include` also brings the invoice's own DCs. */
export const getDcSources = (vendorId: string, excludeInvoice?: string, include: string[] = []) => {
  const params = [`vendorId=${vendorId}`, excludeInvoice && `excludeInvoice=${excludeInvoice}`, include.length && `include=${include.join(',')}`].filter(Boolean).join('&');
  return api<DcSource[]>(`/invoices/dc-sources?${params}`);
};

const orderOfLine = (dc: DcSource, line: DcSourceLine) => line.salesOrder ?? dc.salesOrder;
const ordersOf = (dc: DcSource) => [...new Map(dc.lines.map((l) => orderOfLine(dc, l)).filter((o): o is DcSalesOrder => Boolean(o)).map((o) => [o.id, o])).values()];
const isReturnable = (dc: { type: string }) => dc.type === DC_TYPE.RETURNABLE;

const dateText = (label: string, value: string, date?: string | null) => [referenceText(label, value), date ? formatDate(date) : null].filter(Boolean).join(' · ');
const shown = (v: number) => (v === 0 ? '' : String(Number(v.toFixed(2))));

/** What stands under a DC-made line's part: its DC, its PO, and (Returnable) what was sent, came back and was billed. */
export function dcLineNotes(dc: DcSource, line: DcSourceLine): Pick<FormLine, 'sourceNotes' | 'overNote' | 'emptyQtyNote' | 'dcRef'> {
  const order = orderOfLine(dc, line);
  return {
    sourceNotes: [
      `${DC_INVOICE_TEXT.OUTWARD_DC}: ${dc.dcNumber} · ${formatDate(dc.dcDate)} · ${isReturnable(dc) ? DC_INVOICE_TEXT.RETURNABLE : DC_INVOICE_TEXT.NON_RETURNABLE}`,
      ...(order?.customerPoNumber ? [dateText(REFERENCE_LABEL.PO_NO, order.customerPoNumber, order.poDate)] : []),
      isReturnable(dc) ? DC_INVOICE_TEXT.rdcLine(line.qty, line.returned, line.invoiced, line.uom) : `${DC_INVOICE_TEXT.left(line.left, line.uom)} of ${line.qty} ${line.uom}`,
    ],
    overNote: { max: line.left, text: DC_INVOICE_TEXT.overLeft(line.left, line.uom, dc.dcNumber) },
    emptyQtyNote: DC_INVOICE_TEXT.TYPE_QTY,
    dcRef: { dcId: dc.id, shippingAddressId: dc.shippingAddressId, order },
  };
}

/** One DC line as an invoice line: at what is left (a Returnable DC's quantity is typed by the user). */
export function lineFromDc(dc: DcSource, line: DcSourceLine): FormLine {
  const rate = line.unitPrice;
  return {
    ...newLine(),
    dcItemId: line.dcItemId,
    soItemId: line.soItemId,
    partId: line.partId,
    linkPartId: line.partId,
    partName: line.partName,
    scope: line.scopeOfWork ?? '',
    showSpecs: Boolean(line.scopeOfWork),
    hsn: line.hsn ?? '',
    qty: isReturnable(dc) ? '' : shown(line.left),
    uom: line.uom,
    rate: shown(rate),
    rateWithTax: shown(calculateWithTax(rate, line.taxRate)),
    discount: shown(line.discount),
    discountType: line.discountType || DISCOUNT_TYPE.PERCENTAGE,
    taxRate: line.taxRate,
    ...dcLineNotes(dc, line),
  };
}

/** The picker's rows: the DCs of this Bill To with something left that is not on the invoice yet. */
export function dcPickRows(sources: DcSource[], billingAddressId: string, lines: FormLine[]): PickRow[] {
  const on = new Set(lines.map((l) => l.dcItemId).filter(Boolean));
  return sources
    .filter((dc) => (dc.billingAddressId ?? '') === billingAddressId && dc.lines.some((l) => l.left > 0 && !on.has(l.dcItemId)))
    .map((dc) => ({
      id: dc.id,
      title: dc.dcNumber,
      notes: [
        [formatDate(dc.dcDate), isReturnable(dc) ? DC_INVOICE_TEXT.RETURNABLE : DC_INVOICE_TEXT.NON_RETURNABLE].join(' · '),
        ...ordersOf(dc).map((o) => [o.soNumber, o.customerPoNumber && referenceText(REFERENCE_LABEL.PO_NO, o.customerPoNumber)].filter(Boolean).join(' · ')),
        ...dc.lines.filter((l) => l.left > 0 && !on.has(l.dcItemId)).map((l) => `${l.partName}: ${DC_INVOICE_TEXT.left(l.left, l.uom)}`),
      ],
    }));
}

/** Why a DC can't join the others: its order is SEZ where theirs is regular (or the other way round). */
export function dcBlocked(sources: DcSource[], lines: FormLine[]) {
  const onInvoice = lines.map((l) => l.dcRef?.order?.supplyType).find(Boolean);
  const supplyOf = (id: string) => ordersOf(sources.find((d) => d.id === id)!).map((o) => o.supplyType);
  return (id: string, picked: string[]): string | null => {
    const mine = supplyOf(id);
    const wanted = onInvoice ?? picked.flatMap(supplyOf)[0];
    return mine.some((s) => (wanted ? s !== wanted : s !== mine[0])) ? DC_INVOICE_TEXT.OTHER_SUPPLY : null;
  };
}

/** The header after DCs are added: Ship To when they share one (else to pick), the PO and supply type when one order. */
export function headerWithDcs(header: InvoiceHeader, lines: FormLine[]): Partial<InvoiceHeader> {
  const refs = lines.map((l) => l.dcRef).filter((r): r is DcRef => Boolean(r));
  if (!refs.length) return {};
  const shipTos = [...new Set(refs.map((r) => r.shippingAddressId || PRIMARY))];
  const orders = [...new Map(refs.map((r) => r.order).filter((o): o is DcSalesOrder => Boolean(o)).map((o) => [o.id, o])).values()];
  return {
    shipToId: shipTos.length === 1 ? shipTos[0]! : '',
    ...(orders.length === 1 && { customerPoNumber: orders[0]!.customerPoNumber || '', poDate: orders[0]!.poDate?.slice(0, 10) ?? '', supplyType: orders[0]!.supplyType || header.supplyType }),
    ...(orders.length > 1 && { customerPoNumber: '', poDate: '', supplyType: orders[0]!.supplyType || header.supplyType }),
  };
}

/**
 * The header PO after lines are removed: the removed order's PO goes (a PO typed by hand stays); an empty one takes
 * the one order left on the DC lines.
 */
export function poAfterLines(header: InvoiceHeader, before: FormLine[], after: FormLine[]): Partial<InvoiceHeader> {
  const orders = (lines: FormLine[]) => new Map(lines.map((l) => l.dcRef?.order).filter((o): o is DcSalesOrder => Boolean(o)).map((o) => [o.id, o]));
  const had = orders(before);
  const has = orders(after);
  if (had.size === has.size) return {};
  const left = [...has.values()];
  const goneWasShown = [...had.values()].some((o) => !has.has(o.id) && o.customerPoNumber && o.customerPoNumber === header.customerPoNumber);
  if (!goneWasShown && header.customerPoNumber) return {};
  const only = left.length === 1 ? left[0]! : null;
  return { customerPoNumber: only?.customerPoNumber ?? '', poDate: only?.poDate?.slice(0, 10) ?? '' };
}
