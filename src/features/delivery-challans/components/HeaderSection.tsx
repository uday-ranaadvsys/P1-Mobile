import { DC_SO_TEXT, DC_TYPE, DC_TYPE_LABEL, PARTY_TYPE } from 'floman-shared/constants';
import { DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { DateField } from '@/components/DateField';
import { Field } from '@/components/Field';
import { FoldCard, type Folds } from '@/components/FoldCard';
import { OptionPills, ReadOnlyField } from '@/components/FormParts';
import { ScrollAnchor } from '@/components/FormScroll';
import { PickerField } from '@/components/PickerField';
import { CustomFieldsForm } from '@/features/documents/components/CustomFieldsForm';
import { NotesTermsSection } from '@/features/documents/components/NotesTermsSection';
import { OurPlacesCard } from '@/features/documents/components/OurPlacesCard';
import { useCustomFieldDefs } from '@/features/documents/useCustomFieldDefs';
import { PartyField } from '@/features/parties/components/PartyField';
import { formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';
import { billingAddresses, defaultShipToId, deliveryAddresses, MODE_OF_DISPATCH, PRIMARY, placeChoice, type DcHeader, type HeaderErrors } from '../form';

const TYPE_OPTIONS = [DC_TYPE.RETURNABLE, DC_TYPE.NON_RETURNABLE].map((value) => ({ value, label: DC_TYPE_LABEL[value] }));
const MODE_OPTIONS = MODE_OF_DISPATCH.map((m) => ({ value: m, label: m }));

/**
 * The top of the Outward DC form, as the web's Customer, Challan type and Transport: the customer and where it is
 * billed and shipped, our own places, the date, Returnable or Non-returnable (with the expected return date), the
 * Sales Order it is made from, the customer's PO, how the goods go, and the custom fields; then the Items and the
 * notes and terms. `onChange` takes the changed fields only.
 */
export function HeaderSection({ value, onChange, errors, children, footer, customerLock, billingLocked, folds, itemsSummary, salesOrders }: {
  value: DcHeader; onChange: (patch: Partial<DcHeader>) => void; errors: HeaderErrors; children?: ReactNode; footer?: ReactNode;
  /** Which sections are open; the Items' one-line summary while they are folded. */
  folds: Folds; itemsSummary: string;
  /** Why the customer can't be changed (it comes from the Sales Order, or returns came back); none = it can. */
  customerLock?: string | null;
  /** Bill from is fixed once the challan has its number (the number is that place's series). */
  billingLocked?: boolean;
  /** The Sales Orders the lines are from, comma-separated (none: a direct dispatch). */
  salesOrders: string;
}) {
  const hide = useHide();
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const { party } = value;
  const { fields: customFields } = useCustomFieldDefs(DOCUMENT_TYPE.DELIVERY_CHALLAN);

  // ── Where it is billed and shipped ──
  const billOthers = billingAddresses(party);
  const shipList = deliveryAddresses(party);
  const billOptions = [{ value: '', label: `Registered: ${(party?.billToAddress ?? '').slice(0, 40)}` }, ...billOthers.map((a) => ({ value: a.id, label: placeChoice(a) }))];
  const shipOptions = [
    { value: PRIMARY, label: `Primary: ${party?.shipToAddress ? `${party.shipToAddress.slice(0, 32)}…` : 'Registered Shipping'}` },
    ...shipList.map((a) => ({ value: a.id, label: `${placeChoice(a)}${a.isDefault ? ' ⭐' : ''}` })),
  ];

  // The web's order: (number and series, in the title), our places, Customer, type and transport, (the items), Notes & terms.
  return (
    <>
      <OurPlacesCard side="sales" billingLocationId={value.billingLocationId} shippingLocationId={value.shippingLocationId} billingLocked={billingLocked} onChange={onChange} />
      <FoldCard
        title="Customer & transport"
        summary={[party && hide.text(party.name), DC_TYPE_LABEL[value.type as keyof typeof DC_TYPE_LABEL], value.dcDate && formatDate(value.dcDate)].filter(Boolean).join(' · ') || 'Not filled in yet'}
        open={folds.open.vendor}
        onToggle={() => folds.toggle('vendor')}
      >
        <PartyField
          label="Customer"
          kind={PARTY_TYPE.CUSTOMER}
          back="Outward DC"
          party={party}
          error={errors.party}
          lock={customerLock}
          // A customer: its places come with it, and it starts from its own delivery address.
          onPick={(full) => onChange({ party: full, billingAddressId: '', shipToId: defaultShipToId(full) })}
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

        <ScrollAnchor name="dcDate"><DateField label="Challan date" required value={value.dcDate} onChange={(dcDate) => onChange({ dcDate })} error={errors.dcDate} /></ScrollAnchor>

        <View style={{ gap: spacing.xs }}>
          <Text style={styles.label}>Challan type<Text style={{ color: colors.danger }}> *</Text></Text>
          <OptionPills label="Challan type" value={value.type as 'RETURNABLE' | 'NON_RETURNABLE'} options={TYPE_OPTIONS} onChange={(type) => onChange({ type, ...(type === DC_TYPE.NON_RETURNABLE && { validityDate: '' }) })} />
          <Text style={styles.small}>{value.type === DC_TYPE.RETURNABLE ? 'Comes back: track what returns (GST job-work)' : 'Sent for good'}</Text>
        </View>

        {value.type === DC_TYPE.RETURNABLE ? (
          <ScrollAnchor name="validityDate">
            <DateField label="Expected return" required value={value.validityDate} onChange={(validityDate) => onChange({ validityDate })} onClear={() => onChange({ validityDate: '' })} error={errors.validityDate} />
          </ScrollAnchor>
        ) : null}

        {/* The orders on its lines: added with "+ Multiple SO" in Items. */}
        <ReadOnlyField label={DC_SO_TEXT.SALES_ORDERS} text={salesOrders || DC_SO_TEXT.NO_SO} empty={!salesOrders} />

        <Field label="Customer PO" value={value.poNo} onChangeText={(poNo) => onChange({ poNo })} placeholder="e.g. PO-LT-2026-889" maxLength={100} />
        <DateField label="Customer PO date" value={value.poDate} onChange={(poDate) => onChange({ poDate })} onClear={() => onChange({ poDate: '' })} />

        <PickerField label="Dispatch mode" value={value.modeOfDispatch} options={MODE_OPTIONS} onChange={(modeOfDispatch) => onChange({ modeOfDispatch })} />
        <ScrollAnchor name="vehicleNo">
          <Field label="Vehicle number" required={false} value={value.vehicleNo} onChangeText={(vehicleNo) => onChange({ vehicleNo })} placeholder="e.g. MH 12 AB 1234" autoCapitalize="characters" maxLength={20} error={errors.vehicleNo} />
        </ScrollAnchor>
        <Field label="Transporter" value={value.transporterName} onChangeText={(transporterName) => onChange({ transporterName })} placeholder="e.g. V-Trans / Safexpress" autoCapitalize="words" />
        <Field label="LR / Bilty number" value={value.lrNo} onChangeText={(lrNo) => onChange({ lrNo })} placeholder="e.g. LR-99084" />
        <Field label="E-Way Bill number" value={value.eWayBillNo} onChangeText={(eWayBillNo) => onChange({ eWayBillNo })} placeholder="12-digit number" keyboardType="number-pad" maxLength={12} />
        <Field label="Goods weight" value={value.goodWeight} onChangeText={(goodWeight) => onChange({ goodWeight })} placeholder="e.g. 150 KG" />

        <CustomFieldsForm fields={customFields} values={value.customFields} onChange={(key, v) => onChange({ customFields: { ...value.customFields, [key]: v } })} errors={errors.custom} />
      </FoldCard>

      {/* The Items go here, between Customer & transport and Notes & terms, as on the web. */}
      <FoldCard title="Items" summary={itemsSummary} open={folds.open.items} onToggle={() => folds.toggle('items')}>
        {children}
      </FoldCard>

      <NotesTermsSection
        fold={{ open: folds.open.notes, onToggle: () => folds.toggle('notes') }}
        documentType={DOCUMENT_TYPE.DELIVERY_CHALLAN}
        notes={value.notes}
        terms={value.terms}
        notesPlaceholder="Add a note for this challan"
        termsPlaceholder="Your terms and conditions"
        onChange={onChange}
      />

      {footer}

    </>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    label: { ...type.subhead, fontWeight: '600', color: c.ink },
    small: { ...type.footnote, color: c.muted },
    box: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: 48, backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline, borderRadius: 12, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
    boxText: { ...type.body, flex: 1, color: c.ink, fontWeight: '600' },
  });
