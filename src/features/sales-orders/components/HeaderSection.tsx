import { PARTY_TYPE } from 'floman-shared/constants';
import { DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { SUPPLY_TYPE, SUPPLY_TYPE_LABEL } from 'floman-shared/gst';
import type { ReactNode } from 'react';
import { DateField } from '@/components/DateField';
import { ScrollAnchor } from '@/components/FormScroll';
import { Field } from '@/components/Field';
import { FoldCard, type Folds } from '@/components/FoldCard';
import { ReadOnlyField } from '@/components/FormParts';
import { PickerField } from '@/components/PickerField';
import { CustomFieldsForm } from '@/features/documents/components/CustomFieldsForm';
import { NotesTermsSection } from '@/features/documents/components/NotesTermsSection';
import { OurPlacesCard } from '@/features/documents/components/OurPlacesCard';
import { ProjectFields } from '@/features/documents/components/ProjectFields';
import { useCustomFieldDefs } from '@/features/documents/useCustomFieldDefs';
import { PartyField } from '@/features/parties/components/PartyField';
import { formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { billingAddresses, defaultShipToId, deliveryAddresses, dueInDays, PRIMARY, placeChoice, type HeaderErrors, type SalesOrderHeader } from '../form';

/** In the order the forms offer them. */
const SUPPLY_OPTIONS = [SUPPLY_TYPE.B2B, SUPPLY_TYPE.SEZWOP, SUPPLY_TYPE.SEZWP].map((value) => ({ value, label: SUPPLY_TYPE_LABEL[value] }));

/**
 * The top of the Sales Order form, as the web's Customer & dates, Project details and Notes & terms: the customer and
 * where it is billed and shipped, our own places, the order and delivery dates, the customer's PO number and date, the
 * supply type, the custom fields, and the notes and terms. `onChange` takes the changed fields only.
 */
export function HeaderSection({ value, onChange, errors, children, footer, customerLock, billingLocked, folds, itemsSummary, taxCard, taxSummary, poClash, onPoBlur }: {
  value: SalesOrderHeader; onChange: (patch: Partial<SalesOrderHeader>) => void; errors: HeaderErrors; children?: ReactNode; footer?: ReactNode;
  /** Which sections are open; the Items' one-line summary while they are folded. */
  folds: Folds; itemsSummary: string;
  /** The TCS card: a folding section of its own after the Items, with its one-line summary. */
  taxCard?: ReactNode;
  taxSummary?: string;
  /** Why the customer can't be changed (it came from a Quotation, or documents were made from the order); none = it can. */
  customerLock?: string | null;
  /** Bill from is fixed once the order has its number (the number is that place's series). */
  billingLocked?: boolean;
  /** What the server says when this customer's PO is already on another order that financial year. */
  poClash?: string | null;
  /** The PO number or date was left: the screen asks the server about it. */
  onPoBlur?: () => void;
}) {
  const hide = useHide();
  const { party } = value;
  const { fields: customFields } = useCustomFieldDefs(DOCUMENT_TYPE.SALES_ORDER);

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
        summary={[party && hide.text(party.name), value.customerPoNumber && `PO ${value.customerPoNumber}`, value.orderDate && formatDate(value.orderDate)].filter(Boolean).join(' · ') || 'Not filled in yet'}
        open={folds.open.vendor}
        onToggle={() => folds.toggle('vendor')}
      >
        <PartyField
          label="Customer"
          kind={PARTY_TYPE.CUSTOMER}
          listType={PARTY_TYPE.CUSTOMER}
          back="Sales Order"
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

        <ScrollAnchor name="orderDate"><DateField label="Order date" required value={value.orderDate} onChange={(orderDate) => onChange({ orderDate })} error={errors.orderDate} /></ScrollAnchor>
        <DateField
          label={days !== null ? `Delivery due · ${days === 1 ? '1 day' : `${days} days`}` : 'Delivery due'}
          value={value.deliveryDueDate}
          onChange={(deliveryDueDate) => onChange({ deliveryDueDate })}
          onClear={() => onChange({ deliveryDueDate: '' })}
        />
        <ScrollAnchor name="customerPoNumber">
          <Field
            label="Customer PO"
            required
            value={value.customerPoNumber}
            onChangeText={(customerPoNumber) => onChange({ customerPoNumber })}
            onBlur={onPoBlur}
            placeholder="e.g. PO-LT-2026-889"
            maxLength={100}
            error={errors.customerPoNumber ?? poClash ?? undefined}
          />
        </ScrollAnchor>
        <ScrollAnchor name="poDate"><DateField label="Customer PO date" required value={value.poDate} onChange={(poDate) => onChange({ poDate })} error={errors.poDate} /></ScrollAnchor>
        <PickerField label="Supply type" value={value.supplyType} options={SUPPLY_OPTIONS} onChange={(supplyType) => onChange({ supplyType })} />

        <ProjectFields value={value} onChange={onChange} />

        <CustomFieldsForm fields={customFields} values={value.customFields} onChange={(key, v) => onChange({ customFields: { ...value.customFields, [key]: v } })} errors={errors.custom} />
      </FoldCard>

      {/* The Items and the TCS card go here, between Customer & dates and Notes & terms, as on the web. */}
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
        documentType={DOCUMENT_TYPE.SALES_ORDER}
        notes={value.notes}
        terms={value.terms}
        notesPlaceholder="Add a note for this order"
        termsPlaceholder="Your terms and conditions"
        onChange={onChange}
      />

      {/* The Summary goes after Notes & terms. */}
      {footer}
    </>
  );
}
