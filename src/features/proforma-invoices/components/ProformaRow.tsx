import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { daysLeft } from '@/features/quotations/text';
import { formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useThemed, type Colors } from '@/theme';
import type { Proforma } from '../api';
import { CLOSED_STATUSES, money } from '../text';
import { StatusPill } from './StatusPill';

/**
 * One Proforma as a row, like the web's table row: its number and status, the customer (and city), its date, how long
 * it stays valid and what it was made from, and the grand total on the right. Tap opens it.
 */
export function ProformaRow({ proforma: p, onOpen, onActions }: { proforma: Proforma; onOpen: () => void; onActions?: () => void }) {
  const styles = useThemed(makeStyles);
  const hide = useHide();
  const closed = CLOSED_STATUSES.includes(p.status);
  return (
    <Pressable
      onPress={onOpen}
      onLongPress={onActions}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityHint={onActions ? 'Press and hold for actions' : undefined}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
    >
      <View style={styles.body}>
        <Text style={styles.number} numberOfLines={1}>{p.proformaNumber}</Text>
        <Text style={styles.party} numberOfLines={1}>
          {p.vendor ? hide.text([p.vendor.name, p.vendor.city].filter(Boolean).join(' · ')) : '—'}
        </Text>
        <Text style={styles.small} numberOfLines={1}>
          {[formatDate(p.proformaDate), p.validUntil && !closed ? `Valid until ${formatDate(p.validUntil)} · ${daysLeft(p.validUntil)}` : null, p.quotation?.quotationNumber ?? p.salesOrder?.soNumber].filter(Boolean).join(' · ')}
        </Text>
        <StatusPill status={p.status} edited={Boolean(p.editedAt)} />
      </View>
      <View style={styles.amount}>
        <Text style={styles.total}>{hide.hidden ? hide.rupees(0) : money(p.grandTotal)}</Text>
        <Text style={styles.small}>{Number(p.taxAmount) === 0 ? 'No GST' : 'incl. GST'}</Text>
      </View>
    </Pressable>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, paddingVertical: spacing.md, minHeight: 72 },
    body: { flex: 1, gap: 3 },
    number: { ...type.headline, color: c.ink },
    party: { ...type.subhead, color: c.ink },
    small: { ...type.footnote, color: c.muted },
    amount: { alignItems: 'flex-end', gap: 2 },
    total: { ...type.headline, color: c.ink },
  });
