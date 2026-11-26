import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { DC_TYPE, DOCUMENT_EDIT_TEXT, QUANTITY_TEXT } from 'floman-shared/constants';
import { isDraftNumber } from 'floman-shared/documentNumber';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { DC_STATUS, ORDERED_SO_STATUSES } from 'floman-shared/statuses';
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
import { createDeliveryChallan, getDeliveryChallan, updateDeliveryChallan } from '@/features/delivery-challans/api';
import { DcItemsSection } from '@/features/delivery-challans/components/DcItemsSection';
import { HeaderSection } from '@/features/delivery-challans/components/HeaderSection';
import { buildPayload, formFromChallan, headerErrors, headerFromSalesOrder, lineAmount, lineProblem, linesFromSalesOrder, newHeader, newLine, usedLines, type DcHeader, type DcLine, type HeaderErrors } from '@/features/delivery-challans/form';
import { EDITABLE_AFTER_SENT, personName } from '@/features/delivery-challans/text';
import { SeriesBadge } from '@/features/documents/components/SeriesBadge';
import { useCustomFieldDefs } from '@/features/documents/useCustomFieldDefs';
import { useDocumentSeries } from '@/features/documents/useDocumentSeries';
import { getParty, type Party } from '@/features/parties/api';
import { getSalesOrder } from '@/features/sales-orders/api';
import { guardOverOrder } from '@/lib/overOrder';
import { notify } from '@/lib/notify';
import { spacing, useColors, useThemed, type Colors } from '@/theme';

const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.DELIVERY_CHALLAN];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * One form for an Outward DC, in the web's order: number and series (in the title), our places, Customer & transport
 * (Returnable or Non-returnable, the Sales Order it is made from, the customer's PO, vehicle and the rest), Items,
 * Notes & terms.
 *  - New: nothing chosen yet. From a Sales Order (`fromSo`, or picked in the form): its customer, places, PO and lines
 *    come along, each line at what is left to dispatch.
 *  - Edit (`id`): a Draft, or a sent one (same number; its edit goes for approval, or is saved approved by someone who
 *    may approve; never back to Draft).
 *  - Duplicate (`duplicateFrom`): a copy with a new number and date.
 * Save Draft and Create Outward DC. Sending more than the Sales Order has asks first. Leaving with changes asks first.
 */
export default function DeliveryChallanForm() {
  const { id, duplicateFrom, fromSo } = useLocalSearchParams<{ id?: string; duplicateFrom?: string; fromSo?: string }>();
  const editing = Boolean(id);
  const duplicating = !id && Boolean(duplicateFrom);
  const fromOrder = !id && !duplicateFrom && Boolean(fromSo);
  const sourceId = id ?? duplicateFrom ?? fromSo;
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

  const [header, setHeader] = useState<DcHeader>(newHeader);
  const [lines, setLines] = useState<DcLine[]>(() => [newLine()]);
  const [errors, setErrors] = useState<HeaderErrors>({});
  const [problem, setProblem] = useState<{ key: string; message: string } | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [loadingSo, setLoadingSo] = useState(false);
  // A new challan is ready at once; one to edit, copy or make from an order once it has been read.
  const [ready, setReady] = useState(!sourceId);

  const { fields } = useCustomFieldDefs(DOCUMENT_TYPE.DELIVERY_CHALLAN);
  const series = useDocumentSeries(DOCUMENT_TYPE.DELIVERY_CHALLAN, header.billingLocationId);
  const chosenSeries = series.data?.find((o) => o.id === header.seriesId) ?? null;
  // A sent challan's edit goes for approval; someone who may approve saves it approved.
  const canApprove = can(PERMISSIONS.DELIVERY_CHALLANS.APPROVE);

  // ── The challan being edited or copied, or the Sales Order it is made from ──
  const source = useQuery({
    queryKey: ['dc-form', fromOrder ? 'order' : 'challan', sourceId],
    queryFn: async () => {
      const doc = fromOrder ? await getSalesOrder(sourceId!) : await getDeliveryChallan(sourceId!);
      // Its customer with its places (someone without Vendors: Read gets the party as the document has it).
      const party = doc.vendor?.id ? await getParty(doc.vendor.id).catch(() => doc.vendor as unknown as Party) : null;
      return { doc, party };
    },
    enabled: Boolean(sourceId),
    gcTime: 0,
  });
  const dc = fromOrder ? undefined : (source.data?.doc as Awaited<ReturnType<typeof getDeliveryChallan>> | undefined);
  const hydrated = useRef(false);
  useEffect(() => {
    if (!source.data || hydrated.current) return;
    hydrated.current = true;
    const { doc, party } = source.data;
    if (fromOrder) {
      const so = doc as Awaited<ReturnType<typeof getSalesOrder>>;
      if (!ORDERED_SO_STATUSES.includes(so.status)) {
        Alert.alert('Not yet', `Sales Order ${so.soNumber} is not approved, so an Outward DC can't be made from it yet.`);
        router.back();
        return;
      }
      setHeader(headerFromSalesOrder(newHeader(), so, party));
      setLines(linesFromSalesOrder(so));
      setReady(true);
      return;
    }
    const saved = doc as Awaited<ReturnType<typeof getDeliveryChallan>>;
    if (editing && saved.status === DC_STATUS.CANCELLED) {
      Alert.alert('Cancelled', `Cannot edit CANCELLED Outward DC "${saved.dcNumber}". This document has been cancelled.`);
      router.back();
      return;
    }
    const f = formFromChallan(saved, party, duplicating);
    setHeader(f.header);
    setLines(f.lines);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.data]);

  // What kind of edit this is (the web's rules).
  const wasSent = editing && Boolean(dc && EDITABLE_AFTER_SENT.includes(dc.status));
  const returned = editing && dc?.status === DC_STATUS.RETURNED;
  // A numbered challan keeps its number and series; a new one or a draft picks its series.
  const numbered = editing && Boolean(dc) && !isDraftNumber(dc!.dcNumber);
  const customerLock = wasSent && header.so ? DOCUMENT_EDIT_TEXT.partyLocked(NAME, 'customer') : null;

  // A place's own series: the default one is chosen when the list arrives (or Bill from changes).
  useEffect(() => {
    if (!series.data) return;
    const chosen = series.data.find((o) => o.id === header.seriesId) ?? series.data.find((o) => o.isDefault) ?? series.data[0] ?? null;
    if ((chosen?.id ?? null) !== header.seriesId) setHeader((h) => ({ ...h, seriesId: chosen?.id ?? null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.data]);

  const used = usedLines(lines);
  const value = used.reduce((sum, l) => sum + lineAmount(l), 0);
  const itemsSummary = useItemsSummary(used.length, value);

  // ── Leaving with changes asks first (the series chosen by default is not a change) ──
  const snapshot = JSON.stringify({ header: { ...header, party: header.party?.id, seriesId: null }, lines });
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
        Alert.alert('Leave without saving?', 'Your changes to this outward DC will be lost.', [
          { text: 'Keep editing', style: 'cancel' },
          { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
        ]);
      }),
    [navigation, dirty],
  );

  const change = (patch: Partial<DcHeader>) => {
    setHeader((h) => ({ ...h, ...patch }));
    // A field you have changed is no longer marked.
    setErrors((e) => ({
      ...e,
      ...(patch.party && { party: undefined }),
      ...(patch.dcDate && { dcDate: undefined }),
      ...(patch.validityDate && { validityDate: undefined }),
      ...(patch.vehicleNo && { vehicleNo: undefined }),
      ...(patch.customFields && { custom: undefined }),
    }));
  };

  // A Sales Order picked in the form: its customer, places, PO and (when no line is filled in yet) its lines come in.
  const pickSalesOrder = async (soId: string | null) => {
    if (!soId) {
      change({ so: null });
      return;
    }
    setLoadingSo(true);
    try {
      const so = await getSalesOrder(soId);
      const party = so.vendor?.id ? await getParty(so.vendor.id).catch(() => so.vendor as unknown as Party) : null;
      setHeader((h) => headerFromSalesOrder(h, so, party));
      if (used.length === 0) setLines(linesFromSalesOrder(so));
      setErrors((e) => ({ ...e, party: undefined }));
    } catch (e) {
      Alert.alert('Could not load the Sales Order', message(e));
    } finally {
      setLoadingSo(false);
    }
  };

  const save = useMutation({
    mutationFn: (status: string) => {
      const body = buildPayload({
        header,
        status,
        number: editing ? dc?.dcNumber : undefined,
        sendSeries: !numbered,
        lines,
        fields,
      });
      // More than the Sales Order on a line: asked first ("Save anyway"); "Go back" saves nothing.
      return guardOverOrder((confirmOverOrder) => {
        const sent = confirmOverOrder ? { ...body, confirmOverOrder } : body;
        return editing ? updateDeliveryChallan(id!, sent) : createDeliveryChallan(sent);
      }, QUANTITY_TEXT.SAVE_ANYWAY);
    },
    onSuccess: (result, status) => {
      // "Go back" on the over-order question: nothing was saved.
      if (!result) return;
      void queryClient.invalidateQueries({ queryKey: ['delivery-challans'] });
      // What it dispatched on its Sales Order changes with it.
      void queryClient.invalidateQueries({ queryKey: ['sales-order'] });
      if (id) void queryClient.invalidateQueries({ queryKey: ['delivery-challan', id] });
      const number = result.data?.dcNumber ?? dc?.dcNumber ?? '';
      notify(
        status === DC_STATUS.DRAFT
          ? `${NAME} Draft "${number}" ${editing ? 'updated' : 'saved'} successfully.`
          : editing && wasSent && result.message
            ? result.message
            : editing
              ? `${NAME} "${number}" updated successfully!`
              : `${NAME} "${number}" created successfully!`,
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
    const issuing = status !== DC_STATUS.DRAFT;
    const head = headerErrors(header, fields, issuing);
    const lineFail = lineProblem(lines);
    setErrors(head);
    setProblem(null);
    setBanner(null);
    // A mistake in a field is shown at that field (the screen scrolls to it); only what has no field of its own goes in the banner.
    if (lineFail) setProblem(lineFail);
    const customKey = head.custom ? Object.keys(head.custom)[0] : undefined;
    const anchor = head.party
      ? 'party'
      : head.dcDate
        ? 'dcDate'
        : head.validityDate
          ? 'validityDate'
          : head.vehicleNo
            ? 'vehicleNo'
            : customKey
              ? `custom:${customKey}`
              : lineFail
                ? `line:${lineFail.key}`
                : null;
    if (anchor) {
      folds.reveal(anchor, form.scrollTo);
      return;
    }
    if (!editing && !header.seriesId) {
      folds.show('vendor');
      setBanner('Document numbering series is not configured for Outward DCs. Please configure it first.');
      form.toTop();
      return;
    }
    save.mutate(status);
  };

  // A sent challan edited: Submit for approval, or Save & Approve (approvers). A new or draft one is created at once.
  const issueStatus = wasSent && !canApprove ? DC_STATUS.PENDING_APPROVAL : DC_STATUS.CREATED;
  const primaryLabel = wasSent ? (canApprove ? 'Save & Approve' : returned ? 'Resubmit for Approval' : 'Submit for Approval') : editing ? 'Update Challan' : 'Create Outward DC';
  const pending = save.isPending ? save.variables : null;
  const returnedBy = personName(dc?.approvedBy);

  if (sourceId && source.isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (sourceId && (source.error || !source.data)) {
    return (
      <Centered>
        <ErrorText message={message(source.error ?? `${fromOrder ? 'Sales Order' : NAME} not found`)} />
        <Button title="Try again" tone="secondary" onPress={() => void source.refetch()} />
      </Centered>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <FormScrollProvider value={form.api}>
      <ScrollView ref={form.scrollRef as never} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <ScreenTitle
          back={editing ? 'Back' : fromOrder ? 'Sales Order' : 'Outward DCs'}
          title={editing ? `Edit ${NAME}` : `New ${NAME}`}
          right={
            <SeriesBadge
              options={series.data}
              loading={series.isLoading}
              failed={Boolean(series.error)}
              value={header.seriesId}
              onChange={(seriesId) => change({ seriesId })}
              number={editing ? dc?.dcNumber : undefined}
              locked={numbered}
            />
          }
        />

        {returned && dc ? (
          <NoticeBanner
            tone="danger"
            title={`Returned for changes${returnedBy ? ` · by ${returnedBy}` : ''}`}
            body={`${dc.approvalRemarks ? `“${dc.approvalRemarks}”\n` : ''}Make the changes, then press ${primaryLabel}.`}
          />
        ) : null}
        {wasSent && dc && !returned ? <NoticeBanner tone="warn" title={DOCUMENT_EDIT_TEXT.editingTitle(NAME, dc.dcNumber, false)} body={DOCUMENT_EDIT_TEXT.banner('Outward DC', canApprove, false)} /> : null}
        {duplicating && dc ? (
          <NoticeBanner title={`Cloned from ${NAME}: ${dc.dcNumber}`} body={chosenSeries ? `New draft created with sequential series: ${chosenSeries.nextNumber}` : null} />
        ) : null}
        {fromOrder && header.so ? (
          <NoticeBanner title={`Made from Sales Order ${header.so.number}`} body={`${lines.length} ${lines.length === 1 ? 'line' : 'lines'} at what is left to dispatch. Delete a line you are not sending, or change its quantity.`} />
        ) : null}
        <ErrorBanner message={banner} />

        <HeaderSection
          value={header}
          onChange={change}
          errors={errors}
          folds={folds}
          itemsSummary={itemsSummary}
          customerLock={customerLock}
          billingLocked={numbered}
          onPickSalesOrder={(soId) => void pickSalesOrder(soId)}
          loadingSource={loadingSo}
        >
          <DcItemsSection
            lines={lines}
            onChange={(next) => {
              setLines(next);
              setProblem(null);
            }}
            problem={problem}
          />
        </HeaderSection>
      </ScrollView>
      </FormScrollProvider>
      <View style={styles.bar}>
        {/* Sent and edited: it goes for approval, never back to Draft. */}
        {wasSent ? null : (
          <Button title="Save Draft" tone="secondary" style={{ flex: 1 }} onPress={() => submit(DC_STATUS.DRAFT)} busy={pending === DC_STATUS.DRAFT} disabled={save.isPending} />
        )}
        <Button title={primaryLabel} style={{ flex: 1 }} onPress={() => submit(issueStatus)} busy={pending === issueStatus} disabled={save.isPending} />
      </View>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    page: { padding: spacing.md, gap: spacing.lg, paddingBottom: spacing.lg * 2 },
    bar: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.outline },
  });
