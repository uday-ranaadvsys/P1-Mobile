import { DC_STATUS } from 'floman-shared/statuses';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { type, useColors } from '@/theme';
import { statusLabel } from '../text';

/** An Outward DC's status as a dot and a word, coloured as the web's badge (draft grey, waiting amber, out blue, back green). */
export function StatusPill({ status, edited }: { status: string; edited?: boolean }) {
  const colors = useColors();
  const tone: Record<string, string> = {
    [DC_STATUS.DRAFT]: colors.muted,
    [DC_STATUS.CREATED]: colors.brandText,
    [DC_STATUS.PENDING_APPROVAL]: colors.warnText,
    [DC_STATUS.RETURNED]: colors.danger,
    [DC_STATUS.PENDING_RETURN]: colors.warnText,
    [DC_STATUS.PARTIALLY_RETURNED]: colors.warnText,
    [DC_STATUS.FULLY_RETURNED]: colors.receive,
    [DC_STATUS.CANCELLED]: colors.muted,
  };
  const color = tone[status] ?? colors.muted;
  // Edited after it was sent and waiting again: its own words, as on the web.
  const label = status === DC_STATUS.PENDING_APPROVAL && edited ? 'Edited, waiting for approval' : statusLabel(status);
  return (
    <View style={styles.row} accessible accessibilityLabel={`Status: ${label}`}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[type.footnoteBold, { color }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
