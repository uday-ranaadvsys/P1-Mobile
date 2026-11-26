import { Ionicons } from '@expo/vector-icons';
import { EDIT_EXTRA_CHOICE } from 'floman-shared/constants';
import { cancelPlan, type ReceivedPayment } from 'floman-shared/payments';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { Button } from '@/components/Button';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

/** The words of the money choice: an invoice's (received, Credit Note: EDIT_APPROVED_TEXT) or a GRN's (paid, Debit Note: GRN_EDIT_TEXT). */
export type ExtraPaidText = {
  panelTitle: (paid: string, total: string) => string;
  panelAsk: (extra: string) => string;
  choiceAdvance: (extra: string) => string;
  CHOICE_CANCEL: string;
  alsoPays: (others: string[]) => string;
  CHOICE_NOTE: string;
  OPEN_NOTE: string;
};

/**
 * An approved invoice (or GRN) edited to less than was received (or paid) (decided 2026-11-06): what happens to the
 * extra, just above the save bar (the web's ExtraPaidPanel). Nothing is picked for the user; saving waits for a choice.
 * The extra comes off the latest payments first (shared/payments.ts, the same as the server). "Make a note instead"
 * never saves the edit: it opens the note form (`onOpenNote`); without one (Credit Notes are not on the phone yet) that
 * choice is greyed with `noteHint`.
 */
export function ExtraPaidPanel({ text, noteChoice, received, total, extra, format, payments, value, onChange, onOpenNote, noteHint }: {
  text: ExtraPaidText; noteChoice: string; received: string; total: string; extra: number; format: (value: number) => string; payments: ReceivedPayment[];
  value: string | null; onChange: (choice: string) => void; onOpenNote?: () => void; noteHint?: string;
}) {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const others = [...new Set(cancelPlan(payments, extra).flatMap((p) => p.otherDocuments))];
  const choices: { value: string; label: string; note?: string; disabled?: boolean }[] = [
    { value: EDIT_EXTRA_CHOICE.ADVANCE, label: text.choiceAdvance(format(extra)) },
    { value: EDIT_EXTRA_CHOICE.CANCEL_PAYMENTS, label: text.CHOICE_CANCEL, ...(others.length && { note: text.alsoPays(others) }) },
    { value: noteChoice, label: text.CHOICE_NOTE, ...(!onOpenNote && { note: noteHint, disabled: true }) },
  ];
  return (
    <View style={[styles.panel, { borderColor: colors.warnText }]}>
      <View style={styles.head}>
        <Ionicons name="alert-circle" size={18} color={colors.warnText} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title}>{text.panelTitle(received, total)}</Text>
          <Text style={styles.small}>{text.panelAsk(format(extra))}</Text>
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
      {value === noteChoice && onOpenNote ? <Button title={text.OPEN_NOTE} tone="secondary" onPress={onOpenNote} /> : null}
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
