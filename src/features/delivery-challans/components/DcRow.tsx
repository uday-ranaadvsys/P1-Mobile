import { DC_TYPE, DC_TYPE_LABEL } from 'floman-shared/constants';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { daysAgo, formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';
import type { DeliveryChallan } from '../api';
import { money, OUT_DC_STATUSES } from '../text';
import { StatusPill } from './StatusPill';

/**
 * One Outward DC as a row, like the web's table row: its number and status, the customer (and city), its date, type
 * and (while goods are out on a Returnable DC) the return date, and its value on the right. Tap opens it.
 */
export function DcRow({ dc, onOpen, onActions }: { dc: DeliveryChallan; onOpen: () => void; onActions?: () => void }) {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const hide = useHide();
  const out = dc.type === DC_TYPE.RETURNABLE && OUT_DC_STATUSES.includes(dc.status) && dc.validityDate;
  const late = out ? daysAgo(dc.validityDate as string) : 0;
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
        <Text style={styles.number} numberOfLines={1}>{dc.dcNumber}</Text>
        <Text style={styles.party} numberOfLines={1}>
          {dc.vendor ? hide.text([dc.vendor.name, dc.vendor.city].filter(Boolean).join(' · ')) : '—'}
        </Text>
        <Text style={styles.small} numberOfLines={1}>
          {[formatDate(dc.dcDate), DC_TYPE_LABEL[dc.type as keyof typeof DC_TYPE_LABEL] ?? dc.type, dc.salesOrder?.soNumber].filter(Boolean).join(' · ')}
        </Text>
        {out ? (
          <Text style={[styles.small, late > 0 && { color: colors.danger, fontWeight: '600' }]} numberOfLines={1}>
            {late > 0 ? `Return was due ${formatDate(dc.validityDate)}` : `Return due ${formatDate(dc.validityDate)}`}
          </Text>
        ) : null}
        <StatusPill status={dc.status} edited={Boolean(dc.editedAt)} />
      </View>
      <View style={styles.amount}>
        <Text style={styles.total}>{hide.hidden ? hide.rupees(0) : money(dc.totalValue)}</Text>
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
    small: { ...type.footnote, color: c.muted },
    amount: { alignItems: 'flex-end', gap: 2 },
    total: { ...type.headline, color: c.ink },
  });
