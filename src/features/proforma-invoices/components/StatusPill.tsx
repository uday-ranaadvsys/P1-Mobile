import { PROFORMA_STATUS } from 'floman-shared/statuses';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { type, useColors } from '@/theme';
import { statusLabel } from '../text';

/** A Proforma's status as a dot and a word, coloured as the web's badge (draft grey, waiting amber, approved blue, converted green). */
export function StatusPill({ status, edited }: { status: string; edited?: boolean }) {
  const colors = useColors();
  const tone: Record<string, string> = {
    [PROFORMA_STATUS.DRAFT]: colors.muted,
    [PROFORMA_STATUS.PENDING_APPROVAL]: colors.warnText,
    [PROFORMA_STATUS.RETURNED]: colors.danger,
    [PROFORMA_STATUS.APPROVED]: colors.brandText,
    [PROFORMA_STATUS.CONVERTED]: colors.receive,
    [PROFORMA_STATUS.CANCELLED]: colors.muted,
  };
  const color = tone[status] ?? colors.muted;
  // Edited after approval and waiting again: its own words, as on the web.
  const label = status === PROFORMA_STATUS.PENDING_APPROVAL && edited ? 'Edited, waiting for approval' : statusLabel(status);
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
