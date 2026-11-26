import { qtyTextAllowed, sameUnit } from 'floman-shared/quantity';
import { toISODate } from '@/components/DateField';
import { formatDate } from '@/lib/format';
import type { IdcAttachment, InwardDc, SoLine } from './api';

/** The top "Customer DC No / Date": it fills every line that still has its earlier value. */
export type TopDc = { number: string; date: string };

/** One line of the form (numbers kept as typed). */
export type IdcRow = {
  key: string;
  /** The saved line this is (an edit keeps lines in place). */
  lineId?: string;
  /** The Sales Order line it is received for (none: a standalone part, not counted on the order). */
  soItemId: string | null;
  partId: string | null;
  partName: string;
  partDescription: string;
  qty: string;
  uom: string;
  /** Optional: the value on the customer's challan (no GST: not a sale). */
  unitPrice: string;
  customerDcNumber: string;
  customerDcDate: string;
  remarks: string;
  showRemarks: boolean;
};

/** What the top of the form holds besides the lines. */
export type IdcHeader = {
  customer: { id: string; name: string } | null;
  so: { id: string; number: string; customerPoNumber?: string | null } | null;
  idcDate: string;
  seriesId: string | null;
  notes: string;
  projectName: string;
  projectCode: string;
  clientName: string;
  customFields: Record<string, unknown>;
  attachments: IdcAttachment[];
};

let counter = 0;
const newKey = () => `idc-${Date.now()}-${counter++}`;

export const newHeader = (): IdcHeader => ({
  customer: null,
  so: null,
  idcDate: toISODate(new Date()),
  seriesId: null,
  notes: '',
  projectName: '',
  projectCode: '',
  clientName: '',
  customFields: {},
  attachments: [],
});

/** An empty line, with the top's customer DC number and date. */
export const emptyRow = (top: TopDc): IdcRow => ({
  key: newKey(),
  soItemId: null,
  partId: null,
  partName: '',
  partDescription: '',
  qty: '',
  uom: '',
  unitPrice: '',
  customerDcNumber: top.number,
  customerDcDate: top.date,
  remarks: '',
  showRemarks: false,
});

/** A Sales Order picked: one row per SO line, nothing typed yet in "Receiving now". */
export const rowsFromSo = (items: SoLine[], top: TopDc): IdcRow[] =>
  items.map((l) => ({ ...emptyRow(top), soItemId: l.id, partId: l.partId, partName: l.partName, partDescription: l.partDescription || '', uom: l.uom || '' }));

/** A saved Inward DC's lines as rows. */
export const rowsFromSaved = (idc: InwardDc): IdcRow[] =>
  (idc.items ?? []).map((l) => ({
    key: newKey(),
    lineId: l.id,
    soItemId: l.soItemId ?? null,
    partId: l.partId,
    partName: l.partName || l.part?.name || '',
    partDescription: l.partDescription || '',
    qty: String(Number(l.qty)),
    uom: l.uom || '',
    unitPrice: l.unitPrice != null ? String(Number(l.unitPrice)) : '',
    customerDcNumber: l.customerDcNumber || '',
    customerDcDate: l.customerDcDate ? l.customerDcDate.slice(0, 10) : '',
    remarks: l.remarks || '',
    showRemarks: Boolean(l.remarks),
  }));

/** The top box starts from the lines when every line came on the same challan. */
export function topFromRows(rows: IdcRow[]): TopDc {
  const first = rows[0];
  return first && rows.every((r) => r.customerDcNumber === first.customerDcNumber && r.customerDcDate === first.customerDcDate)
    ? { number: first.customerDcNumber, date: first.customerDcDate }
    : { number: '', date: '' };
}

/** The top box changed: every line that still had its earlier value takes the new one. */
export const withTop = (rows: IdcRow[], top: TopDc, patch: Partial<TopDc>): IdcRow[] =>
  rows.map((r) => ({
    ...r,
    ...(patch.number !== undefined && r.customerDcNumber === top.number && { customerDcNumber: patch.number }),
    ...(patch.date !== undefined && r.customerDcDate === top.date && { customerDcDate: patch.date }),
  }));

/** What a line comes to (qty × rate, 2 decimals), when it has a rate. */
export const rowAmount = (r: IdcRow) => (r.unitPrice !== '' && Number(r.qty) ? Math.round(Number(r.qty) * Number(r.unitPrice) * 100) / 100 : 0);

/** The lines that go on the Inward DC: from a Sales Order, rows left at 0 are simply not received now. */
export const usedRows = (rows: IdcRow[]) => rows.filter((r) => r.partId && (Number(r.qty) > 0 || !r.soItemId));

/** Received now on an SO line across this form's rows, counting only rows in the line's own unit (6 KG can't be compared with 4 NOS). */
export const receivingNow = (rows: IdcRow[], line: SoLine) =>
  rows.filter((r) => r.soItemId === line.id && sameUnit(r.uom || line.uom, line.uom)).reduce((sum, r) => sum + (Number(r.qty) || 0), 0);

/** The web's checks, in its order and words: the first problem (with the row it is on), or none. */
export function formProblem(header: IdcHeader, rows: IdcRow[]): { key: string | null; message: string } | null {
  if (!header.customer) return { key: null, message: 'Pick the customer.' };
  // A part name typed but not picked from the list would be lost: ask for it.
  const unpicked = rows.find((r) => !r.partId && (r.partName.trim() || Number(r.qty) > 0));
  if (unpicked) return { key: unpicked.key, message: `${unpicked.partName.trim() || 'A line'}: pick the part from the list.` };
  const used = usedRows(rows);
  if (!used.length) return { key: rows[0]?.key ?? null, message: 'Type what came in on at least one line.' };
  const bad = used.find((r) => !(Number(r.qty) > 0) || !qtyTextAllowed(r.qty));
  if (bad) return { key: bad.key, message: `${bad.partName || 'A line'}: type the quantity received.` };
  const noUnit = used.find((r) => !r.uom);
  if (noUnit) return { key: noUnit.key, message: `${noUnit.partName || 'A line'}: pick the unit.` };
  const late = used.find((r) => r.customerDcDate && r.customerDcDate > header.idcDate);
  if (late) return { key: late.key, message: `${late.partName}: the customer's DC date can't be after ${formatDate(header.idcDate)}.` };
  return null;
}

/** Everything a save sends (the web's body), for the status chosen. */
export function buildPayload(header: IdcHeader, rows: IdcRow[], status: string, sendSeries: boolean) {
  return {
    projectName: header.projectName.trim() || null,
    projectCode: header.projectCode.trim() || null,
    clientName: header.clientName.trim() || null,
    customFields: header.customFields,
    vendorId: header.customer?.id,
    soId: header.so?.id ?? null,
    idcDate: header.idcDate,
    seriesId: sendSeries ? header.seriesId : undefined,
    notes: header.notes,
    attachments: header.attachments,
    status,
    items: usedRows(rows).map((r) => ({
      ...(r.lineId && { lineId: r.lineId }),
      soItemId: r.soItemId ?? null,
      partId: r.partId,
      partDescription: r.partDescription,
      qty: Number(r.qty),
      uom: r.uom,
      // A lone "." (or nothing) is no rate.
      unitPrice: r.unitPrice === '' || r.unitPrice === '.' || !Number.isFinite(Number(r.unitPrice)) ? null : Number(r.unitPrice),
      customerDcNumber: r.customerDcNumber.trim() || null,
      customerDcDate: r.customerDcDate || null,
      remarks: r.remarks.trim() || null,
    })),
  };
}
