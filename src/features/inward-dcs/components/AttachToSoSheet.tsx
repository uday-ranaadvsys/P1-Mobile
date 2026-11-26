import { useQuery } from '@tanstack/react-query';
import { QUANTITY_TEXT, REFERENCE_LABEL, referenceText } from 'floman-shared/constants';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { Button } from '@/components/Button';
import { ErrorBanner, FormCard } from '@/components/FormParts';
import { FullScreenModal } from '@/components/FullScreenModal';
import { PickerField } from '@/components/PickerField';
import { ScreenTitle } from '@/components/ScreenTitle';
import { formatDate } from '@/lib/format';
import { notify } from '@/lib/notify';
import { guardOverOrder } from '@/lib/overOrder';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';
import { attachToSo, getSoLines, listOpenSalesOrders, type InwardDc, type SoLine } from '../api';

const NONE = '';

/**
 * "Attach to SO" (the web's AttachToSoPanel): a standalone, made Inward DC attached to the customer's approved Sales
 * Order once its PO comes. Only orders with one of its parts are offered. Each line picks an SO line of the same part
 * (one match is picked for you), or None; a part the order doesn't have is "Not on this order". What it received then
 * counts on that line; more than the order asks first.
 */
export function AttachToSoSheet({ idc, onClose, onDone }: { idc: InwardDc | null; onClose: () => void; onDone: () => void }) {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const [soId, setSoId] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const lines = idc?.items ?? [];

  const orders = useQuery({
    queryKey: ['idc-attach-orders', idc?.id],
    queryFn: () => listOpenSalesOrders(idc!.vendorId, undefined, [...new Set(lines.map((l) => l.partId))]),
    enabled: Boolean(idc),
  });
  const soLines = useQuery({ queryKey: ['idc-attach-lines', soId], queryFn: () => getSoLines(soId), enabled: Boolean(soId) });

  // Each time it opens it starts empty.
  useEffect(() => {
    setSoId('');
    setPicked({});
    setError(null);
  }, [idc?.id]);

  // The picked order's lines: a line with exactly one SO line of its part gets it.
  useEffect(() => {
    if (!soLines.data) return;
    const next: Record<string, string> = {};
    for (const l of lines) {
      const same = soLines.data.items.filter((s) => s.partId === l.partId);
      if (same.length === 1) next[l.id] = same[0]!.id;
    }
    setPicked(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soLines.data]);

  const save = async () => {
    setError(null);
    if (!idc) return;
    if (!soId) return setError('Pick the Sales Order.');
    if (!Object.values(picked).some(Boolean)) return setError('Pick the Sales Order line for at least one line.');
    setSaving(true);
    try {
      const body = { soId, lines: lines.map((l) => ({ lineId: l.id, soItemId: picked[l.id] || null })) };
      const res = await guardOverOrder((confirmOverOrder) => attachToSo(idc.id, confirmOverOrder ? { ...body, confirmOverOrder } : body), QUANTITY_TEXT.SAVE_ANYWAY);
      if (!res) return;
      notify(res.message);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not attach it.');
    } finally {
      setSaving(false);
    }
  };

  const orderOptions = (orders.data ?? []).map((o) => ({
    value: o.id,
    label: [o.soNumber, o.customerPoNumber && referenceText(REFERENCE_LABEL.PO_NO, o.customerPoNumber), o.orderDate && formatDate(o.orderDate)].filter(Boolean).join(' · '),
  }));
  const lineChoices = (partId: string): SoLine[] => (soLines.data?.items ?? []).filter((s) => s.partId === partId);

  return (
    <FullScreenModal visible={idc !== null} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <ScreenTitle back="Back" onBack={onClose} title="Attach to Sales Order" />
        {idc ? <Text style={styles.sub}>{idc.idcNumber}{idc.vendor ? ` · ${idc.vendor.name}` : ''}</Text> : null}
        <ErrorBanner message={error} />
        {orders.isLoading ? (
          <ActivityIndicator color={colors.brandText} />
        ) : (
          <PickerField
            label="Sales Order"
            value={soId}
            placeholder={orderOptions.length ? 'Choose…' : 'No approved Sales Order of this customer has these parts'}
            options={orderOptions}
            onChange={setSoId}
          />
        )}
        {soId ? (
          soLines.isLoading ? (
            <ActivityIndicator color={colors.brandText} />
          ) : (
            <View style={{ gap: spacing.md }}>
              {lines.map((l) => {
                const choices = lineChoices(l.partId);
                return (
                  <FormCard key={l.id}>
                    <Text style={styles.lineName}>{l.partName || l.part?.name}</Text>
                    <Text style={styles.sub}>Received {Number(l.qty)} {l.uom}</Text>
                    {choices.length === 0 ? (
                      <Text style={styles.sub}>Not on this order</Text>
                    ) : (
                      <PickerField
                        label="Sales Order line"
                        value={picked[l.id] ?? NONE}
                        options={[{ value: NONE, label: 'None' }, ...choices.map((s) => ({ value: s.id, label: `${s.partName} · ${s.soQty} ${s.uom}` }))]}
                        onChange={(v) => setPicked((p) => ({ ...p, [l.id]: v }))}
                      />
                    )}
                  </FormCard>
                );
              })}
            </View>
          )
        ) : null}
        <Button title="Attach" onPress={() => void save()} busy={saving} disabled={!soId} />
      </ScrollView>
    </FullScreenModal>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    page: { padding: spacing.md, gap: spacing.lg, paddingBottom: spacing.lg * 2 },
    sub: { ...type.subhead, color: c.muted },
    lineName: { ...type.headline, color: c.ink },
  });
