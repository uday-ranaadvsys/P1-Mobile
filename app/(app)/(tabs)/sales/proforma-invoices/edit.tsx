import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { DEDUCTION_KIND, DOCUMENT_EDIT_TEXT } from 'floman-shared/constants';
import { isDraftNumber } from 'floman-shared/documentNumber';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { isZeroRatedSupply } from 'floman-shared/gst';
import { PERMISSIONS } from 'floman-shared/permissions';
import { CONVERTIBLE_QUOTATION_STATUSES, ORDERED_SO_STATUSES, PROFORMA_STATUS } from 'floman-shared/statuses';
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
import { useSession } from '@/features/auth/session';
import { SeriesBadge } from '@/features/documents/components/SeriesBadge';
import { useCustomFieldDefs } from '@/features/documents/useCustomFieldDefs';
import { useDocumentSeries } from '@/features/documents/useDocumentSeries';
import { HeaderSection, type FormWords } from '@/features/invoices/components/HeaderSection';
import { getParty, type Party } from '@/features/parties/api';
import { createProforma, getProforma, updateProforma } from '@/features/proforma-invoices/api';
import { billedLines, buildPayload, formFromProforma, formFromQuotation, formFromSalesOrder, headerErrors, lineProblem, newHeader, newLine, priced, type FormLine, type HeaderErrors, type ProformaHeader } from '@/features/proforma-invoices/form';
import { APPROVED_PROFORMA_STATUSES, personName } from '@/features/proforma-invoices/text';
import { getQuotation } from '@/features/quotations/api';
import { ItemsSection } from '@/features/quotations/components/ItemsSection';
import { SummaryCard } from '@/features/quotations/components/SummaryCard';
import { partRatesForZeroLines } from '@/features/quotations/partRates';
import { statusLabel as quotationStatusLabel } from '@/features/quotations/text';
import { getSalesOrder } from '@/features/sales-orders/api';
import { DeductionCard, useDeductionSummary } from '@/features/tax/DeductionCard';
import { useDocumentDeductions } from '@/features/tax/useDocumentDeductions';
import { notify } from '@/lib/notify';
import { spacing, useColors, useThemed, type Colors } from '@/theme';

/** A Proforma has the TCS box only (shared/taxDeduction.ts): it shows the real total; TDS is ticked on the invoice. */
const TCS_BOX = [DEDUCTION_KIND.TCS] as const;
const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.PROFORMA_INVOICE];

/** The Invoice form's words for a Proforma (the web's PROFORMA_KIND). */
const WORDS: FormWords = {
  documentType: DOCUMENT_TYPE.PROFORMA_INVOICE,
  back: 'Proforma Invoice',
  dateLabel: 'Proforma date',
  secondDateLabel: 'Valid until',
  hasReference: false,
  sourceLabel: 'Sales Order (made from)',
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * One form for a Proforma Invoice: the Invoice's form with Proforma date / Valid until, TCS only and no reference.
 *  - New: blank, from an approved Quotation (`fromQuotation`, every line at its quoted quantity) or from an approved
 *    Sales Order (`fromSo`, every line at what is left to bill).
 *  - Edit (`id`): a Draft, a waiting or returned one, or an approved or converted one (same number; it goes for approval
 *    again). Its customer and what it was made from stay.
 *  - Duplicate (`duplicateFrom`): a copy with a new number and new dates, tied to nothing.
 */
export default function ProformaForm() {
  const { id, duplicateFrom, fromQuotation, fromSo } = useLocalSearchParams<{ id?: string; duplicateFrom?: string; fromQuotation?: string; fromSo?: string }>();
  const editing = Boolean(id);
  const duplicating = !id && Boolean(duplicateFrom);
  const fromQ = !id && !duplicateFrom && Boolean(fromQuotation);
  const fromOrder = !id && !duplicateFrom && !fromQuotation && Boolean(fromSo);
  const sourceId = id ?? duplicateFrom ?? fromQuotation ?? fromSo;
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

  const [header, setHeader] = useState<ProformaHeader>(newHeader);
  const [lines, setLines] = useState<FormLine[]>(() => [newLine()]);
  const [extraDiscount, setExtraDiscount] = useState('');
  const [isRoundOff, setIsRoundOff] = useState(true);
  const [errors, setErrors] = useState<HeaderErrors>({});
  const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  /** Made from a Quotation: its id and number (fixed once it is made). */
  const [quotation, setQuotation] = useState<{ id: string; number: string } | null>(null);
  // A new Proforma is ready at once; one to edit, copy or make from a document once it has been read.
  const [ready, setReady] = useState(!sourceId);

  const { fields } = useCustomFieldDefs(DOCUMENT_TYPE.PROFORMA_INVOICE);
  const series = useDocumentSeries(DOCUMENT_TYPE.PROFORMA_INVOICE, header.billingLocationId);
  const chosenSeries = series.data?.find((o) => o.id === header.seriesId) ?? null;
  const deductions = useDocumentDeductions({ kinds: TCS_BOX, vendorId: header.party?.id ?? null, date: header.invoiceDate || null });
  // Exactly one of the two: who may approve saves it approved, anyone else submits it for approval.
  const canApprove = can(PERMISSIONS.PROFORMA_INVOICES.APPROVE);

  // ── The Proforma being edited or copied, or the Quotation / Sales Order it is made from ──
  const kind = fromQ ? 'quotation' : fromOrder ? 'order' : 'proforma';
  const source = useQuery({
    queryKey: ['proforma-form', kind, sourceId],
    queryFn: async () => {
      const doc = fromQ ? await getQuotation(sourceId!) : fromOrder ? await getSalesOrder(sourceId!) : await getProforma(sourceId!);
      const party = doc.vendor?.id ? await getParty(doc.vendor.id).catch(() => doc.vendor as unknown as Party) : null;
      return { doc, party };
    },
    enabled: Boolean(sourceId),
    gcTime: 0,
  });
  const saved = kind === 'proforma' ? (source.data?.doc as Awaited<ReturnType<typeof getProforma>> | undefined) : undefined;
  const hydrated = useRef(false);
  useEffect(() => {
    if (!source.data || hydrated.current) return;
    hydrated.current = true;
    const { doc, party } = source.data;
    let f: { header: ProformaHeader; lines: FormLine[]; extraDiscount: string; isRoundOff: boolean };
    if (fromQ) {
      const q = doc as Awaited<ReturnType<typeof getQuotation>>;
      if (!CONVERTIBLE_QUOTATION_STATUSES.includes(q.status)) {
        Alert.alert('Not yet', `Quotation ${q.quotationNumber} can't be converted yet: it is "${quotationStatusLabel(q.status)}". It has to be approved first.`);
        router.back();
        return;
      }
      f = formFromQuotation(q, party);
      setQuotation({ id: q.id, number: q.quotationNumber });
    } else if (fromOrder) {
      const so = doc as Awaited<ReturnType<typeof getSalesOrder>>;
      if (!ORDERED_SO_STATUSES.includes(so.status)) {
        Alert.alert('Not yet', `Sales Order ${so.soNumber} is not approved yet.`);
        router.back();
        return;
      }
      f = formFromSalesOrder(so, party);
    } else {
      const p = doc as Awaited<ReturnType<typeof getProforma>>;
      if (editing && p.status === PROFORMA_STATUS.CANCELLED) {
        Alert.alert('Cancelled', `Cannot edit CANCELLED Proforma "${p.proformaNumber}". This document has been cancelled.`);
        router.back();
        return;
      }
      f = formFromProforma(p, party, duplicating);
      if (editing && p.quotation) setQuotation({ id: p.quotation.id, number: p.quotation.quotationNumber });
    }
    setHeader(f.header);
    setLines(f.lines.length ? f.lines : [newLine()]);
    setExtraDiscount(f.extraDiscount);
    setIsRoundOff(f.isRoundOff);
    deductions.loadFrom(doc as unknown as Record<string, unknown>); // its TCS comes with it
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.data]);

  // What kind of edit this is (the web's rules).
  const editingApproved = editing && Boolean(saved && APPROVED_PROFORMA_STATUSES.includes(saved.status));
  const wasApproved = editingApproved || Boolean(editing && saved?.editedAt);
  const returned = editing && saved?.status === PROFORMA_STATUS.RETURNED;
  // The customer and what it was made from are fixed once it is made; one from a document takes that document's customer.
  const customerLock = wasApproved ? DOCUMENT_EDIT_TEXT.partyLocked('Proforma', 'customer') : fromQ || fromOrder ? 'Customer is locked to the originating Sales Order' : editing ? DOCUMENT_EDIT_TEXT.partyLocked('Proforma', 'customer') : null;
  // A numbered Proforma keeps its number and series; a new one or a draft picks its series.
  const numbered = editing && Boolean(saved) && !isDraftNumber(saved!.proformaNumber);

  // A place's own series: the default one is chosen when the list arrives (or Bill from changes).
  useEffect(() => {
    if (!series.data) return;
    const chosen = series.data.find((o) => o.id === header.seriesId) ?? series.data.find((o) => o.isDefault) ?? series.data[0] ?? null;
    if ((chosen?.id ?? null) !== header.seriesId) setHeader((h) => ({ ...h, seriesId: chosen?.id ?? null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.data]);

  const exempt = isZeroRatedSupply(header.supplyType);
  const totals = documentTotalsWithDeductions(lines.filter((l) => l.selected !== false).map((l) => priced(l, exempt)), Number(extraDiscount) || 0, isRoundOff, deductions.picks, deductions.history);
  const itemsSummary = useItemsSummary(billedLines(lines).length, totals.grandTotal);
  const taxSummary = useDeductionSummary(deductions, totals.deductions);

  // ── Leaving with changes asks first (the series chosen by default is not a change) ──
  const snapshot = JSON.stringify({ header: { ...header, party: header.party?.id, seriesId: null, bankAccountId: null }, lines, extraDiscount, isRoundOff, deduction: [deductions.ticked, deductions.sectionIds] });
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
        Alert.alert('Leave without saving?', 'Your changes to this Proforma will be lost.', [
          { text: 'Keep editing', style: 'cancel' },
          { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
        ]);
      }),
    [navigation, dirty],
  );

  const change = (patch: Partial<ProformaHeader>) => {
    // Leaving SEZ with LUT: the lines at 0% take their GST rate back from the Part Master.
    if (patch.supplyType !== undefined && isZeroRatedSupply(header.supplyType) && !isZeroRatedSupply(patch.supplyType)) {
      partRatesForZeroLines(lines)
        .then((apply) => setLines((prev) => apply(prev)))
        .catch(() => notify("Could not take the GST rates from the parts. Check each line's GST before saving."));
    }
    setHeader((h) => ({ ...h, ...patch }));
    setErrors((e) => ({
      ...e,
      ...(patch.party && { party: undefined }),
      ...(patch.invoiceDate && { invoiceDate: undefined }),
      ...(patch.customFields && { custom: undefined }),
    }));
  };

  const save = useMutation({
    mutationFn: (status: string) => {
      const body = buildPayload({
        header,
        status,
        sendSeries: !numbered,
        lines,
        fields,
        extraDiscount,
        isRoundOff,
        deductions: deductions.payload(),
        quotationId: quotation?.id ?? null,
        creating: !editing,
      });
      return editing ? updateProforma(id!, body) : createProforma(body);
    },
    onSuccess: (result, status) => {
      void queryClient.invalidateQueries({ queryKey: ['proformas'] });
      void queryClient.invalidateQueries({ queryKey: ['quotation'] });
      void queryClient.invalidateQueries({ queryKey: ['sales-order'] });
      if (id) void queryClient.invalidateQueries({ queryKey: ['proforma', id] });
      const number = result.data?.proformaNumber ?? saved?.proformaNumber ?? chosenSeries?.nextNumber ?? '';
      notify(
        result.message ??
          (status === PROFORMA_STATUS.DRAFT ? `Proforma Draft "${number}" ${editing ? 'updated' : 'saved'} successfully.` : `Proforma "${number}" ${editing ? 'updated' : 'saved'} successfully!`),
      );
      leaving.current = true;
      router.back();
    },
    onError: (e) => {
      setBanner(message(e));
      form.toTop();
    },
  });

  // The web's checks, in its order; the server checks the rest.
  const submit = (status: string) => {
    const forApproval = status !== PROFORMA_STATUS.DRAFT;
    const head = headerErrors(header, fields, forApproval, 'Proforma Invoice');
    const lineFail = lineProblem(lines, forApproval, 'Proforma Invoice');
    setErrors(head);
    setProblem(null);
    setBanner(null);
    if (lineFail) setProblem(lineFail);
    const customKey = head.custom ? Object.keys(head.custom)[0] : undefined;
    const anchor = head.party ? 'party' : head.invoiceDate ? 'invoiceDate' : customKey ? `custom:${customKey}` : lineFail ? `line:${lineFail.key}` : null;
    if (anchor) {
      folds.reveal(anchor, form.scrollTo);
      return;
    }
    const noField =
      (forApproval && !editing && !header.seriesId ? 'Document numbering series is not configured for Proforma Invoices. Please configure it first.' : undefined) ?? deductions.missingMessage ?? undefined;
    if (noField) {
      folds.show('tax');
      setBanner(noField);
      form.toTop();
      return;
    }
    save.mutate(status);
  };

  const approvalStatus = canApprove ? PROFORMA_STATUS.APPROVED : PROFORMA_STATUS.PENDING_APPROVAL;
  const primaryLabel = canApprove ? 'Save & Approve' : returned ? 'Resubmit for Approval' : 'Submit for Approval';
  const pending = save.isPending ? save.variables : null;
  const returnedBy = personName(saved?.approvedBy);

  if (sourceId && source.isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (sourceId && (source.error || !source.data)) {
    return (
      <Centered>
        <ErrorText message={message(source.error ?? `${NAME} not found`)} />
        <Button title="Try again" tone="secondary" onPress={() => void source.refetch()} />
      </Centered>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <FormScrollProvider value={form.api}>
      <ScrollView ref={form.scrollRef as never} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <ScreenTitle
          back={editing ? 'Back' : fromQ ? 'Quotation' : fromOrder ? 'Sales Order' : 'Proforma Invoices'}
          title={editing ? 'Edit Proforma' : 'New Proforma'}
          right={
            <SeriesBadge
              options={series.data}
              loading={series.isLoading}
              failed={Boolean(series.error)}
              value={header.seriesId}
              onChange={(seriesId) => change({ seriesId })}
              number={editing ? saved?.proformaNumber : undefined}
              locked={numbered}
            />
          }
        />

        {returned && saved ? (
          <NoticeBanner
            tone="danger"
            title={`Returned for changes${returnedBy ? ` · by ${returnedBy}` : ''}`}
            body={`${saved.approvalRemarks ? `“${saved.approvalRemarks}”\n` : ''}Make the changes, then press ${primaryLabel}.`}
          />
        ) : null}
        {editingApproved && saved ? <NoticeBanner tone="warn" title={DOCUMENT_EDIT_TEXT.editingTitle('Proforma', saved.proformaNumber)} body={DOCUMENT_EDIT_TEXT.banner('Proforma', canApprove)} /> : null}
        {duplicating && saved ? (
          <NoticeBanner title={`Cloned from Proforma: ${saved.proformaNumber}`} body={chosenSeries ? `New draft created with sequential series: ${chosenSeries.nextNumber}` : null} />
        ) : null}
        {fromQ && quotation ? <NoticeBanner title={`Made from Quotation ${quotation.number}`} body="Every line at its quoted quantity. Change what the customer is buying now." /> : null}
        {fromOrder && header.so ? <NoticeBanner title={`Made from Sales Order ${header.so.number}`} body="Every line is offered at what is left to bill. Untick a line to leave it out." /> : null}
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
          words={WORDS}
          source={quotation?.number ?? null}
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
            tick={{ on: 'On this Proforma', off: 'Left out of this Proforma' }}
            hideTitle
          />
        </HeaderSection>
      </ScrollView>
      </FormScrollProvider>
      <View style={styles.bar}>
        {/* Edited after approval: it goes for approval again, never back to Draft. */}
        {wasApproved ? null : (
          <Button title="Save Draft" tone="secondary" style={{ flex: 1 }} onPress={() => submit(PROFORMA_STATUS.DRAFT)} busy={pending === PROFORMA_STATUS.DRAFT} disabled={save.isPending} />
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
