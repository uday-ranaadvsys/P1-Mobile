import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Text } from '@/components/AppText';
import { Button } from '@/components/Button';
import { FullScreenModal } from '@/components/FullScreenModal';
import { ScreenTitle } from '@/components/ScreenTitle';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

export type PickRow = {
  id: string;
  title: string;
  /** Short lines under the title (date, orders, items). */
  notes: string[];
  /** Why it can't be picked with the others; greyed when set. */
  blocked?: string | null;
  /** What the search box matches, besides the title and notes. */
  search?: string;
};

/**
 * A full-screen "pick several" list (the web's "+ Multiple DC" and "+ Multiple SO" side panels): search, tick rows,
 * then Add. `rows` undefined = still loading.
 */
export function MultiPickSheet({ visible, title, description, rows, searchPlaceholder, emptyText, noMatchText, addText, blockedFor, onAdd, onClose }: {
  visible: boolean; title: string; description: string; rows: PickRow[] | undefined; searchPlaceholder: string; emptyText: string; noMatchText: string; addText: string;
  /** Why a row can't join the ones already ticked (greys it). */
  blockedFor?: (id: string, picked: string[]) => string | null;
  onAdd: (ids: string[]) => void; onClose: () => void;
}) {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const [picked, setPicked] = useState<string[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!visible) {
      setPicked([]);
      setSearch('');
    }
  }, [visible]);

  const q = search.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => !q || [r.title, ...r.notes, r.search ?? ''].join(' ').toLowerCase().includes(q));

  return (
    <FullScreenModal visible={visible} onClose={onClose}>
      <View style={styles.head}>
        <ScreenTitle back="Back" onBack={onClose} title={title} />
        <Text style={styles.small}>{description}</Text>
        <View style={styles.search}>
          <Ionicons name="search" size={18} color={colors.muted} />
          <TextInput value={search} onChangeText={setSearch} placeholder={searchPlaceholder} placeholderTextColor={colors.placeholder} style={styles.input} autoCorrect={false} autoCapitalize="none" accessibilityLabel={searchPlaceholder} />
        </View>
      </View>
      <FlatList
        data={shown}
        keyExtractor={(r) => r.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: spacing.md }}
        renderItem={({ item }) => {
          const on = picked.includes(item.id);
          const blocked = item.blocked ?? (on ? null : blockedFor?.(item.id, picked) ?? null);
          return (
            <Pressable
              onPress={() => setPicked((p) => (on ? p.filter((x) => x !== item.id) : [...p, item.id]))}
              disabled={Boolean(blocked)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on, disabled: Boolean(blocked) }}
              style={({ pressed }) => [styles.row, blocked ? { opacity: 0.45 } : null, pressed && { opacity: 0.6 }]}
            >
              <Ionicons name={on ? 'checkbox' : 'square-outline'} size={26} color={on ? colors.brandText : colors.muted} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name}>{item.title}</Text>
                {item.notes.map((note) => <Text key={note} style={styles.small}>{note}</Text>)}
                {blocked ? <Text style={[styles.small, { color: colors.warnText }]}>{blocked}</Text> : null}
              </View>
            </Pressable>
          );
        }}
        ListEmptyComponent={rows === undefined ? <ActivityIndicator style={{ margin: spacing.lg }} color={colors.brandText} /> : <Text style={styles.empty}>{rows.length ? noMatchText : emptyText}</Text>}
      />
      <View style={styles.bar}>
        <Button title={picked.length ? `${addText} (${picked.length})` : addText} disabled={picked.length === 0} onPress={() => onAdd(picked)} />
      </View>
    </FullScreenModal>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    head: { paddingHorizontal: spacing.md, paddingTop: spacing.md, gap: spacing.sm },
    search: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, paddingHorizontal: spacing.md },
    input: { ...type.body, flex: 1, color: c.ink, fontFamily: 'Inter_400Regular', paddingVertical: 8 },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, minHeight: 56, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.divider },
    name: { ...type.headline, color: c.ink },
    small: { ...type.footnote, color: c.muted },
    empty: { ...type.subhead, color: c.muted, textAlign: 'center', paddingVertical: spacing.lg * 2 },
    bar: { padding: spacing.md, borderTopWidth: 1, borderTopColor: c.outline, backgroundColor: c.surface },
  });
