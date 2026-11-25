import { SYSTEM_DEFAULTS } from 'floman-shared/constants';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useThemed, type Colors } from '@/theme';
import type { SalesOrder } from '../api';
import { CLOSED_STATUSES, money } from '../text';
import { StatusPill } from './StatusPill';

/**
 * One Sales Order as a row, like the web's table row: its number and status, the customer (and city), its Customer PO
 * and delivery date, and the grand total on the right. Tap opens it.
 */
export function SalesOrderRow({ order: o, onOpen, onActions }: { order: SalesOrder; onOpen: () => void; onActions?: () => void }) {
  const styles = useThemed(makeStyles);
  const hide = useHide();
  const closed = CLOSED_STATUSES.includes(o.status);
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
        <Text style={styles.number} numberOfLines={1}>{o.soNumber}</Text>
        <Text style={styles.party} numberOfLines={1}>
          {o.vendor ? hide.text([o.vendor.name, o.vendor.city].filter(Boolean).join(' · ')) : '—'}
        </Text>
        <Text style={styles.small} numberOfLines={1}>
          {[o.customerPoNumber && o.customerPoNumber !== SYSTEM_DEFAULTS.DRAFT_CUSTOMER_PO ? `PO ${o.customerPoNumber}` : null, o.orderDate && formatDate(o.orderDate), o.deliveryDueDate && !closed ? `Due ${formatDate(o.deliveryDueDate)}` : null].filter(Boolean).join(' · ')}
        </Text>
        <StatusPill status={o.status} edited={Boolean(o.editedAt)} />
      </View>
      <View style={styles.amount}>
        <Text style={styles.total}>{hide.hidden ? hide.rupees(0) : money(o.grandTotal)}</Text>
        <Text style={styles.small}>{Number(o.taxAmount) === 0 ? 'No GST' : 'incl. GST'}</Text>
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
