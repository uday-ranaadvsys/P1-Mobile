import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SheetModal } from '@/components/SheetModal';
import { Text } from '@/components/AppText';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

/**
 * `disabled` + `hint`: shown greyed with the reason underneath (the web's greyed menu entry with a hint on hover).
 * `children`: a submenu that opens in the same sheet (the web's "Convert ▸").
 */
export type SheetAction = { label: string; onPress: () => void; destructive?: boolean; disabled?: boolean; hint?: string; children?: SheetAction[] };

/**
 * A row's actions in a bottom sheet (the web's ⋮ menu): each is 52 pt tall, a destructive one is red, and a circled X at the top
 * right closes it. Android's alert can only show three buttons, so menus with more use this. A long menu scrolls.
 */
export function ActionSheet({ visible, title, actions, onClose }: { visible: boolean; title?: string; actions: SheetAction[]; onClose: () => void }) {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const { height } = useWindowDimensions();
  // The submenu that is open, by its label (the actions are rebuilt on every render).
  const [openLabel, setOpenLabel] = useState<string | null>(null);
  const sub = actions.find((a) => a.label === openLabel && a.children) ?? null;
  const rows = sub?.children ?? actions;

  const close = () => {
    setOpenLabel(null);
    onClose();
  };

  return (
    <SheetModal visible={visible} transparent animationType="fade" onRequestClose={() => (sub ? setOpenLabel(null) : close())}>
      <View style={styles.root}>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" />
        <View style={[styles.sheet, { maxHeight: height * 0.85 }]}>
          <View style={styles.head}>
            {sub ? (
              <Pressable onPress={() => setOpenLabel(null)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back" style={({ pressed }) => [styles.back, pressed && { opacity: 0.6 }]}>
                <Ionicons name="chevron-back" size={26} color={colors.muted} />
              </Pressable>
            ) : null}
            <Text style={styles.title} numberOfLines={1}>{sub ? sub.label : title ?? ''}</Text>
            <Pressable onPress={close} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close" style={({ pressed }) => [styles.close, pressed && { opacity: 0.6 }]}>
              <Ionicons name="close-circle" size={30} color={colors.muted} />
            </Pressable>
          </View>
          <ScrollView bounces={false}>
            {rows.map((a) => (
              <Pressable
                key={a.label}
                onPress={() => {
                  if (a.disabled) return;
                  if (a.children) return setOpenLabel(a.label);
                  close();
                  a.onPress();
                }}
                accessibilityRole="button"
                accessibilityState={{ disabled: Boolean(a.disabled) }}
                style={({ pressed }) => [styles.row, a.disabled && { opacity: 0.45 }, pressed && !a.disabled && { opacity: 0.6 }]}
              >
                <View style={styles.line}>
                  <Text style={[styles.rowText, a.destructive && { color: colors.danger }]}>{a.label}</Text>
                  {a.children ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
                </View>
                {a.disabled && a.hint ? <Text style={styles.hint}>{a.hint}</Text> : null}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </View>
    </SheetModal>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    root: { flex: 1, justifyContent: 'flex-end' },
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.45)' },
    sheet: { backgroundColor: c.surface, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingBottom: spacing.lg, paddingTop: spacing.sm },
    head: { minHeight: 48, justifyContent: 'center' },
    title: { ...type.footnoteBold, color: c.muted, textAlign: 'center', paddingHorizontal: 56 },
    close: { position: 'absolute', right: spacing.sm, top: 4, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    back: { position: 'absolute', left: spacing.sm, top: 4, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    row: { minHeight: 52, justifyContent: 'center', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider },
    line: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    rowText: { ...type.body, color: c.ink },
    hint: { ...type.footnote, color: c.muted, textAlign: 'center', marginTop: 2 },
  });
