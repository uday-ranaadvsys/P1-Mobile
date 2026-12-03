import { DISCOUNT_TYPE, IDC_CONVERT_TEXT, REFERENCE_LABEL, referenceText, SYSTEM_DEFAULTS } from 'floman-shared/constants';
import { partTaxRate } from 'floman-shared/gst';
import { calculateWithTax } from 'floman-shared/priceConversion';
import { newLine as newDcLine, type DcLine } from '@/features/delivery-challans/form';
import { newLine, type FormLine } from '@/features/quotations/form';
import { formatDate } from '@/lib/format';
import { getInwardDc, type IdcLine, type InwardDc } from './api';

// Inward DC → Convert to Sales Order / Invoice / Outward DC (the web's idcConvert.ts, 2026-12-01).

export const loadIdcForConvert = (id: string) => getInwardDc(id);

/** The Sales Order it is already on: its own, or a live one made from it (Convert to SO only once). */
export const idcSalesOrderOf = (idc: InwardDc) => idc.salesOrder?.soNumber ?? (idc.items ?? []).flatMap((l) => l.soLinesMade ?? [])[0]?.salesOrder.soNumber ?? null;

/** What is still with us of the line: received, less what DCs and invoices took. */
const idcLeft = (line: IdcLine) => (line.balance ? line.balance.left : Number(line.qty));

/** Lines with something left (Invoice / Outward DC take those). */
export const idcLinesLeft = (idc: InwardDc) => (idc.items ?? []).filter((l) => idcLeft(l) > 0);

/** The Sales Orders those lines are on, once each. */
export const ordersOfIdcLines = (lines: IdcLine[]) => [...new Map(lines.map((l) => l.soItem?.salesOrder).filter((so): so is NonNullable<typeof so> => Boolean(so)).map((so) => [so.id, so])).values()];

/** The line's price: its SO line's rate, discount and GST, else the part's selling price and GST. */
function price(line: IdcLine, defaultTaxRate: number) {
  const part = line.part ?? {};
  const so = line.soItem;
  if (so) {
    return {
      rate: Number(so.unitPrice) || 0,
      discount: Number(so.discount) || 0,
      discountType: so.discountType === DISCOUNT_TYPE.AMOUNT ? DISCOUNT_TYPE.AMOUNT : DISCOUNT_TYPE.PERCENTAGE,
      taxRate: so.taxRate != null ? Number(so.taxRate) : partTaxRate(part as never, defaultTaxRate),
    };
  }
  return { rate: Number((part as { sellingPriceWithoutTax?: number | string }).sellingPriceWithoutTax) || 0, discount: 0, discountType: DISCOUNT_TYPE.PERCENTAGE, taxRate: partTaxRate(part as never, defaultTaxRate) };
}

const shown = (v: number) => (v === 0 ? '' : String(Number(v.toFixed(2))));
const nameOf = (line: IdcLine) => line.partName || line.part?.name || '';

/** One Inward DC line as a priced document line. */
function pricedLine(line: IdcLine, defaultTaxRate: number): FormLine {
  const p = price(line, defaultTaxRate);
  const scope = line.soItem?.scopeOfWork || '';
  return {
    ...newLine(),
    partId: line.partId,
    linkPartId: line.partId,
    partName: nameOf(line),
    hsn: line.hsn || line.part?.hsn || '',
    scope,
    showSpecs: Boolean(scope),
    uom: line.uom || '',
    rate: shown(p.rate),
    rateWithTax: shown(calculateWithTax(p.rate, p.taxRate)),
    discount: shown(p.discount),
    discountType: p.discountType,
    taxRate: p.taxRate,
  };
}

/** Convert to Sales Order: every line at its quantity, its remarks as the scope; the order links back once approved. */
export function soLineFromIdc(line: IdcLine, idc: InwardDc, defaultTaxRate: number): FormLine {
  const base = pricedLine(line, defaultTaxRate);
  const scope = line.remarks || '';
  return {
    ...base,
    qty: shown(Number(line.qty)),
    scope,
    showSpecs: Boolean(scope),
    fromIdcItemId: line.id,
    sourceNotes: [`${IDC_CONVERT_TEXT.FROM_IDC}: ${idc.idcNumber}`],
  };
}

/** What stands under an invoice line made from an Inward DC line: the IDC, the customer's challan and its Balance. */
export function idcNotes(input: { idcNumber: string; idcDate?: string | null; customerDcNumber?: string | null; left: number | null; received: number; uom: string }): Pick<FormLine, 'sourceNotes' | 'overNote' | 'emptyQtyNote'> {
  const { left, uom } = input;
  return {
    sourceNotes: [
      [`${IDC_CONVERT_TEXT.FROM_IDC}: ${input.idcNumber}`, input.idcDate ? formatDate(input.idcDate) : null].filter(Boolean).join(' · '),
      ...(input.customerDcNumber ? [referenceText(REFERENCE_LABEL.CUSTOMER_DC, input.customerDcNumber)] : []),
      ...(left === null ? [] : [`Balance ${left} of ${input.received} ${uom}`]),
    ],
    ...(left !== null && { overNote: { max: left, text: `Only ${left} ${uom} left on ${input.idcNumber}.` } }),
    emptyQtyNote: 'Type the Qty',
  };
}

/** Convert to Invoice: the quantity is typed by the user (it is what the invoice uses of the Inward DC). */
export function invoiceLineFromIdc(line: IdcLine, idc: InwardDc, defaultTaxRate: number): FormLine {
  return {
    ...pricedLine(line, defaultTaxRate),
    qty: '',
    soItemId: line.soItem?.id ?? null,
    idcItemId: line.id,
    ...idcNotes({ idcNumber: idc.idcNumber, idcDate: idc.idcDate, customerDcNumber: line.customerDcNumber, left: idcLeft(line), received: Number(line.qty), uom: line.uom || '' }),
  };
}

/** Convert to Outward DC: each line at its Balance, its order line kept; the user types what of the material it uses. */
export function dcLineFromIdc(line: IdcLine, idc: InwardDc, defaultTaxRate: number): DcLine {
  const so = line.soItem?.salesOrder;
  return {
    ...newDcLine(),
    soItemId: line.soItem?.id ?? null,
    linkPartId: line.partId,
    partId: line.partId,
    partName: nameOf(line),
    partDescription: line.soItem?.scopeOfWork || line.partDescription || '',
    hsn: line.hsn || line.part?.hsn || '',
    qty: shown(idcLeft(line)),
    uom: line.uom || '',
    rate: shown(price(line, defaultTaxRate).rate),
    remarks: line.soItem?.scopeOfWork || '',
    soRef: so ? { soId: so.id, soNumber: so.soNumber, po: so.customerPoNumber && so.customerPoNumber !== SYSTEM_DEFAULTS.DRAFT_CUSTOMER_PO ? so.customerPoNumber : '', poDate: so.poDate?.slice(0, 10) ?? '', uom: line.soItem?.uom ?? null } : null,
    idcUse: { inwardDcItemId: line.id, idcNumber: idc.idcNumber, uom: line.uom || '', left: idcLeft(line), using: '' },
  };
}
