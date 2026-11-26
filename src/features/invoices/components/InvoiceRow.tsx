import { INVOICE_STATUS, PAYMENT_STATUS } from 'floman-shared/statuses';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { daysAgo, formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';
import type { Invoice } from '../api';
import { money, receivedLabel } from '../text';
import { StatusPill } from './StatusPill';

/**
 * One Invoice as a row, like the web's table row: its number and status, the customer (and city), its date and due
 * date (red when late and not received), how far it is received, and the grand total on the right. Tap opens it.
 */
export function InvoiceRow({ invoice: inv, onOpen, onActions }: { invoice: Invoice; onOpen: () => void; onActions?: () => void }) {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const hide = useHide();
  const approved = inv.status === INVOICE_STATUS.APPROVED;
  const open = approved && inv.paymentStatus !== PAYMENT_STATUS.PAID;
  const late = open && inv.dueDate ? daysAgo(inv.dueDate) : 0;
  const received = approved ? receivedLabel(inv.paymentStatus) : null;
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
        <Text style={styles.number} numberOfLines={1}>{inv.invoiceNumber}</Text>
        <Text style={styles.party} numberOfLines={1}>
          {inv.vendor ? hide.text([inv.vendor.name, inv.vendor.city].filter(Boolean).join(' · ')) : '—'}
        </Text>
        <Text style={[styles.small, late > 0 && { color: colors.danger, fontWeight: '600' }]} numberOfLines={1}>
          {[formatDate(inv.invoiceDate), inv.dueDate && open ? (late > 0 ? `${late} ${late === 1 ? 'day' : 'days'} late` : `Due ${formatDate(inv.dueDate)}`) : null, inv.salesOrder?.soNumber].filter(Boolean).join(' · ')}
        </Text>
        <StatusPill status={inv.status} edited={Boolean(inv.editedAt)} />
      </View>
      <View style={styles.amount}>
        <Text style={styles.total}>{hide.hidden ? hide.rupees(0) : money(inv.grandTotal)}</Text>
        {received ? <Text style={[styles.small, inv.paymentStatus === PAYMENT_STATUS.PAID && { color: colors.receive }]}>{received}</Text> : null}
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
