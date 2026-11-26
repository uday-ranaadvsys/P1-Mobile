import { useQuery } from '@tanstack/react-query';
import { PARTY_TYPE } from 'floman-shared/constants';
import { DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { SUPPLY_TYPE, SUPPLY_TYPE_LABEL } from 'floman-shared/gst';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { Text } from '@/components/AppText';
import { DateField } from '@/components/DateField';
import { ScrollAnchor } from '@/components/FormScroll';
import { Field } from '@/components/Field';
import { FoldCard, type Folds } from '@/components/FoldCard';
import { ReadOnlyField } from '@/components/FormParts';
import { PickerField } from '@/components/PickerField';
import { getCompany } from '@/features/company/api';
import { CustomFieldsForm } from '@/features/documents/components/CustomFieldsForm';
import { NotesTermsSection } from '@/features/documents/components/NotesTermsSection';
import { OurPlacesCard } from '@/features/documents/components/OurPlacesCard';
import { ProjectFields } from '@/features/documents/components/ProjectFields';
import { useCustomFieldDefs } from '@/features/documents/useCustomFieldDefs';
import { PartyField } from '@/features/parties/components/PartyField';
import { formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { type, useColors } from '@/theme';
import { billingAddresses, defaultShipToId, deliveryAddresses, dueInDays, PRIMARY, placeChoice, type HeaderErrors, type InvoiceHeader } from '../form';

/** In the order the forms offer them. */
const SUPPLY_OPTIONS = [SUPPLY_TYPE.B2B, SUPPLY_TYPE.SEZWOP, SUPPLY_TYPE.SEZWP].map((value) => ({ value, label: SUPPLY_TYPE_LABEL[value] }));
const NO_ACCOUNT = '';

/**
 * The top of the Invoice form, as the web's Customer & dates, Project details and Notes & terms: the customer and
 * where it is billed and shipped, our own places, the invoice and due dates, payment terms, the customer's PO, the
 * reference, the supply type, the Sales Order it bills, the bank account printed on the PDF, the custom fields, and
 * the notes and terms. `onChange` takes the changed fields only.
 */
/** What differs between the Invoice and the Proforma Invoice that share this form (the web's invoiceKinds.ts). */
export type FormWords = {
  documentType: string;
  /** The document's name, for the part and party forms' back link. */
  back: string;
  dateLabel: string;
  secondDateLabel: string;
  /** A free-text Reference box: an invoice only. */
  hasReference: boolean;
  /** Where it was made from, shown read-only (a Sales Order or a Quotation). */
  sourceLabel: string;
};

export const INVOICE_WORDS: FormWords = {
  documentType: DOCUMENT_TYPE.INVOICE,
  back: 'Invoice',
  dateLabel: 'Invoice date',
  secondDateLabel: 'Due date',
  hasReference: true,
  sourceLabel: 'Sales Order (made from)',
};

export function HeaderSection({ value, onChange, errors, children, footer, customerLock, billingLocked, folds, itemsSummary, taxCard, taxSummary, words = INVOICE_WORDS, source }: {
  value: InvoiceHeader; onChange: (patch: Partial<InvoiceHeader>) => void; errors: HeaderErrors; children?: ReactNode; footer?: ReactNode;
  /** Which sections are open; the Items' one-line summary while they are folded. */
  folds: Folds; itemsSummary: string;
  /** The TDS / TCS card: a folding section of its own after the Items, with its one-line summary. */
  taxCard?: ReactNode;
  taxSummary?: string;
  /** Why the customer can't be changed (it bills a Sales Order, or it was approved); none = it can. */
  customerLock?: string | null;
  /** Bill from is fixed once the invoice has its number (the number is that place's series). */
  billingLocked?: boolean;
  /** The Invoice's words, or the Proforma's. */
  words?: FormWords;
  /** What it was made from when that is not a Sales Order (a Proforma made from a Quotation): its number. */
  source?: string | null;
}) {
  const hide = useHide();
  const colors = useColors();
  const { party } = value;
  const { fields: customFields } = useCustomFieldDefs(words.documentType);

  // ── The bank account printed on the PDF: the company's active ones; only the default is ever picked for you ──
  const company = useQuery({ queryKey: ['company'], queryFn: getCompany });
  const accounts = company.data ? (company.data.bankAccounts ?? []).filter((b) => b.isActive) : null;
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!accounts) return;
    if (value.bankAccountId && accounts.some((a) => a.id === value.bankAccountId)) return;
    const fallback = accounts.find((a) => a.isDefault)?.id ?? null;
    // A saved account that has since been deactivated: the default instead (or nothing), and say so.
    if (value.bankAccountId) setAccountNotice(fallback ? 'The bank account saved here was deactivated. The default account is selected instead.' : 'The bank account saved here was deactivated. Choose another one.');
    if (fallback !== value.bankAccountId) onChange({ bankAccountId: fallback });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.data, value.bankAccountId]);
  // "HDFC Current · HDFC Bank · …4521", as the web's picker.
  const accountOptions = (accounts ?? []).map((a) => ({ value: a.id, label: `${a.label} · ${a.bankName} · …${a.accountNumber.slice(-4)}${a.isDefault ? ' (Default)' : ''}` }));

  // ── Where it is billed and shipped ──
  const billOthers = billingAddresses(party);
  const shipList = deliveryAddresses(party);
  const billOptions = [{ value: '', label: `Registered: ${(party?.billToAddress ?? '').slice(0, 40)}` }, ...billOthers.map((a) => ({ value: a.id, label: placeChoice(a) }))];
  const shipOptions = [
    { value: PRIMARY, label: `Primary: ${party?.shipToAddress ? `${party.shipToAddress.slice(0, 32)}…` : 'Registered Shipping'}` },
    ...shipList.map((a) => ({ value: a.id, label: `${placeChoice(a)}${a.isDefault ? ' ⭐' : ''}` })),
  ];
  const days = dueInDays(value);

  // The web's order: (number and series, in the title), our places, Customer & dates, (the items), Notes & terms.
  return (
    <>
      <OurPlacesCard side="sales" billingLocationId={value.billingLocationId} shippingLocationId={value.shippingLocationId} billingLocked={billingLocked} onChange={onChange} />
      <FoldCard
        title="Customer & dates"
        summary={[party && hide.text(party.name), value.so && value.so.number, value.invoiceDate && formatDate(value.invoiceDate)].filter(Boolean).join(' · ') || 'Not filled in yet'}
        open={folds.open.vendor}
        onToggle={() => folds.toggle('vendor')}
      >
        <PartyField
          label="Customer"
          kind={PARTY_TYPE.CUSTOMER}
          back={words.back}
          party={party}
          error={errors.party}
          lock={customerLock}
          // A customer: its places come with it, and it starts from its own supply type and delivery address.
          onPick={(full) => onChange({ party: full, supplyType: full.supplyType || SUPPLY_TYPE.B2B, billingAddressId: '', shipToId: defaultShipToId(full) })}
          onRefresh={(full) => onChange({ party: full })}
        />

        {party ? (
          billOthers.length > 0 ? (
            <PickerField label="Bill to" value={value.billingAddressId} options={billOptions} onChange={(billingAddressId) => onChange({ billingAddressId })} />
          ) : (
            <ReadOnlyField label="Bill to" text={hide.text(party.billToAddress)} />
          )
        ) : (
          <ReadOnlyField label="Bill to" text="Fills in after you pick a customer" empty />
        )}

        {party ? (
          shipList.length > 0 ? (
            <PickerField label="Ship to" value={value.shipToId} options={shipOptions} onChange={(shipToId) => onChange({ shipToId })} />
          ) : (
            <ReadOnlyField label="Ship to" text={hide.text(party.shipToAddress || party.billToAddress)} />
          )
        ) : (
          <ReadOnlyField label="Ship to" text="Fills in after you pick a customer" empty />
        )}

        {value.so || source ? <ReadOnlyField label={value.so ? words.sourceLabel : 'Quotation (made from)'} text={value.so?.number ?? source ?? ''} /> : null}

        <ScrollAnchor name="invoiceDate"><DateField label={words.dateLabel} required value={value.invoiceDate} onChange={(invoiceDate) => onChange({ invoiceDate })} error={errors.invoiceDate} /></ScrollAnchor>
        <DateField
          label={days !== null ? `${words.secondDateLabel} · ${days === 1 ? '1 day' : `${days} days`}` : words.secondDateLabel}
          value={value.dueDate}
          onChange={(dueDate) => onChange({ dueDate })}
          onClear={() => onChange({ dueDate: '' })}
        />
        <Field label="Payment terms" value={value.paymentTerms} onChangeText={(paymentTerms) => onChange({ paymentTerms })} placeholder="e.g. NET 30 Days / Immediate" maxLength={255} />
        <Field label="Customer PO" value={value.customerPoNumber} onChangeText={(customerPoNumber) => onChange({ customerPoNumber })} placeholder="e.g. PO-LT-2026-889" maxLength={100} />
        <DateField label="Customer PO date" value={value.poDate} onChange={(poDate) => onChange({ poDate })} onClear={() => onChange({ poDate: '' })} />
        {words.hasReference ? <Field label="Reference" value={value.reference} onChangeText={(reference) => onChange({ reference })} placeholder="e.g. the customer's DC numbers" maxLength={500} /> : null}
        <PickerField label="Supply type" value={value.supplyType} options={SUPPLY_OPTIONS} onChange={(supplyType) => onChange({ supplyType })} />

        {accounts && accounts.length === 0 ? (
          <ReadOnlyField label="Bank account (printed on the PDF)" text="No bank account yet: add one in Settings → Company." empty />
        ) : (
          <PickerField
            label="Bank account (printed on the PDF)"
            value={value.bankAccountId ?? NO_ACCOUNT}
            placeholder="Pick the account to print"
            options={accountOptions}
            onChange={(id) => {
              setAccountNotice(null);
              onChange({ bankAccountId: id });
            }}
          />
        )}
        {accountNotice ? <Text style={[type.footnote, { color: colors.warnText }]}>{accountNotice}</Text> : null}

        <ProjectFields value={value} onChange={onChange} />

        <CustomFieldsForm fields={customFields} values={value.customFields} onChange={(key, v) => onChange({ customFields: { ...value.customFields, [key]: v } })} errors={errors.custom} />
      </FoldCard>

      {/* The Items and the TDS / TCS card go here, between Customer & dates and Notes & terms, as on the web. */}
      <FoldCard title="Items" summary={itemsSummary} open={folds.open.items} onToggle={() => folds.toggle('items')}>
        {children}
      </FoldCard>
      {taxCard ? (
        <FoldCard title="TDS / TCS" summary={taxSummary} open={folds.open.tax} onToggle={() => folds.toggle('tax')}>
          {taxCard}
        </FoldCard>
      ) : null}

      <NotesTermsSection
        fold={{ open: folds.open.notes, onToggle: () => folds.toggle('notes') }}
        documentType={words.documentType}
        notes={value.notes}
        terms={value.terms}
        notesPlaceholder="Add a note for the customer"
        termsPlaceholder="Your terms and conditions"
        onChange={onChange}
      />

      {/* The Summary goes after Notes & terms. */}
      {footer}
    </>
  );
}
