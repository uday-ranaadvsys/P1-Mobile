import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useThemed, type Colors } from '@/theme';
import type { InwardDc } from '../api';
import { customerDcNumbers, money } from '../text';
import { StatusPill } from './StatusPill';

/**
 * One Inward DC as a row, like the web's table: its number (and the Sales Order it is for), the customer, its date and
 * the customer's challan numbers, how many items, and its value on the right. Tap opens it.
 */
export function IdcRow({ idc, onOpen, onActions }: { idc: InwardDc; onOpen: () => void; onActions?: () => void }) {
  const styles = useThemed(makeStyles);
  const hide = useHide();
  const dcs = customerDcNumbers(idc.items);
  const count = idc.items?.length ?? 0;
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
        <Text style={styles.number} numberOfLines={1}>
          {idc.idcNumber}
          {idc.salesOrder ? <Text style={styles.small}>{`  For ${idc.salesOrder.soNumber}`}</Text> : null}
        </Text>
        <Text style={styles.party} numberOfLines={1}>{idc.vendor ? hide.text([idc.vendor.name, idc.vendor.city].filter(Boolean).join(' · ')) : '—'}</Text>
        <Text style={styles.small} numberOfLines={1}>
          {[formatDate(idc.idcDate), dcs && `Customer DC: ${dcs}`, `${count} ${count === 1 ? 'item' : 'items'}`].filter(Boolean).join(' · ')}
        </Text>
        <StatusPill status={idc.status} />
      </View>
      <View style={styles.amount}>
        <Text style={styles.total}>{Number(idc.totalValue) ? (hide.hidden ? hide.rupees(0) : money(idc.totalValue)) : '—'}</Text>
        <Text style={styles.small}>value</Text>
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
    small: { ...type.footnote, color: c.muted, fontWeight: '400' },
    amount: { alignItems: 'flex-end', gap: 2 },
    total: { ...type.headline, color: c.ink },
  });
