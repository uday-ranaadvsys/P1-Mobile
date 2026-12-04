import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { formatDate } from '@/lib/format';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';
import type { DcReturn } from '../api';

/** The returns of a Returnable DC, as the web lists them: what came back, what went back to Inward DCs, the vehicle. */
export function ReturnsList({ returns, onEdit, onCancel }: {
  returns: DcReturn[];
  /** Set when this user may do it; a cancelled return has neither. */
  onEdit?: (entry: DcReturn) => void;
  onCancel?: (entry: DcReturn) => void;
}) {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  if (!returns.length) return <Text style={styles.empty}>Nothing has come back yet.</Text>;
  return (
    <View style={styles.card}>
      {returns.map((r, i) => {
        const by = [r.receivedBy?.firstName, r.receivedBy?.lastName].filter(Boolean).join(' ');
        const shares = (r.items ?? []).flatMap((l) => l.inwardShares ?? []);
        return (
          <View key={r.id} style={[styles.row, i > 0 && styles.divider, r.isCancelled && { opacity: 0.6 }]}>
            <Text style={[styles.number, r.isCancelled && { textDecorationLine: 'line-through' }]}>{r.inwardNumber ?? 'Return'}</Text>
            <Text style={styles.small}>{[formatDate(r.inwardDate), by, r.isCancelled && 'Cancelled'].filter(Boolean).join(' · ')}</Text>
            {r.items?.length ? <Text style={styles.body}>{r.items.map((l) => `${l.part?.name ?? l.dcItem?.partName ?? 'Item'} +${Number(l.receivedQty)}`).join(' · ')}</Text> : null}
            {shares.length ? (
              <Text style={styles.small}>Added back to {shares.map((s) => `${s.use?.inwardDcItem?.inwardDc?.idcNumber ?? ''}: ${Number(s.qty)} ${s.use?.inwardDcItem?.uom ?? ''}`).join(' · ')}</Text>
            ) : null}
            {r.vendorDcNumber ? <Text style={styles.small}>Vendor DC / delivery note {r.vendorDcNumber}</Text> : null}
            {r.vehicleNo ? <Text style={styles.small}>Return vehicle {r.vehicleNo}</Text> : null}
            {r.remarks ? <Text style={[styles.small, { fontStyle: 'italic' }]}>“{r.remarks}”</Text> : null}
            {r.isCancelled && r.cancellationReason ? <Text style={[styles.small, { color: colors.danger }]}>Cancelled: “{r.cancellationReason}”</Text> : null}
            {!r.isCancelled && (onEdit || onCancel) ? (
              <View style={styles.actions}>
                {onEdit ? (
                  <Pressable onPress={() => onEdit(r)} accessibilityRole="button" accessibilityLabel={`Edit ${r.inwardNumber ?? 'return'}`} style={styles.action}>
                    <Text style={[styles.actionText, { color: colors.ink }]}>Edit</Text>
                  </Pressable>
                ) : null}
                {onCancel ? (
                  <Pressable onPress={() => onCancel(r)} accessibilityRole="button" accessibilityLabel={`Cancel entry ${r.inwardNumber ?? ''}`} style={styles.action}>
                    <Text style={[styles.actionText, { color: colors.danger }]}>Cancel entry</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    card: { backgroundColor: c.surface, borderRadius: 16, borderWidth: 1, borderColor: c.outline },
    row: { padding: spacing.md, gap: 2 },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider },
    number: { ...type.headline, color: c.ink },
    body: { ...type.subhead, color: c.ink },
    small: { ...type.footnote, color: c.muted },
    actions: { flexDirection: 'row', gap: spacing.lg },
    action: { minHeight: 44, justifyContent: 'center' },
    actionText: { ...type.subhead, fontWeight: '600', textDecorationLine: 'underline' },
    empty: { ...type.subhead, color: c.muted, textAlign: 'center', paddingVertical: spacing.lg },
  });
