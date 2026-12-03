import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { DEDUCTION_KIND, DOCUMENT_EDIT_TEXT, IDC_CONVERT_TEXT, SYSTEM_DEFAULTS } from 'floman-shared/constants';
import { isDraftNumber } from 'floman-shared/documentNumber';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { isZeroRatedSupply } from 'floman-shared/gst';
import { PERMISSIONS } from 'floman-shared/permissions';
import { CONVERTIBLE_QUOTATION_STATUSES, ORDERED_SO_STATUSES, SO_STATUS } from 'floman-shared/statuses';
import { documentTotalsWithDeductions } from 'floman-shared/taxDeduction';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { ErrorBanner, NoticeBanner } from '@/components/FormParts';
import { EDIT_FOLDS, NEW_FOLDS, useFolds, useItemsSummary } from '@/components/FoldCard';
import { FormScrollProvider, useFormScroll } from '@/components/FormScroll';
import { Centered } from '@/components/Screen';
import { ScreenTitle } from '@/components/ScreenTitle';
import { ErrorText } from '@/components/Text';
import { SeriesBadge } from '@/features/documents/components/SeriesBadge';
import { useCustomFieldDefs } from '@/features/documents/useCustomFieldDefs';
import { useDocumentSeries } from '@/features/documents/useDocumentSeries';
import { useSession } from '@/features/auth/session';
import { loadIdcForConvert, soLineFromIdc } from '@/features/inward-dcs/convert';
import { defaultRate, getPartMeta } from '@/features/parts/api';
import { PRIMARY } from '@/features/parties/places';
import { getParty, type Party } from '@/features/parties/api';
import { getQuotation } from '@/features/quotations/api';
import { ItemsSection } from '@/features/quotations/components/ItemsSection';
import { SummaryCard } from '@/features/quotations/components/SummaryCard';
import { partRatesForZeroLines } from '@/features/quotations/partRates';
import { statusLabel as quotationStatusLabel } from '@/features/quotations/text';
import { DeductionCard, useDeductionSummary } from '@/features/tax/DeductionCard';
import { useDocumentDeductions } from '@/features/tax/useDocumentDeductions';
import { checkCustomerPo, createSalesOrder, getSalesOrder, updateSalesOrder } from '@/features/sales-orders/api';
import { HeaderSection } from '@/features/sales-orders/components/HeaderSection';
import { getProforma } from '@/features/proforma-invoices/api';
import { buildPayload, formFromProforma, formFromQuotation, formFromSalesOrder, headerErrors, lineProblem, newHeader, newLine, priced, type FormLine, type HeaderErrors, type SalesOrderHeader } from '@/features/sales-orders/form';
import { personName } from '@/features/sales-orders/text';
import { liveMadeFrom } from '@/features/sales-orders/useSalesOrderActions';
import { notify } from '@/lib/notify';
import { guardIdcLink } from '@/lib/overOrder';
import { spacing, useColors, useThemed, type Colors } from '@/theme';

/** A Sales Order has the TCS box only (shared/taxDeduction.ts). */
const TCS_BOX = [DEDUCTION_KIND.TCS] as const;

const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.SALES_ORDER];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * One form for a Sales Order, in the web's order: number and series (in the title), our places, Customer & dates (with
 * the Customer PO and the custom fields), Items, TCS, Notes & terms, Summary.
 *  - New: nothing chosen yet. From a Quotation (`fromQuotation`): its customer, lines and terms come along, each line
 *    ticked at what is left on it; untick a line to leave it on the Quotation, or lower the quantity to take part of it.
 *  - Edit (`id`): a Draft, a returned one, or an approved one (same number; it goes for approval again, never back to
 *    Draft). Once Invoices, Outward DCs or Proformas are made from it, or it came from a Quotation, its customer stays.
 *  - Duplicate (`duplicateFrom`): a copy of an approved one, with a new number and new dates.
 * Save Draft, and Save & Approve (for someone who may approve) or Submit / Resubmit for Approval. Leaving with
 * changes asks first.
 */
export default function SalesOrderForm() {
  const { id, duplicateFrom, fromQuotation, fromProforma, proforma, fromIdc } = useLocalSearchParams<{ id?: string; duplicateFrom?: string; fromQuotation?: string; fromProforma?: string; proforma?: string; fromIdc?: string }>();
  const editing = Boolean(id);
  const duplicating = !id && Boolean(duplicateFrom);
  const converting = !id && !duplicateFrom && Boolean(fromQuotation);
  // Converting a Proforma: one made directly fills the form (`fromProforma`); one made from a Quotation comes with
  // `fromQuotation` and `proforma`. Saving marks it Converted.
  const fromProf = !id && !duplicateFrom && !fromQuotation && Boolean(fromProforma);
  const proformaId = !id && !duplicateFrom ? fromProforma ?? proforma ?? null : null;
  const sourceId = id ?? duplicateFrom ?? fromQuotation ?? fromProforma;
  const router = useRouter();
  // Only the part of the navigation object that is used (its own types do not include beforeRemove here).
  const navigation = useNavigation() as unknown as {
    addListener: (type: 'beforeRemove', listener: (e: { preventDefault: () => void; data: { action: unknown } }) => void) => () => void;
    dispatch: (action: unknown) => void;
  };
  const queryClient = useQueryClient();
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const { can } = useSession();
  const form = useFormScroll();
  // A new document starts at its customer; an edit starts with every section folded.
  const folds = useFolds(editing ? EDIT_FOLDS : NEW_FOLDS);

  const [header, setHeader] = useState<SalesOrderHeader>(newHeader);
  const [lines, setLines] = useState<FormLine[]>(() => [newLine()]);
  const [extraDiscount, setExtraDiscount] = useState('');
  const [isRoundOff, setIsRoundOff] = useState(true);
  const [errors, setErrors] = useState<HeaderErrors>({});
  const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [poClash, setPoClash] = useState<string | null>(null);
  /** From a Quotation: its number and how many of its lines are not offered (already ordered or rejected). */
  /** Converting a Proforma made directly: its number, for the banner. */
  const [proformaNumber, setProformaNumber] = useState<string | null>(null);
  const [madeFromQuotation, setMadeFromQuotation] = useState<{ number: string; skipped: number } | null>(null);
  // A new order is ready at once; one to edit, copy or convert once it has been read.
  const [ready, setReady] = useState(!sourceId && !fromIdc);

  const { fields } = useCustomFieldDefs(DOCUMENT_TYPE.SALES_ORDER);
  const series = useDocumentSeries(DOCUMENT_TYPE.SALES_ORDER, header.billingLocationId);
  const chosenSeries = series.data?.find((o) => o.id === header.seriesId) ?? null;
  const deductions = useDocumentDeductions({ kinds: TCS_BOX, vendorId: header.party?.id ?? null, date: header.orderDate || null });
  // Exactly one of the two: who may approve saves it approved, anyone else submits it for approval.
  const canApprove = can(PERMISSIONS.SALES_ORDERS.APPROVE);

  // ── The order being edited or copied, or the Quotation it is made from ──
  const source = useQuery({
    queryKey: ['sales-order-form', converting ? 'quotation' : fromProf ? 'proforma' : 'order', sourceId],
    queryFn: async () => {
      const doc = converting ? await getQuotation(sourceId!) : fromProf ? await getProforma(sourceId!) : await getSalesOrder(sourceId!);
      // Its customer with its places (someone without Vendors: Read gets the party as the document has it).
      const party = doc.vendor?.id ? await getParty(doc.vendor.id).catch(() => doc.vendor as unknown as Party) : null;
      return { doc, party };
    },
    enabled: Boolean(sourceId),
    gcTime: 0,
  });
  const so = converting || fromProf ? undefined : (source.data?.doc as Awaited<ReturnType<typeof getSalesOrder>> | undefined);
  const hydrated = useRef(false);
  useEffect(() => {
    if (!source.data || hydrated.current) return;
    hydrated.current = true;
    const { doc, party } = source.data;
    if (converting) {
      const q = doc as Awaited<ReturnType<typeof getQuotation>>;
      if (!CONVERTIBLE_QUOTATION_STATUSES.includes(q.status)) {
        Alert.alert('Not yet', `Quotation ${q.quotationNumber} can't be converted yet: it is "${quotationStatusLabel(q.status)}". It has to be approved first.`);
        router.back();
        return;
      }
      const f = formFromQuotation(q, party);
      if (f.lines.length === 0) {
        Alert.alert('Nothing left', `All line items in Quotation ${q.quotationNumber} have already been fully converted into previous Sales Orders.`);
        router.back();
        return;
      }
      setHeader(f.header);
      setLines(f.lines);
      setExtraDiscount(f.extraDiscount);
      setIsRoundOff(f.isRoundOff);
      setMadeFromQuotation({ number: q.quotationNumber, skipped: f.skipped });
      deductions.loadFrom(q as unknown as Record<string, unknown>); // its TCS comes with it
      setReady(true);
      return;
    }
    if (fromProf) {
      const p = doc as Awaited<ReturnType<typeof getProforma>>;
      const f = formFromProforma(p, party);
      setHeader(f.header);
      setLines(f.lines);
      setExtraDiscount(f.extraDiscount);
      setIsRoundOff(f.isRoundOff);
      setProformaNumber(p.proformaNumber);
      deductions.loadFrom(p as unknown as Record<string, unknown>); // its TCS comes with it
      setReady(true);
      return;
    }
    const saved = doc as Awaited<ReturnType<typeof getSalesOrder>>;
    if (duplicating && saved.status === SO_STATUS.DRAFT) {
      Alert.alert('Draft Sales Orders cannot be duplicated', 'Only finalized or approved Sales Orders can be duplicated.');
      router.back();
      return;
    }
    if (editing && saved.status === SO_STATUS.CANCELLED) {
      Alert.alert('Cancelled', `Cannot edit CANCELLED Sales Order "${saved.soNumber}". This document has been cancelled.`);
      router.back();
      return;
    }
    const f = formFromSalesOrder(saved, party, duplicating);
    setHeader(f.header);
    setLines(f.lines);
    setExtraDiscount(f.extraDiscount);
    setIsRoundOff(f.isRoundOff);
    deductions.loadFrom(saved as unknown as Record<string, unknown>); // its TCS comes with it
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.data]);

  // ?fromIdc=ID: the order starts from that Inward DC (customer, project, every line).
  const [madeFromIdc, setMadeFromIdc] = useState<string | null>(null);
  const idcDone = useRef(false);
  useEffect(() => {
    if (!fromIdc || editing || idcDone.current) return;
    idcDone.current = true;
    (async () => {
      const [idc, parts] = await Promise.all([loadIdcForConvert(fromIdc), getPartMeta()]);
      const party = await getParty(idc.vendorId);
      setHeader((h) => ({ ...h, party, supplyType: party.supplyType || h.supplyType, shipToId: PRIMARY, projectName: idc.projectName ?? '', projectCode: idc.projectCode ?? '', clientName: idc.clientName ?? '' }));
      setLines((idc.items ?? []).map((l) => soLineFromIdc(l, idc, defaultRate(parts))));
      setMadeFromIdc(idc.idcNumber);
      setReady(true);
    })().catch(() => {
      Alert.alert(IDC_CONVERT_TEXT.LOAD_FAILED);
      router.back();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromIdc]);

  // What kind of edit this is (the web's rules).
  const editingApproved = editing && Boolean(so && ORDERED_SO_STATUSES.includes(so.status));
  const wasApproved = editingApproved || Boolean(editing && so?.editedAt);
  const returned = editing && so?.status === SO_STATUS.RETURNED;
  const madeFrom = editing && so ? liveMadeFrom(so) : [];
  // The customer stays when documents were made from the order, or it came from a Quotation / Proforma.
  const customerLock = converting || fromProf || (editing && Boolean(so?.quotationId || so?.proformaInvoiceId))
    ? DOCUMENT_EDIT_TEXT.CUSTOMER_FROM_SOURCE
    : madeFrom.length
      ? DOCUMENT_EDIT_TEXT.partyLockedBy('customer', madeFrom)
      : null;
  // A numbered order keeps its number and series; a new one or a draft picks its series.
  const numbered = editing && Boolean(so) && !isDraftNumber(so!.soNumber);

  // A place's own series: the default one is chosen when the list arrives (or Bill from changes).
  useEffect(() => {
    if (!series.data) return;
    const chosen = series.data.find((o) => o.id === header.seriesId) ?? series.data.find((o) => o.isDefault) ?? series.data[0] ?? null;
    if ((chosen?.id ?? null) !== header.seriesId) setHeader((h) => ({ ...h, seriesId: chosen?.id ?? null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.data]);

  // A line left out of the order (unticked Quotation line) is not in the totals.
  const taken = lines.filter((l) => l.selected !== false);
  const exempt = isZeroRatedSupply(header.supplyType);
  const totals = documentTotalsWithDeductions(taken.map((l) => priced(l, exempt)), Number(extraDiscount) || 0, isRoundOff, deductions.picks, deductions.history);
  const itemsSummary = useItemsSummary(taken.filter((l) => l.partName.trim()).length, totals.grandTotal);
  const taxSummary = useDeductionSummary(deductions, totals.deductions);

  // ── The customer's PO: is its number already on another order that financial year? ──
  const checkPo = () => {
    const { party, customerPoNumber, poDate } = header;
    if (!party || !customerPoNumber.trim() || !poDate) {
      setPoClash(null);
      return;
    }
    checkCustomerPo({ vendorId: party.id, customerPoNumber: customerPoNumber.trim(), poDate, excludeId: id })
      .then(setPoClash)
      .catch(() => undefined);
  };
  useEffect(() => {
    if (ready) checkPo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [header.party?.id, header.poDate, ready]);

  // ── Leaving with changes asks first (the series chosen by default is not a change) ──
  const snapshot = JSON.stringify({ header: { ...header, party: header.party?.id, seriesId: null }, lines, extraDiscount, isRoundOff, deduction: [deductions.ticked, deductions.sectionIds] });
  const baseline = useRef<string | null>(null);
  const leaving = useRef(false);
  useEffect(() => {
    if (ready && baseline.current === null) baseline.current = snapshot;
  });
  const dirty = baseline.current !== null && baseline.current !== snapshot;
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (!dirty || leaving.current) return;
        e.preventDefault();
        Alert.alert('Leave without saving?', 'Your changes to this sales order will be lost.', [
          { text: 'Keep editing', style: 'cancel' },
          { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
        ]);
      }),
    [navigation, dirty],
  );

  const change = (patch: Partial<SalesOrderHeader>) => {
    // Leaving SEZ with LUT: the lines at 0% take their GST rate back from the Part Master.
    if (patch.supplyType !== undefined && isZeroRatedSupply(header.supplyType) && !isZeroRatedSupply(patch.supplyType)) {
      partRatesForZeroLines(lines)
        .then((apply) => setLines((prev) => apply(prev)))
        .catch(() => notify("Could not take the GST rates from the parts. Check each line's GST before saving."));
    }
    setHeader((h) => ({ ...h, ...patch }));
    if (patch.customerPoNumber !== undefined) setPoClash(null);
    // A field you have changed is no longer marked.
    setErrors((e) => ({
      ...e,
      ...(patch.party && { party: undefined }),
      ...(patch.orderDate && { orderDate: undefined }),
      ...(patch.customerPoNumber && { customerPoNumber: undefined }),
      ...(patch.poDate && { poDate: undefined }),
      ...(patch.customFields && { custom: undefined }),
    }));
  };

  const save = useMutation({
    mutationFn: (status: string) => {
      const body = buildPayload({
        header,
        status,
        number: editing ? so?.soNumber : chosenSeries?.nextNumber,
        sendSeries: !numbered,
        lines,
        fields,
        extraDiscount,
        isRoundOff,
        deductions: deductions.payload(),
        fallbackUom: SYSTEM_DEFAULTS.DEFAULT_UOM,
        quotationId: converting ? fromQuotation : undefined,
        proformaInvoiceId: proformaId,
      });
      // Made from an Inward DC that can no longer link: asked first.
      return guardIdcLink((confirmIdcSkip) => {
        const sent = confirmIdcSkip ? { ...body, confirmIdcSkip } : body;
        return editing ? updateSalesOrder(id!, sent) : createSalesOrder(sent);
      });
    },
    onSuccess: (saved, status) => {
      if (!saved) return; // "Go back": nothing was saved
      void queryClient.invalidateQueries({ queryKey: ['sales-orders'] });
      // The Quotation it was made from has new quantities and a new status.
      void queryClient.invalidateQueries({ queryKey: ['quotations'] });
      void queryClient.invalidateQueries({ queryKey: ['quotation'] });
      if (id) void queryClient.invalidateQueries({ queryKey: ['sales-order', id] });
      const number = saved?.soNumber ?? so?.soNumber ?? chosenSeries?.nextNumber ?? '';
      notify(
        status === SO_STATUS.DRAFT
          ? `Sales Order Draft "${number}" ${editing ? 'updated' : 'saved'} successfully.`
          : editing
            ? `Sales Order "${number}" updated successfully!`
            : `Sales Order "${number}" confirmed & created successfully!`,
      );
      leaving.current = true;
      router.back();
    },
    onError: (e) => {
      setBanner(message(e));
      form.toTop();
    },
  });

  // The web's checks, in its order; the server checks the rest (a number already used, a customer made inactive).
  const submit = (status: string) => {
    const forApproval = status !== SO_STATUS.DRAFT;
    const head = headerErrors(header, fields, forApproval);
    const lineFail = lineProblem(lines, forApproval);
    setErrors(head);
    setProblem(null);
    setBanner(null);
    // A mistake in a field is shown at that field (the screen scrolls to it); only what has no field of its own goes in the banner.
    if (lineFail) setProblem(lineFail);
    const customKey = head.custom ? Object.keys(head.custom)[0] : undefined;
    const anchor = head.party
      ? 'party'
      : head.orderDate
        ? 'orderDate'
        : head.customerPoNumber
          ? 'customerPoNumber'
          : head.poDate
            ? 'poDate'
            : customKey
              ? `custom:${customKey}`
              : lineFail
                ? `line:${lineFail.key}`
                : null;
    if (anchor) {
      folds.reveal(anchor, form.scrollTo);
      return;
    }
    if (poClash) {
      folds.show('vendor');
      setBanner(poClash);
      form.toTop();
      return;
    }
    const noField =
      (!editing && !header.seriesId ? 'Document numbering series is not configured for Sales Orders. Please configure it first.' : undefined) ?? deductions.missingMessage ?? undefined;
    if (noField) {
      folds.show('tax');
      setBanner(noField);
      form.toTop();
      return;
    }
    save.mutate(status);
  };

  const approvalStatus = canApprove ? SO_STATUS.APPROVED : SO_STATUS.PENDING_APPROVAL;
  const primaryLabel = canApprove ? 'Save & Approve' : returned ? 'Resubmit for Approval' : 'Submit for Approval';
  const pending = save.isPending ? save.variables : null;
  const returnedBy = personName(so?.approvedBy);

  if (sourceId && source.isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (sourceId && (source.error || !source.data)) {
    return (
      <Centered>
        <ErrorText message={message(source.error ?? `${converting ? 'Quotation' : NAME} not found`)} />
        <Button title="Try again" tone="secondary" onPress={() => void source.refetch()} />
      </Centered>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <FormScrollProvider value={form.api}>
      <ScrollView ref={form.scrollRef as never} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <ScreenTitle
          back={editing ? 'Back' : converting ? 'Quotation' : 'Sales Orders'}
          title={editing ? `Edit ${NAME}` : `New ${NAME}`}
          right={
            <SeriesBadge
              options={series.data}
              loading={series.isLoading}
              failed={Boolean(series.error)}
              value={header.seriesId}
              onChange={(seriesId) => change({ seriesId })}
              number={editing ? so?.soNumber : undefined}
              locked={numbered}
            />
          }
        />

        {returned && so ? (
          <NoticeBanner
            tone="danger"
            title={`Returned for changes${returnedBy ? ` · by ${returnedBy}` : ''}`}
            body={`${so.approvalRemarks ? `“${so.approvalRemarks}”\n` : ''}Make the changes (see the remarks on the lines too), then press ${primaryLabel}.`}
          />
        ) : null}
        {editingApproved && so ? <NoticeBanner tone="warn" title={DOCUMENT_EDIT_TEXT.editingTitle(NAME, so.soNumber)} body={DOCUMENT_EDIT_TEXT.banner('Sales Order', canApprove)} /> : null}
        {duplicating && so ? (
          <NoticeBanner title={`Cloned from ${NAME}: ${so.soNumber}`} body={chosenSeries ? `New draft created with sequential series: ${chosenSeries.nextNumber}` : null} />
        ) : null}
        {madeFromQuotation ? (
          <NoticeBanner
            title={`Made from Quotation ${madeFromQuotation.number}`}
            body={`${lines.length} ${lines.length === 1 ? 'line' : 'lines'} with quantity left ${lines.length === 1 ? 'is' : 'are'} ticked. Untick a line to leave it on the Quotation, or lower its quantity to order part of it.${madeFromQuotation.skipped ? ` ${madeFromQuotation.skipped} already ordered or rejected: not shown.` : ''}`}
          />
        ) : null}
        {proformaId ? <NoticeBanner title={`Converting Proforma${proformaNumber ? ` ${proformaNumber}` : ''}`} body="Once you save, the Proforma shows as Converted." /> : null}
        {madeFromIdc ? <NoticeBanner title={IDC_CONVERT_TEXT.loadedSo(madeFromIdc)} /> : null}
        <ErrorBanner message={banner} />

        <HeaderSection
          value={header}
          onChange={change}
          errors={errors}
          folds={folds}
          itemsSummary={itemsSummary}
          taxCard={<DeductionCard embedded deductions={deductions} values={totals.values} amounts={totals.deductions} />}
          taxSummary={taxSummary}
          customerLock={customerLock}
          billingLocked={numbered}
          poClash={poClash}
          onPoBlur={checkPo}
          footer={
            <SummaryCard totals={totals} exempt={exempt} extraDiscount={extraDiscount} onExtraDiscount={setExtraDiscount} isRoundOff={isRoundOff} onRoundOff={setIsRoundOff} />
          }
        >
          <ItemsSection
            lines={lines}
            onChange={(next) => {
              setLines(next);
              setProblem(null);
            }}
            supplyType={header.supplyType}
            problem={problem}
            back={NAME}
            tick={{ on: 'Taken from the Quotation', off: 'Left out (stays open on the Quotation)' }}
            declinable={converting}
            hideTitle
          />
        </HeaderSection>
      </ScrollView>
      </FormScrollProvider>
      <View style={styles.bar}>
        {/* Edited after approval: it goes for approval again, never back to Draft. */}
        {wasApproved ? null : (
          <Button title="Save Draft" tone="secondary" style={{ flex: 1 }} onPress={() => submit(SO_STATUS.DRAFT)} busy={pending === SO_STATUS.DRAFT} disabled={save.isPending} />
        )}
        <Button title={primaryLabel} style={{ flex: 1 }} onPress={() => submit(approvalStatus)} busy={pending === approvalStatus} disabled={save.isPending} />
      </View>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    page: { padding: spacing.md, gap: spacing.lg, paddingBottom: spacing.lg * 2 },
    bar: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.outline },
  });
