import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { REFERENCE_LABEL, referenceText } from 'floman-shared/constants';
import { DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { qtyTextAllowed, roundQty } from 'floman-shared/quantity';
import { DC_STATUS } from 'floman-shared/statuses';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { Button } from '@/components/Button';
import { DateField, toISODate } from '@/components/DateField';
import { Field } from '@/components/Field';
import { ErrorBanner, FormCard, SectionHeader } from '@/components/FormParts';
import { Centered } from '@/components/Screen';
import { ScreenTitle } from '@/components/ScreenTitle';
import { ErrorText } from '@/components/Text';
import { SeriesBadge } from '@/features/documents/components/SeriesBadge';
import { useDocumentSeries } from '@/features/documents/useDocumentSeries';
import { editDcReturn, getDeliveryChallan, recordDcReturn, type DcItem } from '@/features/delivery-challans/api';
import { expectedBack, materialOut, returnedQty, returnsOpen, sentQty, stillOut } from '@/features/delivery-challans/returns';
import { notify } from '@/lib/notify';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const MATERIAL_TITLE = 'Customer material back to Inward DCs';
const MATERIAL_TIP = "Type how much of the customer's material came back to each Inward DC, in its unit. Leave empty if none.";

type Typed = { qty: string; notes: string };

/**
 * Record goods that came back on a Returnable DC, as the web's window: the series, receipt date, the sender's delivery
 * note and vehicle, then each line's "Received now" (with All) and remarks, the customer's material going back to its
 * Inward DCs (typed, never filled in), and remarks. The server checks again and warns when invoiced goods came back.
 * With `inwardId` it corrects that recorded return: its own lines (0 = nothing came back on it), same number.
 */
export default function RecordInwardReturn() {
  const { id, inwardId } = useLocalSearchParams<{ id: string; inwardId?: string }>();
  const router = useRouter();
  const navigation = useNavigation() as unknown as {
    addListener: (type: 'beforeRemove', listener: (e: { preventDefault: () => void; data: { action: unknown } }) => void) => () => void;
    dispatch: (action: unknown) => void;
  };
  const queryClient = useQueryClient();
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const hide = useHide();

  const [date, setDate] = useState(() => toISODate(new Date()));
  const [vendorDc, setVendorDc] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [remarks, setRemarks] = useState('');
  const [lines, setLines] = useState<Record<string, Typed>>({});
  const [back, setBack] = useState<Record<string, string>>({});
  const [seriesId, setSeriesId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const scroll = useRef<{ scrollTo: (to: { y: number; animated: boolean }) => void }>(null);
  const leaving = useRef(false);

  const { data: dc, error, isLoading, refetch } = useQuery({ queryKey: ['delivery-challan', id], queryFn: () => getDeliveryChallan(id!) });
  const editing = inwardId ? (dc?.inwardLogs?.find((l) => l.id === inwardId) ?? null) : null;
  // What the return being edited has on each DC line, and what it gave back to each Inward DC.
  const ownLine = (lineId: string) => editing?.items?.find((l) => l.dcItemId === lineId);
  const ownQty = (lineId: string) => Number(ownLine(lineId)?.receivedQty) || 0;
  const ownShares: Record<string, number> = {};
  for (const share of (editing?.items ?? []).flatMap((l) => l.inwardShares ?? [])) if (share.useId) ownShares[share.useId] = roundQty((ownShares[share.useId] ?? 0) + Number(share.qty));

  const series = useDocumentSeries(DOCUMENT_TYPE.INWARD_LOG, dc?.billingLocationId ?? '');
  useEffect(() => {
    if (!series.data) return;
    const chosen = series.data.find((o) => o.id === seriesId) ?? series.data.find((o) => o.isDefault) ?? series.data[0] ?? null;
    if ((chosen?.id ?? null) !== seriesId) setSeriesId(chosen?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.data]);

  const typed = (lineId: string): Typed => lines[lineId] ?? { qty: '', notes: '' };
  const setLine = (lineId: string, patch: Partial<Typed>) => setLines((prev) => ({ ...prev, [lineId]: { ...(prev[lineId] ?? { qty: '', notes: '' }), ...patch } }));

  // Editing: the form starts as the return was saved.
  const [baseline, setBaseline] = useState<string | null>(null);
  const snapshot = JSON.stringify([date, vendorDc, vehicle, remarks, lines, back]);
  useEffect(() => {
    if (!editing || baseline !== null) return;
    const start = {
      date: toISODate(new Date(editing.inwardDate)),
      vendorDc: editing.vendorDcNumber ?? '',
      vehicle: editing.vehicleNo ?? '',
      remarks: editing.remarks ?? '',
      lines: Object.fromEntries((editing.items ?? []).filter((l) => l.dcItemId).map((l) => [l.dcItemId as string, { qty: String(Number(l.receivedQty)), notes: l.notes ?? '' }])),
      back: Object.fromEntries(Object.entries(ownShares).map(([useId, qty]) => [useId, String(qty)])),
    };
    setDate(start.date);
    setVendorDc(start.vendorDc);
    setVehicle(start.vehicle);
    setRemarks(start.remarks);
    setLines(start.lines);
    setBack(start.back);
    setBaseline(JSON.stringify([start.date, start.vendorDc, start.vehicle, start.remarks, start.lines, start.back]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.id]);

  // ── Leaving with something typed asks first ──
  const dirty = inwardId
    ? baseline !== null && baseline !== snapshot
    : Boolean(vendorDc || vehicle || remarks) || Object.values(lines).some((l) => l.qty || l.notes) || Object.values(back).some(Boolean);
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (!dirty || leaving.current) return;
        e.preventDefault();
        Alert.alert('Leave without saving?', 'What you typed will be lost.', [
          { text: 'Keep editing', style: 'cancel' },
          { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
        ]);
      }),
    [navigation, dirty],
  );

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => (inwardId ? editDcReturn(id!, inwardId, body) : recordDcReturn(id!, body)),
    onSuccess: (res) => {
      for (const key of [['delivery-challans'], ['delivery-challan', id], ['sales-order'], ['inward-dcs'], ['inward-dc']]) void queryClient.invalidateQueries({ queryKey: key });
      leaving.current = true;
      // Goods that invoices already billed came back: said together with the success.
      notify([res.message, ...res.warnings].filter(Boolean).join('\n'));
      router.back();
    },
    onError: (e) => fail(message(e)),
  });

  const fail = (text: string) => {
    setBanner(text);
    scroll.current?.scrollTo({ y: 0, animated: true });
  };

  if (isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (error || !dc || (inwardId && !editing)) {
    return (
      <Centered>
        <ErrorText message={message(error ?? (dc ? 'Return not found' : 'Outward DC not found'))} />
        <Button title="Try again" tone="secondary" onPress={() => void refetch()} />
      </Centered>
    );
  }

  const nameOf = (item: DcItem) => item.partName || item.part?.name || 'Item';
  const shown = editing ? (dc.items ?? []).filter((l) => ownLine(l.id)) : (dc.items ?? []);
  // The return's own quantity doesn't count against what is still out.
  const returnedBefore = (item: DcItem) => roundQty(returnedQty(item) - ownQty(item.id));
  const outFor = (item: DcItem) => (editing ? Math.max(0, roundQty(expectedBack(item) - returnedBefore(item))) : stillOut(item));
  const usesFor = (item: DcItem) => materialOut(item, ownShares);
  const sharesTyped = (item: DcItem) => usesFor(item).map((u) => ({ inwardUseId: u.id, qty: Number(back[u.id]) || 0 }));

  // The web's checks, in its words; only the lines with something received are sent.
  const submit = () => {
    setBanner(null);
    if (!date) return fail('Inward receipt date is required');
    const items = shown.filter((l) => Number(typed(l.id).qty) > 0);
    if (!items.length) return fail('Please enter a received quantity for at least one item.');
    const over = items.find((l) => Number(typed(l.id).qty) > outFor(l));
    if (over) return fail(`Received quantity for "${nameOf(over)}" (${Number(typed(over.id).qty)}) cannot exceed pending quantity (${outFor(over)}).`);
    if (editing) {
      // Every one of the return's own lines (0 = nothing came back on it).
      return save.mutate({
        inwardDate: date,
        vendorDcNumber: vendorDc.trim() || null,
        vendorDcDate: editing.vendorDcDate ? toISODate(new Date(editing.vendorDcDate)) : null,
        vehicleNo: vehicle.trim() || null,
        remarks: remarks.trim(),
        items: shown.map((l) => ({ id: ownLine(l.id)!.id, receivedQty: roundQty(Number(typed(l.id).qty) || 0), notes: typed(l.id).notes.trim(), inwardShares: sharesTyped(l) })),
      });
    }
    save.mutate({
      inwardDate: date,
      vendorDcNumber: vendorDc.trim() || undefined,
      vehicleNo: vehicle.trim() || undefined,
      remarks: remarks.trim() || undefined,
      seriesId,
      items: items.map((l) => {
        const shares = sharesTyped(l);
        return {
          dcItemId: l.id,
          partId: l.partId,
          receivedQty: roundQty(Number(typed(l.id).qty)),
          notes: typed(l.id).notes.trim(),
          // What goes back to each Inward DC, as typed (empty = nothing).
          ...(shares.length && { inwardShares: shares }),
        };
      }),
    });
  };

  // A recorded return stays editable while the DC isn't cancelled and the return isn't either.
  const closed = editing ? Boolean(editing.isCancelled) || dc.status === DC_STATUS.CANCELLED : !returnsOpen(dc);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scroll as never} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <ScreenTitle
          back="Back"
          title={editing ? `Edit inward return ${editing.inwardNumber ?? ''}` : 'Record inward return'}
          right={editing ? undefined : <SeriesBadge docName="Inward return" options={series.data} loading={series.isLoading} failed={Boolean(series.error)} value={seriesId} onChange={setSeriesId} />}
        />
        <Text style={styles.sub}>{dc.dcNumber} · {hide.text(dc.vendor?.name ?? 'Party')}</Text>
        <ErrorBanner message={banner} />

        <FormCard>
          <DateField label="Receipt date" required value={date} onChange={setDate} />
          <Field label="Vendor DC / delivery note #" value={vendorDc} onChangeText={setVendorDc} placeholder="e.g. VEND-RET-1092" autoCapitalize="characters" />
          <Field label="Return vehicle / transporter" value={vehicle} onChangeText={setVehicle} placeholder="e.g. MH-12-AB-5678" autoCapitalize="characters" />
        </FormCard>

        <SectionHeader>Items received</SectionHeader>
        {shown.map((item) => {
          const out = outFor(item);
          const uses = out > 0 ? usesFor(item) : [];
          const value = typed(item.id);
          return (
            <FormCard key={item.id}>
              <View style={{ gap: 2 }}>
                <Text style={styles.name}>{nameOf(item)}</Text>
                <Text style={styles.small}>
                  Sent {sentQty(item)} {item.uom}
                  {item.isConverted && item.convertedUnit ? ` (${Number(item.qty)} × ${Number(item.convertedUnit)})` : ''} · Returned {returnedBefore(item)}
                </Text>
                <Text style={[styles.small, out > 0 && { color: colors.warnText, fontWeight: '600' }]}>{out > 0 ? `Still out ${out} ${item.uom}` : 'All back'}</Text>
              </View>
              {out > 0 ? (
                <>
                  <View style={styles.qtyRow}>
                    <View style={{ flex: 1 }}>
                      <Field label="Received now" value={value.qty} onChangeText={(v) => qtyTextAllowed(v) && setLine(item.id, { qty: v })} placeholder="0" keyboardType="decimal-pad" suffix={item.uom} />
                    </View>
                    <Pressable onPress={() => setLine(item.id, { qty: String(out) })} accessibilityRole="button" accessibilityLabel={`Received all ${out} ${item.uom}`} style={({ pressed }) => [styles.all, pressed && { opacity: 0.6 }]}>
                      <Text style={styles.allText}>All</Text>
                    </Pressable>
                  </View>
                  <Field label="Remarks" value={value.notes} onChangeText={(notes) => setLine(item.id, { notes })} placeholder="e.g. OK / minor rework" autoCapitalize="sentences" />
                </>
              ) : null}

              {uses.length ? (
                <View style={styles.material}>
                  <Pressable onPress={() => Alert.alert(MATERIAL_TITLE, MATERIAL_TIP)} accessibilityRole="button" accessibilityLabel={`${MATERIAL_TITLE}. ${MATERIAL_TIP}`} style={styles.materialHead}>
                    <Text style={[styles.small, { flexShrink: 1 }]}>{MATERIAL_TITLE}</Text>
                    <Ionicons name="information-circle-outline" size={18} color={colors.muted} />
                  </Pressable>
                  {uses.map((u) => (
                    <View key={u.id} style={{ gap: spacing.xs }}>
                      <Text style={styles.small}>
                        {[u.inwardDcItem?.inwardDc?.idcNumber, u.inwardDcItem?.customerDcNumber && referenceText(REFERENCE_LABEL.DC_NO, u.inwardDcItem.customerDcNumber), `Out ${u.out} ${u.inwardDcItem?.uom ?? ''}`].filter(Boolean).join(' · ')}
                      </Text>
                      <Field
                        label="Back"
                        value={back[u.id] ?? ''}
                        onChangeText={(v) => qtyTextAllowed(v) && setBack((prev) => ({ ...prev, [u.id]: v }))}
                        placeholder="0"
                        keyboardType="decimal-pad"
                        suffix={u.inwardDcItem?.uom}
                        error={Number(back[u.id]) > u.out ? `Only ${u.out} ${u.inwardDcItem?.uom ?? ''} is out.` : null}
                      />
                    </View>
                  ))}
                </View>
              ) : null}
            </FormCard>
          );
        })}

        <Field label="Remarks / inspection notes" value={remarks} onChangeText={setRemarks} placeholder="e.g. Received in good condition with the vendor's test certificate…" autoCapitalize="sentences" multiline />

        <Button title={editing ? 'Save changes' : 'Confirm Inward Receipt'} onPress={submit} busy={save.isPending} disabled={closed || (!editing && !seriesId) || save.isPending} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    page: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.lg * 3 },
    sub: { ...type.subhead, color: c.muted },
    name: { ...type.headline, color: c.ink },
    small: { ...type.footnote, color: c.muted },
    qtyRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
    all: { minHeight: 48, minWidth: 64, borderRadius: 12, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' },
    allText: { ...type.subhead, fontWeight: '600', color: c.ink },
    material: { gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider, paddingTop: spacing.sm },
    materialHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 32 },
  });
