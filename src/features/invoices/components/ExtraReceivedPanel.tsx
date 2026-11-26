import { Ionicons } from '@expo/vector-icons';
import { EDIT_APPROVED_TEXT, EDIT_EXTRA_CHOICE } from 'floman-shared/constants';
import { cancelPlan, type ReceivedPayment } from 'floman-shared/payments';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

/**
 * An approved invoice edited to less than was received (decided 2026-11-06): what happens to the extra, just above the
 * save bar. Nothing is picked for the user; saving waits for a choice. The extra comes off the latest payments first
 * (shared/payments.ts, the same as the server). "Make a Credit Note instead" is on the web until Credit Notes are on
 * the phone, so it is shown greyed with that hint.
 */
export function ExtraReceivedPanel({ received, total, extra, format, payments, value, onChange }: {
  received: string; total: string; extra: number; format: (value: number) => string; payments: ReceivedPayment[];
  value: string | null; onChange: (choice: string) => void;
}) {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const others = [...new Set(cancelPlan(payments, extra).flatMap((p) => p.otherDocuments))];
  const choices: { value: string; label: string; note?: string; disabled?: boolean }[] = [
    { value: EDIT_EXTRA_CHOICE.ADVANCE, label: EDIT_APPROVED_TEXT.choiceAdvance(format(extra)) },
    { value: EDIT_EXTRA_CHOICE.CANCEL_PAYMENTS, label: EDIT_APPROVED_TEXT.CHOICE_CANCEL, ...(others.length && { note: EDIT_APPROVED_TEXT.alsoPays(others) }) },
    { value: EDIT_EXTRA_CHOICE.CREDIT_NOTE, label: EDIT_APPROVED_TEXT.CHOICE_CREDIT_NOTE, note: 'Credit Notes are on the web for now.', disabled: true },
  ];
  return (
    <View style={[styles.panel, { borderColor: colors.warnText }]}>
      <View style={styles.head}>
        <Ionicons name="alert-circle" size={18} color={colors.warnText} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title}>{EDIT_APPROVED_TEXT.panelTitle(received, total)}</Text>
          <Text style={styles.small}>{EDIT_APPROVED_TEXT.panelAsk(format(extra))}</Text>
        </View>
      </View>
      <View accessibilityRole="radiogroup" style={{ gap: spacing.xs }}>
        {choices.map((c) => {
          const on = value === c.value;
          return (
            <Pressable
              key={c.value}
              onPress={() => !c.disabled && onChange(c.value)}
              disabled={c.disabled}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: c.disabled }}
              style={[styles.choice, c.disabled && { opacity: 0.5 }]}
            >
              <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? colors.brandText : colors.muted} />
              <View style={{ flex: 1 }}>
                <Text style={styles.body}>{c.label}</Text>
                {c.note ? <Text style={[styles.small, { color: colors.warnText }]}>{c.note}</Text> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    panel: { borderWidth: 1, borderRadius: 12, padding: spacing.md, gap: spacing.sm, backgroundColor: c.surface },
    head: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
    title: { ...type.subhead, fontWeight: '600', color: c.ink },
    body: { ...type.subhead, color: c.ink },
    small: { ...type.footnote, color: c.muted },
    choice: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, minHeight: 44, paddingVertical: spacing.xs },
  });
