import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { DC_INVOICE_TEXT, DEDUCTION_KIND_ORDER, DOCUMENT_EDIT_TEXT, IDC_CONVERT_TEXT, EDIT_APPROVED_TEXT, EDIT_EXTRA_CHOICE } from 'floman-shared/constants';
import { isDraftNumber } from 'floman-shared/documentNumber';
import { DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { isZeroRatedSupply } from 'floman-shared/gst';
import { PERMISSIONS } from 'floman-shared/permissions';
import { extraReceived } from 'floman-shared/payments';
import { INVOICE_STATUS, ORDERED_SO_STATUSES } from 'floman-shared/statuses';
import { documentTotalsWithDeductions } from 'floman-shared/taxDeduction';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { Button } from '@/components/Button';
import { MultiPickSheet } from '@/components/MultiPickSheet';
import { getDeliveryChallan } from '@/features/delivery-challans/api';
import { dcBlocked, dcLineNotes, dcPickRows, getDcSources, headerWithDcs, lineFromDc, poAfterLines, type DcSource } from '@/features/invoices/dcSources';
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
import { createInvoice, getInvoice, updateInvoice } from '@/features/invoices/api';
import { asInvoice, getProforma } from '@/features/proforma-invoices/api';
import { ExtraPaidPanel } from '@/features/documents/components/ExtraPaidPanel';
import { HeaderSection } from '@/features/invoices/components/HeaderSection';
import { billedLines, buildPayload, defaultShipToId, formFromInvoice, formFromSalesOrder, headerErrors, lineProblem, newHeader, newLine, priced, type FormLine, type HeaderErrors, type InvoiceHeader } from '@/features/invoices/form';
import { money, personName } from '@/features/invoices/text';
import { idcLinesLeft, idcNotes, invoiceLineFromIdc, loadIdcForConvert, ordersOfIdcLines } from '@/features/inward-dcs/convert';
import { defaultRate, getPartMeta } from '@/features/parts/api';
import { getParty, type Party } from '@/features/parties/api';
import { ItemsSection } from '@/features/quotations/components/ItemsSection';
import { SummaryCard } from '@/features/quotations/components/SummaryCard';
import { partRatesForZeroLines } from '@/features/quotations/partRates';
import { getSalesOrder } from '@/features/sales-orders/api';
import { DeductionCard, useDeductionSummary } from '@/features/tax/DeductionCard';
import { useDocumentDeductions } from '@/features/tax/useDocumentDeductions';
import { notify } from '@/lib/notify';
import { guardOverOrder } from '@/lib/overOrder';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * One form for an Invoice, in the web's order: number and series (in the title), our places, Customer & dates (with
 * the Sales Order, PO, reference, bank account and custom fields), Items, TDS / TCS, Notes & terms, Summary.
 *  - New: nothing chosen yet. From a Sales Order (`fromSo`): its customer, terms and TCS come along, and every line is
 *    offered at what is left to bill (untick one to leave it on the order).
 *  - Edit (`id`): a Draft, a returned one, or an approved one (same number; it goes for approval again, never back to
 *    Draft; received more than it now comes to asks what happens to the extra). One made from an order also offers
 *    the order's other open lines, unticked.
 *  - Duplicate (`duplicateFrom`): a copy with a new number and new dates.
 * Billing more than the Sales Order has asks first ("Approve anyway"). Leaving with changes asks first.
 */
export default function InvoiceForm() {
  const { id, duplicateFrom, fromSo, fromProforma, proforma, fromDc, fromIdc } = useLocalSearchParams<{ id?: string; duplicateFrom?: string; fromSo?: string; fromProforma?: string; proforma?: string; fromDc?: string; fromIdc?: string }>();
  const editing = Boolean(id);
  const duplicating = !id && Boolean(duplicateFrom);
  const fromOrder = !id && !duplicateFrom && Boolean(fromSo);
  // Converting a Proforma: one made directly fills the form (`fromProforma`, its customer's PO kept); one made from a
  // Sales Order comes with `fromSo` and `proforma`. Saving marks it Converted.
  const fromProf = !id && !duplicateFrom && !fromSo && Boolean(fromProforma);
  const proformaId = !id && !duplicateFrom ? fromProforma ?? proforma ?? null : null;
  const sourceId = id ?? duplicateFrom ?? fromSo ?? fromProforma;
  const router = useRouter();
  // Only the part of the navigation object that is used (its own types do not include beforeRemove here).
  const navigation = useNavigation() as unknown as {
    addListener: (type: 'beforeRemove', listener: (e: { preventDefault: () => void; data: { action: unknown } }) => void) => () => void;
    dispatch: (action: unknown) => void;
  };
  const queryClient = useQueryClient();
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const hide = useHide();
  const { can } = useSession();
  const form = useFormScroll();
  // A new document starts at its customer; an edit starts with every section folded.
  const folds = useFolds(editing ? EDIT_FOLDS : NEW_FOLDS);

  const [header, setHeader] = useState<InvoiceHeader>(newHeader);
  const [lines, setLines] = useState<FormLine[]>(() => [newLine()]);
  const [extraDiscount, setExtraDiscount] = useState('');
  const [isRoundOff, setIsRoundOff] = useState(true);
  const [errors, setErrors] = useState<HeaderErrors>({});
  const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [extraChoice, setExtraChoice] = useState<string | null>(null);
  // "+ Multiple DC": the list is read each time it opens.
  const [dcPicker, setDcPicker] = useState<{ sources?: DcSource[] } | null>(null);
  // A new invoice is ready at once; one to edit, copy or make from an order once it has been read.
  const [ready, setReady] = useState(!sourceId && !fromDc && !fromIdc);

  const { fields } = useCustomFieldDefs(DOCUMENT_TYPE.INVOICE);
  const series = useDocumentSeries(DOCUMENT_TYPE.INVOICE, header.billingLocationId);
  const chosenSeries = series.data?.find((o) => o.id === header.seriesId) ?? null;
  const deductions = useDocumentDeductions({ kinds: DEDUCTION_KIND_ORDER, vendorId: header.party?.id ?? null, date: header.invoiceDate || null });
  // Exactly one of the two: who may approve saves it approved, anyone else submits it for approval.
  const canApprove = can(PERMISSIONS.INVOICES.APPROVE);

  // ── The invoice being edited or copied (with its order, for the order's other open lines), or the order it bills ──
  const source = useQuery({
    queryKey: ['invoice-form', fromOrder ? 'order' : fromProf ? 'proforma' : 'invoice', sourceId],
    queryFn: async () => {
      if (fromProf) {
        const p = await getProforma(sourceId!);
        const party = p.vendor?.id ? await getParty(p.vendor.id).catch(() => p.vendor as unknown as Party) : null;
        return { so: null, inv: asInvoice(p), order: null, party };
      }
      if (fromOrder) {
        const so = await getSalesOrder(sourceId!);
        const party = so.vendor?.id ? await getParty(so.vendor.id).catch(() => so.vendor as unknown as Party) : null;
        return { so, inv: null, order: null, party };
      }
      const inv = await getInvoice(sourceId!);
      // Its customer with its places (someone without Vendors: Read gets the party as the invoice has it).
      const party = inv.vendor?.id ? await getParty(inv.vendor.id).catch(() => inv.vendor as unknown as Party) : null;
      // Editing one made from an order: the order read without this invoice, for what is left on its other lines.
      const order = editing && inv.salesOrderId ? await getSalesOrder(inv.salesOrderId, inv.id).catch(() => null) : null;
      return { so: null, inv, order, party };
    },
    enabled: Boolean(sourceId),
    gcTime: 0,
  });
  const inv = source.data?.inv ?? undefined;
  const hydrated = useRef(false);
  useEffect(() => {
    if (!source.data || hydrated.current) return;
    hydrated.current = true;
    const { so, inv: saved, order, party } = source.data;
    if (so) {
      if (!ORDERED_SO_STATUSES.includes(so.status)) {
        Alert.alert('Not yet', `Sales Order ${so.soNumber} is not approved, so it can't be invoiced yet.`);
        router.back();
        return;
      }
      const f = formFromSalesOrder(so, party);
      setHeader(f.header);
      setLines(f.lines.length ? f.lines : [newLine()]);
      setExtraDiscount(f.extraDiscount);
      setIsRoundOff(f.isRoundOff);
      deductions.loadFrom(so as unknown as Record<string, unknown>); // its TCS comes with it
      setReady(true);
      return;
    }
    if (!saved) return;
    if (editing && saved.status === INVOICE_STATUS.CANCELLED) {
      Alert.alert('Cancelled', `Cannot edit CANCELLED Invoice "${saved.invoiceNumber}". This document has been cancelled.`);
      router.back();
      return;
    }
    // Made from DCs: no order lines are offered (the web's rule), and each line shows its DC again.
    const dcIds = [...new Set((saved.items ?? []).map((it) => it.dcItem?.dcId ?? it.dcItem?.deliveryChallan?.id).filter(Boolean))] as string[];
    const f = formFromInvoice(saved, party, duplicating || fromProf, dcIds.length ? null : order);
    setHeader(f.header);
    // A line made from an Inward DC line shows it again.
    setLines(
      f.lines.map((l) => {
        const item = l.idcItemId ? (saved.items ?? []).find((it) => it.idcItemId === l.idcItemId) : null;
        const link = item?.inwardLinks?.find((x) => (x.inwardDcItemId ?? x.inwardDcItem?.id) === item.idcItemId);
        const source = link?.inwardDcItem;
        return item && source?.inwardDc
          ? { ...l, ...idcNotes({ idcNumber: source.inwardDc.idcNumber, idcDate: source.inwardDc.idcDate, customerDcNumber: source.customerDcNumber, left: item.idcLeft ?? null, received: Number(source.qty), uom: source.uom ?? '' }) }
          : l;
      }),
    );
    if (editing && dcIds.length && saved.vendor?.id) {
      getDcSources(saved.vendor.id, saved.id, dcIds)
        .then((sources) =>
          setLines((prev) =>
            prev.map((l) => {
              const dc = sources.find((s) => s.lines.some((x) => x.dcItemId === l.dcItemId));
              const line = dc?.lines.find((x) => x.dcItemId === l.dcItemId);
              return dc && line ? { ...l, ...dcLineNotes(dc, line) } : l;
            }),
          ),
        )
        .catch(() => undefined);
    }
    setExtraDiscount(f.extraDiscount);
    setIsRoundOff(f.isRoundOff);
    deductions.loadFrom(saved as unknown as Record<string, unknown>); // its TDS / TCS come with it
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.data]);

  // ── Lines made from Outward DCs ──
  /** Adds the picked DCs' lines (at what is left) and fills the header from them. */
  const addDcs = (picked: DcSource[]) => {
    const kept = lines.filter((l) => l.partName.trim());
    const on = new Set(kept.map((l) => l.dcItemId).filter(Boolean));
    const added = picked.flatMap((dc) => dc.lines.filter((l) => l.left > 0 && !on.has(l.dcItemId)).map((l) => lineFromDc(dc, l)));
    const next = [...kept, ...added];
    setLines(next.length ? next : [newLine()]);
    setHeader((h) => ({ ...h, ...headerWithDcs(h, next) }));
    setDcPicker(null);
    setProblem(null);
  };
  const openDcPicker = () => {
    if (!header.party) return;
    setDcPicker({});
    getDcSources(header.party.id, id)
      .then((sources) => setDcPicker((p) => (p ? { sources } : p)))
      .catch((e) => {
        setDcPicker(null);
        Alert.alert('Could not load the DCs.', message(e));
      });
  };

  // ?fromDc=ID: the invoice starts from that Outward DC (its customer, places and lines).
  const fromDcDone = useRef(false);
  useEffect(() => {
    if (!fromDc || editing || fromDcDone.current) return;
    fromDcDone.current = true;
    (async () => {
      const dc = await getDeliveryChallan(fromDc);
      const party = await getParty(dc.vendor!.id).catch(() => dc.vendor as unknown as Party);
      const source = (await getDcSources(party.id)).find((s) => s.id === fromDc);
      if (!source) {
        Alert.alert(DC_INVOICE_TEXT.NONE);
        router.back();
        return;
      }
      const next = source.lines.filter((l) => l.left > 0).map((l) => lineFromDc(source, l));
      setLines(next);
      setHeader((h) => {
        const base = { ...h, party, supplyType: party.supplyType || h.supplyType, billingAddressId: dc.billingAddressId ?? '', billingLocationId: dc.billingLocationId ?? '', shippingLocationId: dc.shippingLocationId ?? '' };
        return { ...base, ...headerWithDcs(base, next) };
      });
      setReady(true);
    })().catch((e) => {
      Alert.alert('Could not load the DC.', message(e));
      router.back();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromDc]);

  // ?fromIdc=ID: the invoice starts from that Inward DC's lines with a Balance; the user types each quantity.
  const fromIdcDone = useRef(false);
  useEffect(() => {
    if (!fromIdc || editing || fromIdcDone.current) return;
    fromIdcDone.current = true;
    (async () => {
      const [idc, parts] = await Promise.all([loadIdcForConvert(fromIdc), getPartMeta()]);
      const party = await getParty(idc.vendorId);
      const left = idcLinesLeft(idc);
      const orders = ordersOfIdcLines(left);
      const only = orders.length === 1 ? orders[0]! : null;
      setHeader((h) => ({
        ...h,
        party,
        shipToId: defaultShipToId(party),
        supplyType: orders[0]?.supplyType || party.supplyType || h.supplyType,
        ...(only && { customerPoNumber: only.customerPoNumber ?? '', poDate: only.poDate?.slice(0, 10) ?? '' }),
      }));
      setLines(left.map((l) => invoiceLineFromIdc(l, idc, defaultRate(parts))));
      setReady(true);
    })().catch(() => {
      Alert.alert(IDC_CONVERT_TEXT.LOAD_FAILED);
      router.back();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromIdc]);

  // What kind of edit this is (the web's rules).
  const editingApproved = editing && inv?.status === INVOICE_STATUS.APPROVED;
  const wasApproved = editingApproved || Boolean(editing && inv?.editedAt);
  const returned = editing && inv?.status === INVOICE_STATUS.RETURNED;
  // An approved invoice's customer can't change; one made from a Sales Order keeps the order's (the web's words).
  const customerLock = wasApproved ? EDIT_APPROVED_TEXT.PARTY_LOCKED : lines.some((l) => l.dcItemId) ? DC_INVOICE_TEXT.CUSTOMER_LOCKED : fromOrder ? 'Customer is locked to the originating Sales Order' : null;
  // A numbered invoice keeps its number and series; a new one or a draft picks its series.
  const numbered = editing && Boolean(inv) && !isDraftNumber(inv!.invoiceNumber);

  // A place's own series: the default one is chosen when the list arrives (or Bill from changes).
  useEffect(() => {
    if (!series.data) return;
    const chosen = series.data.find((o) => o.id === header.seriesId) ?? series.data.find((o) => o.isDefault) ?? series.data[0] ?? null;
    if ((chosen?.id ?? null) !== header.seriesId) setHeader((h) => ({ ...h, seriesId: chosen?.id ?? null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.data]);

  const exempt = isZeroRatedSupply(header.supplyType);
  // An order line left unticked is not on the invoice.
  const totals = documentTotalsWithDeductions(lines.filter((l) => l.selected !== false).map((l) => priced(l, exempt)), Number(extraDiscount) || 0, isRoundOff, deductions.picks, deductions.history);
  const itemsSummary = useItemsSummary(billedLines(lines).length, totals.grandTotal);
  const taxSummary = useDeductionSummary(deductions, totals.deductions);

  // ── An approved invoice edited to less than was received: what happens to the extra (decided 2026-11-06) ──
  const receivedSoFar = wasApproved ? Math.round((Number(inv?.paidAmount || 0) + Number(inv?.tdsAmount || 0)) * 100) / 100 : 0;
  const extra = wasApproved ? extraReceived(receivedSoFar, totals.netDue) : 0;
  useEffect(() => {
    if (extra <= 0) setExtraChoice(null);
  }, [extra]);
  const amount = (v: number) => (hide.hidden ? hide.rupees(0) : money(v));

  // ── Leaving with changes asks first (the series chosen by default is not a change) ──
  // The notes under a line (read after the form opens) are not changes.
  const typed = lines.map(({ sourceNotes: _n, overNote: _o, emptyQtyNote: _e, dcRef: _d, ...l }) => l);
  const snapshot = JSON.stringify({ header: { ...header, party: header.party?.id, seriesId: null, bankAccountId: null }, lines: typed, extraDiscount, isRoundOff, deduction: [deductions.ticked, deductions.sectionIds] });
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
        Alert.alert('Leave without saving?', 'Your changes to this invoice will be lost.', [
          { text: 'Keep editing', style: 'cancel' },
          { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
        ]);
      }),
    [navigation, dirty],
  );

  const change = (patch: Partial<InvoiceHeader>) => {
    // Leaving SEZ with LUT: the lines at 0% take their GST rate back from the Part Master.
    if (patch.supplyType !== undefined && isZeroRatedSupply(header.supplyType) && !isZeroRatedSupply(patch.supplyType)) {
      partRatesForZeroLines(lines)
        .then((apply) => setLines((prev) => apply(prev)))
        .catch(() => notify("Could not take the GST rates from the parts. Check each line's GST before saving."));
    }
    setHeader((h) => ({ ...h, ...patch }));
    // A field you have changed is no longer marked.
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
        extraChoice: extra > 0 ? extraChoice : null,
        proformaInvoiceId: proformaId,
      });
      // More than ordered on a Sales Order line: asked first ("Approve anyway"); "Go back" saves nothing.
      return guardOverOrder((confirmOverOrder) => {
        const sent = confirmOverOrder ? { ...body, confirmOverOrder } : body;
        return editing ? updateInvoice(id!, sent) : createInvoice(sent);
      });
    },
    onSuccess: (result, status) => {
      // "Go back" on the over-order question: nothing was saved.
      if (!result) return;
      void queryClient.invalidateQueries({ queryKey: ['invoices'] });
      // What it bills on its Sales Order, and the customer's ledger, change with it.
      void queryClient.invalidateQueries({ queryKey: ['sales-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['sales-order'] });
      void queryClient.invalidateQueries({ queryKey: ['ledger'] });
      if (id) void queryClient.invalidateQueries({ queryKey: ['invoice', id] });
      const number = result.data?.invoiceNumber ?? inv?.invoiceNumber ?? chosenSeries?.nextNumber ?? '';
      notify(
        result.message ??
          (status === INVOICE_STATUS.DRAFT
            ? `Invoice Draft "${number}" ${editing ? 'updated' : 'saved'} successfully.`
            : `Invoice "${number}" ${editing ? 'updated' : 'saved'} successfully!`),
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
    // Received more than the corrected invoice: the choice above the save bar comes first.
    if (extra > 0 && (!extraChoice || extraChoice === EDIT_EXTRA_CHOICE.CREDIT_NOTE)) {
      setBanner(EDIT_APPROVED_TEXT.CHOOSE_FIRST);
      form.toTop();
      return;
    }
    const forApproval = status !== INVOICE_STATUS.DRAFT;
    const head = headerErrors(header, fields, forApproval);
    const lineFail = lineProblem(lines, forApproval);
    setErrors(head);
    setProblem(null);
    setBanner(null);
    // A mistake in a field is shown at that field (the screen scrolls to it); only what has no field of its own goes in the banner.
    if (lineFail) setProblem(lineFail);
    // DCs going to different places: the Ship To is the user's to pick.
    if (!header.shipToId) {
      folds.show('vendor');
      setBanner(DC_INVOICE_TEXT.PICK_SHIP_TO);
      form.toTop();
      return;
    }
    const customKey = head.custom ? Object.keys(head.custom)[0] : undefined;
    const anchor = head.party ? 'party' : head.invoiceDate ? 'invoiceDate' : customKey ? `custom:${customKey}` : lineFail ? `line:${lineFail.key}` : null;
    if (anchor) {
      folds.reveal(anchor, form.scrollTo);
      return;
    }
    const noField =
      (forApproval && !editing && !header.seriesId ? 'Document numbering series is not configured for Invoices. Please configure it first.' : undefined) ?? deductions.missingMessage ?? undefined;
    if (noField) {
      folds.show('tax');
      setBanner(noField);
      form.toTop();
      return;
    }
    save.mutate(status);
  };

  const approvalStatus = canApprove ? INVOICE_STATUS.APPROVED : INVOICE_STATUS.PENDING_APPROVAL;
  const primaryLabel = canApprove ? 'Save & Approve' : returned ? 'Resubmit for Approval' : 'Submit for Approval';
  const pending = save.isPending ? save.variables : null;
  const returnedBy = personName(inv?.approvedBy);

  if (sourceId && source.isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (sourceId && (source.error || !source.data)) {
    return (
      <Centered>
        <ErrorText message={message(source.error ?? `${fromOrder ? 'Sales Order' : 'Invoice'} not found`)} />
        <Button title="Try again" tone="secondary" onPress={() => void source.refetch()} />
      </Centered>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <FormScrollProvider value={form.api}>
      <ScrollView ref={form.scrollRef as never} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <ScreenTitle
          back={editing ? 'Back' : fromOrder ? 'Sales Order' : 'Invoices'}
          title={editing ? 'Edit Invoice' : 'New Invoice'}
          right={
            <SeriesBadge
              options={series.data}
              loading={series.isLoading}
              failed={Boolean(series.error)}
              value={header.seriesId}
              onChange={(seriesId) => change({ seriesId })}
              number={editing ? inv?.invoiceNumber : undefined}
              locked={numbered}
            />
          }
        />

        {returned && inv ? (
          <NoticeBanner
            tone="danger"
            title={`Returned for changes${returnedBy ? ` · by ${returnedBy}` : ''}`}
            body={`${inv.approvalRemarks ? `“${inv.approvalRemarks}”\n` : ''}Make the changes, then press ${primaryLabel}.`}
          />
        ) : null}
        {editingApproved && inv ? <NoticeBanner tone="warn" title={DOCUMENT_EDIT_TEXT.editingTitle('Invoice', inv.invoiceNumber)} body={EDIT_APPROVED_TEXT.banner(canApprove)} /> : null}
        {duplicating && inv ? (
          <NoticeBanner title={`Cloned from Invoice: ${inv.invoiceNumber}`} body={chosenSeries ? `New draft created with sequential series: ${chosenSeries.nextNumber}` : null} />
        ) : null}
        {fromOrder && header.so ? (
          <NoticeBanner title={`Made from Sales Order ${header.so.number}`} body="Every line is offered at what is left to bill. Untick a line to leave it on the order, or change its quantity." />
        ) : null}
        {proformaId ? <NoticeBanner title={`Converting Proforma${fromProf && inv ? ` ${inv.invoiceNumber}` : ''}`} body="Once you save, the Proforma shows as Converted." /> : null}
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
          footer={
            <SummaryCard totals={totals} exempt={exempt} extraDiscount={extraDiscount} onExtraDiscount={setExtraDiscount} isRoundOff={isRoundOff} onRoundOff={setIsRoundOff} />
          }
        >
          <ItemsSection
            lines={lines}
            onChange={(next) => {
              setHeader((h) => ({ ...h, ...poAfterLines(h, lines, next) }));
              setLines(next);
              setProblem(null);
            }}
            supplyType={header.supplyType}
            problem={problem}
            back="Invoice"
            tick={{ on: 'Billed on this invoice', off: 'Not billed now (stays open on the order)' }}
            hideTitle
          />
          {/* "+ Multiple DC": not on an approved invoice, nor on one made from a Sales Order. */}
          {!wasApproved && !header.so ? (
            <View style={{ gap: spacing.xs, marginTop: spacing.md }}>
              <Button title={`+ ${DC_INVOICE_TEXT.FROM_DC}`} tone="secondary" disabled={!header.party} onPress={openDcPicker} />
              {!header.party ? <Text style={{ ...type.footnote, color: colors.muted }}>{DC_INVOICE_TEXT.PICK_CUSTOMER_FIRST}</Text> : null}
            </View>
          ) : null}
        </HeaderSection>

        {extra > 0 ? (
          <ExtraPaidPanel
            text={EDIT_APPROVED_TEXT}
            noteChoice={EDIT_EXTRA_CHOICE.CREDIT_NOTE}
            // Nothing here is saved: the Credit Note form opens on this invoice.
            onOpenNote={() => {
              leaving.current = true;
              router.replace({ pathname: '/sales/credit-notes/edit', params: { sourceId: id! } });
            }}
            received={amount(receivedSoFar)}
            total={amount(totals.netDue)}
            extra={extra}
            format={amount}
            payments={inv?.receivedPayments ?? []}
            value={extraChoice}
            onChange={setExtraChoice}
          />
        ) : null}
      </ScrollView>
      </FormScrollProvider>
      <MultiPickSheet
        visible={dcPicker !== null}
        title={DC_INVOICE_TEXT.PICKER_TITLE}
        description={DC_INVOICE_TEXT.PICKER_DESCRIPTION}
        rows={dcPicker?.sources ? dcPickRows(dcPicker.sources, header.billingAddressId, lines) : undefined}
        blockedFor={dcPicker?.sources ? dcBlocked(dcPicker.sources, lines) : undefined}
        searchPlaceholder={DC_INVOICE_TEXT.SEARCH}
        emptyText={DC_INVOICE_TEXT.NONE}
        noMatchText={DC_INVOICE_TEXT.NO_MATCH}
        addText={DC_INVOICE_TEXT.ADD}
        onAdd={(ids) => addDcs((dcPicker?.sources ?? []).filter((d) => ids.includes(d.id)))}
        onClose={() => setDcPicker(null)}
      />
      <View style={styles.bar}>
        {/* Edited after approval: it goes for approval again, never back to Draft. */}
        {wasApproved ? null : (
          <Button title="Save Draft" tone="secondary" style={{ flex: 1 }} onPress={() => submit(INVOICE_STATUS.DRAFT)} busy={pending === INVOICE_STATUS.DRAFT} disabled={save.isPending} />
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
