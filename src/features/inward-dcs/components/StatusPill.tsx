import { INWARD_DC_STATUS } from 'floman-shared/statuses';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { type, useColors } from '@/theme';
import { statusLabel } from '../text';

/** An Inward DC's status as a dot and a word, coloured as the web's badge (draft grey, created green, waiting amber, returned red). */
export function StatusPill({ status }: { status: string }) {
  const colors = useColors();
  const tone: Record<string, string> = {
    [INWARD_DC_STATUS.DRAFT]: colors.muted,
    [INWARD_DC_STATUS.CREATED]: colors.receive,
    [INWARD_DC_STATUS.PENDING_APPROVAL]: colors.warnText,
    [INWARD_DC_STATUS.RETURNED]: colors.danger,
    [INWARD_DC_STATUS.CANCELLED]: colors.muted,
  };
  const color = tone[status] ?? colors.muted;
  const label = statusLabel(status);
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
