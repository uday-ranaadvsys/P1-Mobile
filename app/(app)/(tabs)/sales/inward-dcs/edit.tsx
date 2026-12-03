import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { DOCUMENT_EDIT_TEXT, PARTY_TYPE, QUANTITY_TEXT, REFERENCE_LABEL, referenceText } from 'floman-shared/constants';
import { isDraftNumber } from 'floman-shared/documentNumber';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { qtyTextAllowed, sameUnit } from 'floman-shared/quantity';
import { INWARD_DC_STATUS } from 'floman-shared/statuses';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { ActionSheet } from '@/components/ActionSheet';
import { Button } from '@/components/Button';
import { DateField } from '@/components/DateField';
import { DocumentSheet, type DocumentChoice } from '@/components/DocumentSheet';
import { Field } from '@/components/Field';
import { EDIT_FOLDS, FoldCard, NEW_FOLDS, useFolds } from '@/components/FoldCard';
import { ErrorBanner, FormCard, NoticeBanner } from '@/components/FormParts';
import { FormScrollProvider, ScrollAnchor, useFormScroll } from '@/components/FormScroll';
import { PickerField } from '@/components/PickerField';
import { Centered } from '@/components/Screen';
import { ScreenTitle } from '@/components/ScreenTitle';
import { ErrorText } from '@/components/Text';
import { useSession } from '@/features/auth/session';
import { listTextTemplates } from '@/features/documents/api';
import { CustomFieldsForm } from '@/features/documents/components/CustomFieldsForm';
import { ProjectFields } from '@/features/documents/components/ProjectFields';
import { SeriesBadge } from '@/features/documents/components/SeriesBadge';
import { useCustomFieldDefs } from '@/features/documents/useCustomFieldDefs';
import { useDocumentSeries } from '@/features/documents/useDocumentSeries';
import { createInwardDc, getInwardDc, getSoLines, listOpenSalesOrders, updateInwardDc, type SoLine } from '@/features/inward-dcs/api';
import { ChallanFiles } from '@/features/inward-dcs/components/ChallanFiles';
import { buildPayload, emptyRow, formProblem, newHeader, receivingNow, rowAmount, rowsFromSaved, rowsFromSo, topFromRows, withTop, type IdcHeader, type IdcRow, type TopDc } from '@/features/inward-dcs/form';
import { isMade, money } from '@/features/inward-dcs/text';
import { PartyField } from '@/features/parties/components/PartyField';
import { getParty, type Party } from '@/features/parties/api';
import { getPartMeta } from '@/features/parts/api';
import { PartSheet } from '@/features/quotations/components/PartSheet';
import { formatDate } from '@/lib/format';
import { notify } from '@/lib/notify';
import { guardOverOrder } from '@/lib/overOrder';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.INWARD_DC];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Digits and one point, two decimals at most (the web's rate box). */
const rateAllowed = (v: string) => /^\d*\.?\d{0,2}$/.test(v);

/**
 * One form for an Inward DC (the customer's own material received, for a Sales Order or standalone), as the web's:
 * the customer, the Sales Order (or none), the date received, the customer's DC number and date (filling every line),
 * project details and custom fields; then the material received line by line (from the order: SO Qty · Received ·
 * Balance and "Receiving now"; rows left at 0 are just not received now), notes and photos of the customer's challans.
 *  - New (`fromSo` opens it on that order): Save Draft or Create Inward DC (no approval to create).
 *  - Edit (`id`): a Draft, or a made one (its edit goes for approval, or is saved approved by someone who may approve;
 *    its Sales Order stays).
 *  - Duplicate (`duplicateFrom`): the same customer, Sales Order, project and lines; the customer's DC numbers, dates
 *    and photos are left empty (a new challan).
 * Receiving more than the order line asks first ("Save anyway").
 */
export default function InwardDcForm() {
  const { id, fromSo, duplicateFrom } = useLocalSearchParams<{ id?: string; fromSo?: string; duplicateFrom?: string }>();
  const editing = Boolean(id);
  const router = useRouter();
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
  const folds = useFolds(editing ? EDIT_FOLDS : NEW_FOLDS);

  const [header, setHeader] = useState<IdcHeader>(newHeader);
  const [party, setParty] = useState<Party | null>(null);
  const [top, setTopState] = useState<TopDc>({ number: '', date: '' });
  const [rows, setRows] = useState<IdcRow[]>(() => [emptyRow({ number: '', date: '' })]);
  const [soLines, setSoLines] = useState<SoLine[]>([]);
  const [banner, setBanner] = useState<string | null>(null);
  const [problemKey, setProblemKey] = useState<string | null>(null);
  const [soSheet, setSoSheet] = useState(false);
  const [noteTemplateId, setNoteTemplateId] = useState('');
  // Picking a part for a line: with an order, its lines first (an action list), else the Part Master list.
  const [lineChoiceFor, setLineChoiceFor] = useState<string | null>(null);
  const [partFor, setPartFor] = useState<string | null>(null);
  const [customErrors, setCustomErrors] = useState<Record<string, string> | undefined>();
  const [ready, setReady] = useState(!editing && !fromSo && !duplicateFrom);

  const { fields } = useCustomFieldDefs(DOCUMENT_TYPE.INWARD_DC);
  const series = useDocumentSeries(DOCUMENT_TYPE.INWARD_DC, '');
  const meta = useQuery({ queryKey: ['part-meta'], queryFn: getPartMeta });
  const savedNotes = useQuery({ queryKey: ['templates', 'notes', DOCUMENT_TYPE.INWARD_DC], queryFn: () => listTextTemplates('notes', DOCUMENT_TYPE.INWARD_DC) });
  const canApprove = can(PERMISSIONS.INWARD_DCS.APPROVE);

  // ── The Inward DC being edited, or the Sales Order it is made from ──
  const source = useQuery({
    queryKey: ['idc-form', id ?? fromSo ?? duplicateFrom],
    queryFn: async () => {
      if (id) {
        const idc = await getInwardDc(id);
        const lines = idc.soId ? await getSoLines(idc.soId, idc.id) : null;
        const p = await getParty(idc.vendorId).catch(() => null);
        return { idc, copy: null, lines, party: p };
      }
      if (duplicateFrom) {
        const copy = await getInwardDc(duplicateFrom);
        const lines = copy.soId ? await getSoLines(copy.soId) : null;
        const p = await getParty(copy.vendorId).catch(() => null);
        return { idc: null, copy, lines, party: p };
      }
      const lines = await getSoLines(fromSo!);
      const p = await getParty(lines.vendorId).catch(() => null);
      return { idc: null, copy: null, lines, party: p };
    },
    enabled: editing || Boolean(fromSo) || Boolean(duplicateFrom),
    gcTime: 0,
  });
  const saved = source.data?.idc ?? null;
  const hydrated = useRef(false);
  useEffect(() => {
    if (!source.data || hydrated.current) return;
    hydrated.current = true;
    const { idc, copy, lines, party: p } = source.data;
    if (idc) {
      if (idc.status === INWARD_DC_STATUS.CANCELLED) {
        Alert.alert('Cancelled', `${idc.idcNumber} is cancelled. Restore it first.`);
        router.back();
        return;
      }
      setParty(p);
      setHeader({
        customer: idc.vendor ? { id: idc.vendor.id, name: idc.vendor.name } : null,
        so: idc.salesOrder ? { id: idc.salesOrder.id, number: idc.salesOrder.soNumber, customerPoNumber: idc.salesOrder.customerPoNumber } : null,
        idcDate: idc.idcDate.slice(0, 10),
        seriesId: idc.seriesId ?? null,
        notes: idc.notes ?? '',
        projectName: idc.projectName ?? '',
        projectCode: idc.projectCode ?? '',
        clientName: idc.clientName ?? '',
        customFields: idc.customFields ?? {},
        attachments: idc.attachments ?? [],
      });
      const r = rowsFromSaved(idc);
      setRows(r);
      setTopState(topFromRows(r));
      setSoLines(lines?.items ?? []);
    } else if (copy) {
      setParty(p);
      setHeader((h) => ({
        ...h,
        customer: copy.vendor ? { id: copy.vendor.id, name: copy.vendor.name } : { id: copy.vendorId, name: p?.name ?? '' },
        so: copy.salesOrder ? { id: copy.salesOrder.id, number: copy.salesOrder.soNumber, customerPoNumber: copy.salesOrder.customerPoNumber } : null,
        notes: copy.notes ?? '',
        projectName: copy.projectName ?? '',
        projectCode: copy.projectCode ?? '',
        clientName: copy.clientName ?? '',
        customFields: copy.customFields ?? {},
      }));
      setRows(rowsFromSaved(copy).map((r) => ({ ...r, lineId: undefined, customerDcNumber: '', customerDcDate: '' })));
      setSoLines(lines?.items ?? []);
    } else if (lines) {
      // Made from an order: its customer comes with its lines (no Vendors rights needed).
      setParty(p);
      setHeader((h) => ({ ...h, customer: lines.vendor ? { id: lines.vendor.id, name: lines.vendor.name } : { id: lines.vendorId, name: p?.name ?? '' }, so: { id: lines.id, number: lines.soNumber, customerPoNumber: lines.customerPoNumber } }));
      setSoLines(lines.items);
      setRows(rowsFromSo(lines.items, top));
      takeProjectFrom(lines);
    }
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.data]);

  // A new one starts with the default saved note, if there is one.
  useEffect(() => {
    if (editing || duplicateFrom || !savedNotes.data) return;
    const preset = savedNotes.data.find((t) => t.isDefault);
    if (preset && !header.notes) {
      setNoteTemplateId(preset.id);
      setHeader((h) => ({ ...h, notes: preset.content ?? '' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedNotes.data]);

  // The series: a new one or a draft picks its default; a numbered one keeps its own.
  const numbered = editing && Boolean(saved) && !isDraftNumber(saved!.idcNumber);
  useEffect(() => {
    if (!series.data) return;
    const chosen = series.data.find((o) => o.id === header.seriesId) ?? series.data.find((o) => o.isDefault) ?? series.data[0] ?? null;
    if ((chosen?.id ?? null) !== header.seriesId) setHeader((h) => ({ ...h, seriesId: chosen?.id ?? null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.data]);

  const wasMade = editing && Boolean(saved && isMade(saved.status));
  const returned = editing && saved?.status === INWARD_DC_STATUS.RETURNED;
  const fromOrder = Boolean(header.so);
  const soLineById = useMemo(() => new Map(soLines.map((l) => [l.id, l])), [soLines]);
  const uoms = (meta.data?.uoms ?? []).map((u) => ({ value: u.code, label: u.name ? `${u.code} · ${u.name}` : u.code }));
  const totalValue = rows.reduce((sum, r) => sum + rowAmount(r), 0);

  /** The SO's project details fill empty ones here (what was typed stays). */
  function takeProjectFrom(src: { projectName?: string | null; projectCode?: string | null; clientName?: string | null }) {
    setHeader((h) => ({ ...h, projectName: h.projectName || src.projectName || '', projectCode: h.projectCode || src.projectCode || '', clientName: h.clientName || src.clientName || '' }));
  }

  // ── Leaving with changes asks first ──
  const snapshot = JSON.stringify({ header: { ...header, seriesId: null }, rows, top });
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
        Alert.alert('Leave without saving?', 'Your changes to this Inward DC will be lost.', [
          { text: 'Keep editing', style: 'cancel' },
          { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
        ]);
      }),
    [navigation, dirty],
  );

  const setRow = (key: string, patch: Partial<IdcRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    if (problemKey === key) setProblemKey(null);
  };
  const setTop = (patch: Partial<TopDc>) => {
    setRows((prev) => withTop(prev, top, patch));
    setTopState((t) => ({ ...t, ...patch }));
  };

  const pickCustomer = (p: Party) => {
    if (header.customer?.id === p.id) return;
    setParty(p);
    setHeader((h) => ({ ...h, customer: { id: p.id, name: p.name }, so: null }));
    setSoLines([]);
    setRows([emptyRow(top)]);
  };
  const pickSo = async (choice: DocumentChoice | null) => {
    if (!choice) return clearSo();
    try {
      const data = await getSoLines(choice.id);
      setHeader((h) => ({ ...h, so: { id: data.id, number: data.soNumber, customerPoNumber: data.customerPoNumber } }));
      setSoLines(data.items);
      setRows(rowsFromSo(data.items, top));
      takeProjectFrom(data);
    } catch (e) {
      Alert.alert('Could not load the Sales Order', message(e));
    }
  };
  const clearSo = () => {
    setHeader((h) => ({ ...h, so: null }));
    setSoLines([]);
    setRows([emptyRow(top)]);
  };
  const fetchOrders = async (search: string): Promise<DocumentChoice[]> =>
    header.customer
      ? (await listOpenSalesOrders(header.customer.id, search)).map((o) => ({
          id: o.id,
          title: o.soNumber,
          subtitle: [o.customerPoNumber && referenceText(REFERENCE_LABEL.PO_NO, o.customerPoNumber), o.orderDate && formatDate(o.orderDate)].filter(Boolean).join(' · '),
        }))
      : [];

  const save = useMutation({
    mutationFn: (status: string) => {
      const body = buildPayload(header, rows, status, !numbered);
      // More than the Sales Order line: asked first ("Save anyway"); "Go back" saves nothing.
      return guardOverOrder((confirmOverOrder) => {
        const sent = confirmOverOrder ? { ...body, confirmOverOrder } : body;
        return editing ? updateInwardDc(id!, sent) : createInwardDc(sent);
      }, QUANTITY_TEXT.SAVE_ANYWAY);
    },
    onSuccess: (res) => {
      if (!res) return;
      void queryClient.invalidateQueries({ queryKey: ['inward-dcs'] });
      void queryClient.invalidateQueries({ queryKey: ['sales-order'] });
      if (id) void queryClient.invalidateQueries({ queryKey: ['inward-dc', id] });
      notify(res.message);
      // The same customer challan already on another Inward DC: a warning only.
      for (const warning of res.warnings) notify(warning);
      leaving.current = true;
      router.back();
    },
    onError: (e) => {
      setBanner(message(e));
      form.toTop();
    },
  });

  // The web's checks, in its order and words.
  const submit = (status: string) => {
    setBanner(null);
    const fail = formProblem(header, rows);
    if (fail) {
      setBanner(fail.message);
      setProblemKey(fail.key);
      if (fail.key) folds.reveal(`line:${fail.key}`, form.scrollTo);
      else folds.reveal('party', form.scrollTo);
      return;
    }
    // Custom fields marked required are checked like on the other forms.
    const missing = Object.fromEntries(fields.filter((f) => f.isRequired && f.fieldType !== 'checkbox' && [undefined, null, ''].includes(header.customFields[f.fieldKey] as never)).map((f) => [f.fieldKey, `${f.displayLabel} is required`]));
    setCustomErrors(Object.keys(missing).length ? missing : undefined);
    if (Object.keys(missing).length) {
      setBanner('Fill the required custom fields.');
      folds.reveal(`custom:${Object.keys(missing)[0]}`, form.scrollTo);
      return;
    }
    save.mutate(status);
  };

  const pending = save.isPending ? save.variables : null;
  const primaryStatus = wasMade ? (canApprove ? INWARD_DC_STATUS.CREATED : INWARD_DC_STATUS.PENDING_APPROVAL) : INWARD_DC_STATUS.CREATED;
  const primaryLabel = wasMade ? (canApprove ? 'Save & Approve' : returned ? 'Resubmit for Approval' : 'Submit for Approval') : 'Create Inward DC';

  if ((editing || fromSo) && source.isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if ((editing || fromSo) && (source.error || !source.data)) {
    return (
      <Centered>
        <ErrorText message={message(source.error ?? `${NAME} not found`)} />
        <Button title="Try again" tone="secondary" onPress={() => void source.refetch()} />
      </Centered>
    );
  }

  const lineFor = lineChoiceFor ? rows.find((r) => r.key === lineChoiceFor) : null;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <FormScrollProvider value={form.api}>
        <ScrollView ref={form.scrollRef as never} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
          <ScreenTitle
            back={editing ? 'Back' : fromSo ? 'Sales Order' : 'Inward DCs'}
            title={editing ? `Edit ${NAME}` : `New ${NAME}`}
            right={<SeriesBadge options={series.data} loading={series.isLoading} failed={Boolean(series.error)} value={header.seriesId} onChange={(seriesId) => setHeader((h) => ({ ...h, seriesId }))} number={editing ? saved?.idcNumber : undefined} locked={numbered} />}
          />
          <Text style={styles.sub}>The customer's own material received for a Sales Order (job work), with their challan.</Text>

          {wasMade && saved ? (
            <NoticeBanner
              tone={returned ? 'danger' : 'warn'}
              title={DOCUMENT_EDIT_TEXT.editingTitle(NAME, saved.idcNumber, false)}
              body={[returned && saved.approvalRemarks ? `“${saved.approvalRemarks}”` : null, DOCUMENT_EDIT_TEXT.banner(NAME, canApprove, false)].filter(Boolean).join('\n')}
            />
          ) : null}
          <ErrorBanner message={banner} />

          <FoldCard
            title="Customer & Sales Order"
            summary={[header.customer && hide.text(header.customer.name), header.so?.number, formatDate(header.idcDate)].filter(Boolean).join(' · ') || 'Not filled in yet'}
            open={folds.open.vendor}
            onToggle={() => folds.toggle('vendor')}
          >
            <PartyField
              label="Customer"
              kind={PARTY_TYPE.CUSTOMER}
              listType={PARTY_TYPE.CUSTOMER}
              back={NAME}
              party={party}
              lock={wasMade && header.so ? `The customer comes from ${header.so.number}` : null}
              onPick={pickCustomer}
              onRefresh={(p) => setParty(p)}
            />

            {/* The Sales Order: none = standalone; it stays once the Inward DC is made. */}
            <View style={{ gap: spacing.xs }}>
              <Text style={styles.label}>Sales Order</Text>
              <Pressable
                onPress={() => setSoSheet(true)}
                disabled={!header.customer || wasMade}
                accessibilityRole="button"
                accessibilityLabel={`Sales Order: ${header.so?.number ?? 'none'}`}
                style={({ pressed }) => [styles.box, (!header.customer || wasMade) && { opacity: 0.6 }, pressed && { opacity: 0.7 }]}
              >
                <Text style={[styles.boxText, !header.so && { color: colors.placeholder, fontWeight: '400' }]} numberOfLines={1}>
                  {header.so ? [header.so.number, header.so.customerPoNumber && referenceText(REFERENCE_LABEL.PO_NO, header.so.customerPoNumber)].filter(Boolean).join(' · ') : header.customer ? 'Select a Sales Order (or leave empty)' : 'Pick the customer first'}
                </Text>
                {header.so && !wasMade ? (
                  <Pressable onPress={clearSo} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear the Sales Order">
                    <Ionicons name="close-circle" size={22} color={colors.muted} />
                  </Pressable>
                ) : null}
                <Ionicons name="chevron-down" size={18} color={colors.muted} />
              </Pressable>
              {wasMade && header.so ? <Text style={styles.small}>The Sales Order stays once it is made.</Text> : null}
            </View>

            <DateField label="Received On" value={header.idcDate} onChange={(idcDate) => setHeader((h) => ({ ...h, idcDate }))} />
            <Field label="Customer DC No" value={top.number} onChangeText={(number) => setTop({ number })} placeholder="e.g. 4512" maxLength={100} />
            <DateField label="Customer DC Date" value={top.date} onChange={(date) => setTop({ date })} onClear={() => setTop({ date: '' })} />

            <ProjectFields value={header} onChange={(patch) => setHeader((h) => ({ ...h, ...patch }))} />
            <CustomFieldsForm fields={fields} values={header.customFields} onChange={(key, v) => setHeader((h) => ({ ...h, customFields: { ...h.customFields, [key]: v } }))} errors={customErrors} />
          </FoldCard>

          <FoldCard title="Material received" summary={`${rows.filter((r) => Number(r.qty) > 0).length} received${totalValue ? ` · ${hide.hidden ? hide.rupees(0) : money(totalValue)}` : ''}`} open={folds.open.items} onToggle={() => folds.toggle('items')}>
            <View style={{ gap: spacing.md }}>
              {rows.map((row, index) => {
                const line = row.soItemId ? soLineById.get(row.soItemId) : undefined;
                const firstOfLine = line && rows.find((r) => r.soItemId === line.id)?.key === row.key;
                // In the SO line's unit: SO Qty / Received / Balance; another unit (6 KG for 4 NOS): Received in it, no balance.
                const rowUnit = row.uom || line?.uom || '';
                const inSoUnit = line ? sameUnit(rowUnit, line.uom) : true;
                const receivedInUnit = line ? (inSoUnit ? line.receivedQty : (line.receivedOtherUnits ?? []).find((u) => sameUnit(u.uom, rowUnit))?.qty ?? 0) : 0;
                const over = line && inSoUnit ? line.receivedQty + receivingNow(rows, line) > line.soQty : false;
                const failed = problemKey === row.key;
                return (
                  <ScrollAnchor key={row.key} name={`line:${row.key}`}>
                    <FormCard>
                      <View style={styles.lineHead}>
                        <Text style={styles.lineTitle}>Item {index + 1}</Text>
                        <Pressable onPress={() => setRows((prev) => prev.filter((r) => r.key !== row.key))} accessibilityRole="button" accessibilityLabel={`Remove item ${index + 1}`} hitSlop={8} style={styles.iconButton}>
                          <Ionicons name="trash-outline" size={22} color={colors.danger} />
                        </Pressable>
                      </View>

                      {row.soItemId ? (
                        <View style={{ gap: 2 }}>
                          <Text style={styles.partName}>{row.partName}</Text>
                          {row.partDescription ? <Text style={styles.small}>{row.partDescription}</Text> : null}
                        </View>
                      ) : (
                        <Pressable
                          onPress={() => (fromOrder ? setLineChoiceFor(row.key) : setPartFor(row.key))}
                          accessibilityRole="button"
                          accessibilityLabel={`Item ${index + 1}: ${row.partName || 'not chosen'}`}
                          style={({ pressed }) => [styles.box, failed && !row.partId ? { borderColor: colors.danger } : null, pressed && { opacity: 0.7 }]}
                        >
                          <Text style={[styles.boxText, !row.partName && { color: colors.placeholder, fontWeight: '400' }]} numberOfLines={2}>
                            {row.partName || (fromOrder ? `A line of ${header.so?.number ?? 'the SO'}, or any part…` : 'Search a part…')}
                          </Text>
                          <Ionicons name="chevron-down" size={18} color={colors.muted} />
                        </Pressable>
                      )}

                      {line ? (
                        <Text style={styles.small}>
                          {[firstOfLine ? `SO Qty ${line.soQty} ${line.uom}` : null, `Received ${receivedInUnit} ${rowUnit}`, inSoUnit ? (firstOfLine ? `Balance ${line.balanceQty} ${line.uom}` : null) : `Received in ${rowUnit}, ordered in ${line.uom}: no balance.`].filter(Boolean).join(' · ')}
                        </Text>
                      ) : null}
                      {line?.heldBy?.map((h) => <Text key={h.number} style={[styles.small, { color: colors.warnText }]}>{QUANTITY_TEXT.heldBy(h.qty, h.number)}</Text>)}

                      <View style={styles.pair}>
                        <View style={{ flex: 1 }}>
                          <Field
                            label={fromOrder ? 'Receiving now' : 'Qty'}
                            value={row.qty}
                            onChangeText={(v) => qtyTextAllowed(v) && setRow(row.key, { qty: v })}
                            placeholder="0"
                            keyboardType="decimal-pad"
                            error={failed && !(Number(row.qty) > 0) && row.partId ? 'Type the quantity received.' : undefined}
                          />
                          {over && firstOfLine ? <Text style={[styles.small, { color: colors.warnText }]}>More than SO Qty</Text> : null}
                        </View>
                        <View style={{ flex: 1 }}>
                          <PickerField label="Unit" value={row.uom} placeholder="Choose…" options={uoms.some((u) => u.value === row.uom) || !row.uom ? uoms : [{ value: row.uom, label: row.uom }, ...uoms]} onChange={(uom) => setRow(row.key, { uom })} />
                        </View>
                      </View>

                      <View style={styles.pair}>
                        <View style={{ flex: 1 }}>
                          <Field label="Customer DC No" value={row.customerDcNumber} onChangeText={(customerDcNumber) => setRow(row.key, { customerDcNumber })} maxLength={100} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <DateField label="DC Date" value={row.customerDcDate} onChange={(customerDcDate) => setRow(row.key, { customerDcDate })} onClear={() => setRow(row.key, { customerDcDate: '' })} />
                        </View>
                      </View>

                      <View style={styles.pair}>
                        <View style={{ flex: 1 }}>
                          <Field label="Rate (optional)" prefix="₹" value={row.unitPrice} onChangeText={(v) => rateAllowed(v) && setRow(row.key, { unitPrice: v })} placeholder="—" keyboardType="decimal-pad" />
                        </View>
                        <View style={{ flex: 1, justifyContent: 'flex-end', paddingBottom: spacing.sm }}>
                          <Text style={styles.small}>Amount</Text>
                          <Text style={styles.amount}>{rowAmount(row) ? (hide.hidden ? hide.rupees(0) : money(rowAmount(row))) : '—'}</Text>
                        </View>
                      </View>

                      <Pressable onPress={() => setRow(row.key, { showRemarks: !row.showRemarks })} accessibilityRole="button" accessibilityState={{ expanded: row.showRemarks }} style={styles.toggle}>
                        <Text style={styles.toggleText}>{row.showRemarks ? '▾ Hide remarks' : '▸ Add remarks'}</Text>
                      </Pressable>
                      {row.showRemarks ? <Field label="Remarks" value={row.remarks} onChangeText={(remarks) => setRow(row.key, { remarks })} placeholder="Heat number, size, condition…" multiline autoCapitalize="sentences" /> : null}
                    </FormCard>
                  </ScrollAnchor>
                );
              })}
              <Button title="Add line" tone="secondary" onPress={() => setRows((prev) => [...prev, emptyRow(top)])} />
            </View>
          </FoldCard>

          <FoldCard title="Notes & challans" summary={[header.notes.trim() && 'Notes added', header.attachments.length && `${header.attachments.length} file${header.attachments.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ') || 'Nothing added'} open={folds.open.notes} onToggle={() => folds.toggle('notes')}>
            <PickerField
              label="Saved note"
              value={noteTemplateId}
              placeholder={savedNotes.data?.length === 0 ? 'No saved notes yet' : 'Pick a saved note…'}
              options={(savedNotes.data ?? []).map((t) => ({ value: t.id, label: `${t.title || t.name || 'Untitled'}${t.isDefault ? ' (Default)' : ''}` }))}
              onChange={(tid) => {
                setNoteTemplateId(tid);
                setHeader((h) => ({ ...h, notes: savedNotes.data?.find((t) => t.id === tid)?.content ?? '' }));
              }}
            />
            <Field label="Notes" value={header.notes} onChangeText={(notes) => setHeader((h) => ({ ...h, notes }))} placeholder="e.g. 2 bars slightly bent" multiline autoCapitalize="sentences" />
            <ChallanFiles files={header.attachments} onChange={(attachments) => setHeader((h) => ({ ...h, attachments }))} />
          </FoldCard>
        </ScrollView>
      </FormScrollProvider>
      <View style={styles.bar}>
        {/* Made and edited: it goes for approval, never back to Draft. */}
        {wasMade ? null : <Button title="Save Draft" tone="secondary" style={{ flex: 1 }} onPress={() => submit(INWARD_DC_STATUS.DRAFT)} busy={pending === INWARD_DC_STATUS.DRAFT} disabled={save.isPending} />}
        <Button title={primaryLabel} style={{ flex: 1 }} onPress={() => submit(primaryStatus)} busy={pending === primaryStatus} disabled={save.isPending} />
      </View>

      <DocumentSheet
        visible={soSheet}
        title="Sales Order"
        queryKey={`idc-orders-${header.customer?.id ?? ''}`}
        fetchChoices={fetchOrders}
        selectedId={header.so?.id}
        searchPlaceholder="Search SO number, customer PO…"
        emptyText="This customer has no approved Sales Orders."
        onPick={(choice) => void pickSo(choice)}
        onClose={() => setSoSheet(false)}
      />
      {/* With an order: its lines first (material for it on a second challan), then any Part Master part. */}
      <ActionSheet
        visible={lineChoiceFor !== null}
        title="Item"
        actions={[
          ...soLines.map((l) => ({
            label: `${l.partName} · ${header.so?.number ?? 'SO'} line`,
            onPress: () => lineFor && setRow(lineFor.key, { soItemId: l.id, partId: l.partId, partName: l.partName, partDescription: l.partDescription || '', uom: l.uom || '' }),
          })),
          {
            label: 'Any part…',
            onPress: () => {
              const key = lineChoiceFor;
              // The part list opens once this sheet has closed (a phone can't show two at once).
              setTimeout(() => key && setPartFor(key), 400);
            },
          },
        ]}
        onClose={() => setLineChoiceFor(null)}
      />
      <PartSheet
        visible={partFor !== null}
        selectedId={rows.find((r) => r.key === partFor)?.partId}
        onPick={(part) => partFor && setRow(partFor, { soItemId: null, partId: part.id, partName: part.name, uom: part.uom || '' })}
        onClose={() => setPartFor(null)}
      />
    </KeyboardAvoidingView>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    page: { padding: spacing.md, gap: spacing.lg, paddingBottom: spacing.lg * 2 },
    bar: { flexDirection: 'row', gap: spacing.md, padding: spacing.md, backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.outline },
    sub: { ...type.subhead, color: c.muted },
    small: { ...type.footnote, color: c.muted },
    label: { ...type.subhead, fontWeight: '600', color: c.ink },
    box: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: 48, backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline, borderRadius: 12, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
    boxText: { ...type.body, flex: 1, color: c.ink, fontWeight: '600' },
    lineHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 32 },
    lineTitle: { ...type.headline, color: c.ink },
    partName: { ...type.headline, color: c.ink },
    iconButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
    pair: { flexDirection: 'row', gap: spacing.md },
    amount: { ...type.headline, color: c.ink },
    toggle: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
    toggleText: { ...type.subhead, fontWeight: '600', color: c.ink },
  });
