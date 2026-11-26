import { Ionicons } from '@expo/vector-icons';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DC_TYPE, DC_TYPE_LABEL, LIST_FILTER, LIST_SORT, PAGINATION } from 'floman-shared/constants';
import { DC_STATUS } from 'floman-shared/statuses';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, TextInput, View } from 'react-native';
import { Text } from '@/components/AppText';
import { Button } from '@/components/Button';
import { OptionSheet } from '@/components/OptionSheet';
import { Centered } from '@/components/Screen';
import { ScreenTitle } from '@/components/ScreenTitle';
import { ErrorText } from '@/components/Text';
import { listDeliveryChallans, type DcStats } from '@/features/delivery-challans/api';
import { QuotationFilterSheet as OrderFilterSheet, DEFAULT_QUOTATION_FILTERS as DEFAULT_FILTERS, activeFilterCount, type QuotationFilterState as FilterState } from '@/features/quotations/components/QuotationFilterSheet';
import { PartySheet } from '@/features/parties/components/PartySheet';
import { DcRow } from '@/features/delivery-challans/components/DcRow';
import { useDcActions } from '@/features/delivery-challans/useDcActions';
import { useHide } from '@/lib/privacy';
import { statusLabel } from '@/features/delivery-challans/text';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

/** The status pills, in the order a challan moves (All first). The server counts only some of them. */
const STATUS_PILLS: { value: string; stat?: keyof DcStats; label?: string }[] = [
  { value: LIST_FILTER.ALL, stat: 'total' },
  { value: DC_STATUS.DRAFT },
  { value: DC_STATUS.CREATED },
  { value: DC_STATUS.PENDING_APPROVAL },
  { value: DC_STATUS.RETURNED },
  { value: DC_STATUS.PENDING_RETURN, stat: 'pendingReturn', label: 'Awaiting return' },
  { value: DC_STATUS.PARTIALLY_RETURNED },
  { value: DC_STATUS.FULLY_RETURNED, stat: 'fullyReturned' },
  { value: DC_STATUS.CANCELLED, stat: 'cancelled' },
];

/** The type pills (All first), with the counts the web's cards show. */
const TYPE_PILLS: { value: string; stat: keyof DcStats; label: string }[] = [
  { value: LIST_FILTER.ALL, stat: 'total', label: 'All types' },
  { value: DC_TYPE.RETURNABLE, stat: 'returnable', label: DC_TYPE_LABEL.RETURNABLE },
  { value: DC_TYPE.NON_RETURNABLE, stat: 'nonReturnable', label: DC_TYPE_LABEL.NON_RETURNABLE },
];

// The choices and their words are the web's (client features/delivery-challans/pages/DeliveryChallans.tsx).
const SORT_OPTIONS = [
  { value: LIST_SORT.NEWEST, label: 'Newest' },
  { value: LIST_SORT.OLDEST, label: 'Oldest' },
  { value: LIST_SORT.AMOUNT_HIGH, label: 'Value, high to low' },
  { value: LIST_SORT.AMOUNT_LOW, label: 'Value, low to high' },
  { value: LIST_SORT.DUE_SOONEST, label: 'Return due, soonest' },
];

/**
 * Outward DCs: a title with the way back to Sales, search and filters, swipeable status and type pills (All first),
 * then every challan as a row. Tap opens one; the red + in the tab bar makes a new one.
 */
export default function DeliveryChallans() {
  const router = useRouter();
  const styles = useThemed(makeStyles);
  const colors = useColors();

  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string>(LIST_FILTER.ALL);
  const [dcType, setDcType] = useState<string>(LIST_FILTER.ALL);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [filterSheet, setFilterSheet] = useState(false);
  const [sortSheet, setSortSheet] = useState(false);
  const [customerSheet, setCustomerSheet] = useState(false);
  const hide = useHide();
  // Long-press a row (or ⋯ on its detail): Edit, Duplicate, View history, Cancel, Restore.
  const actions = useDcActions();

  // Search as you type (a moment after the last key).
  useEffect(() => {
    const t = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(t);
  }, [typed]);

  const query = useInfiniteQuery({
    queryKey: ['delivery-challans', { search, status, dcType, ...filters }],
    initialPageParam: PAGINATION.DEFAULT_PAGE as number,
    queryFn: ({ pageParam }) =>
      listDeliveryChallans(pageParam, PAGINATION.DEFAULT_LIMIT, {
        search: search || undefined,
        status: status !== LIST_FILTER.ALL ? status : undefined,
        type: dcType !== LIST_FILTER.ALL ? dcType : undefined,
        sort: filters.sort,
        amount: filters.amount !== LIST_FILTER.ALL ? filters.amount : undefined,
        from: filters.from || undefined,
        to: filters.to || undefined,
        vendorId: filters.customer?.id,
      }),
    // Keep the list on screen while a new search loads, so typing in the search box is never interrupted.
    placeholderData: keepPreviousData,
    getNextPageParam: (last) => (last.meta && last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined),
  });

  const rows = query.data?.pages.flatMap((p) => p.rows) ?? [];
  const stats = query.data?.pages[0]?.meta?.stats as DcStats | undefined;
  const matching = query.data?.pages[0]?.meta?.total ?? 0;
  const filterCount = activeFilterCount(filters) + (dcType !== LIST_FILTER.ALL ? 1 : 0);
  const label = (value: string) => (value === LIST_FILTER.ALL ? 'All' : statusLabel(value));
  const pillLabel = (p: { value: string; label?: string }) => p.label ?? label(p.value);

  const header = (
    <View style={styles.header}>
      <ScreenTitle
        back="Sales"
        title="Outward DCs"
        right={
          <Pressable onPress={() => void query.refetch()} accessibilityRole="button" accessibilityLabel="Refresh" style={({ pressed }) => [styles.square, pressed && { opacity: 0.6 }]}>
            {query.isRefetching ? <ActivityIndicator color={colors.muted} /> : <Ionicons name="refresh" size={22} color={colors.ink} />}
          </Pressable>
        }
      />


      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={20} color={colors.muted} />
          <TextInput
            value={typed}
            onChangeText={setTyped}
            placeholder="Search in Outward DCs…"
            placeholderTextColor={colors.placeholder}
            style={styles.searchInput}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            accessibilityLabel="Search Outward DCs"
          />
          {typed ? (
            <Pressable onPress={() => setTyped('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={() => setFilterSheet(true)}
          accessibilityRole="button"
          accessibilityLabel={filterCount ? `Filters, ${filterCount} on` : 'Filters'}
          style={({ pressed }) => [styles.square, pressed && { opacity: 0.6 }]}
        >
          <Ionicons name="options-outline" size={22} color={colors.ink} />
          {filterCount > 0 ? <View style={styles.badge}><Text style={styles.badgeText}>{filterCount}</Text></View> : null}
        </Pressable>
      </View>

      <FlatList
        horizontal
        showsHorizontalScrollIndicator={false}
        data={STATUS_PILLS}
        keyExtractor={(p) => p.value}
        // Pills line up with the content and scroll out to the screen edge.
        style={styles.chips}
        contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.md }}
        renderItem={({ item }) => {
          const active = status === item.value;
          const count = item.stat ? stats?.[item.stat] : undefined;
          return (
            <Pressable
              onPress={() => setStatus(item.value)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && { opacity: 0.6 }]}
            >
              <Text style={styles.chipText}>
                {pillLabel(item)}
                {typeof count === 'number' ? <Text style={{ color: colors.muted, fontWeight: '400' }}> {count}</Text> : null}
              </Text>
            </Pressable>
          );
        }}
      />

      <FlatList
        horizontal
        showsHorizontalScrollIndicator={false}
        data={TYPE_PILLS}
        keyExtractor={(p) => p.value}
        style={styles.chips}
        contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.md }}
        renderItem={({ item }) => {
          const active = dcType === item.value;
          const count = stats?.[item.stat];
          return (
            <Pressable
              onPress={() => setDcType(item.value)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && { opacity: 0.6 }]}
            >
              <Text style={styles.chipText}>
                {item.label}
                {typeof count === 'number' ? <Text style={{ color: colors.muted, fontWeight: '400' }}> {count}</Text> : null}
              </Text>
            </Pressable>
          );
        }}
      />

      {filters.customer ? (
        <View style={styles.chipRow}>
          <Pressable
            onPress={() => setFilters({ ...filters, customer: null })}
            accessibilityRole="button"
            accessibilityLabel={`Remove the customer filter: ${filters.customer.name}`}
            style={({ pressed }) => [styles.filterChip, pressed && { opacity: 0.6 }]}
          >
            <Text style={styles.filterChipText} numberOfLines={1}>Customer: {hide.text(filters.customer.name)}</Text>
            <Ionicons name="close" size={16} color={colors.muted} />
          </Pressable>
        </View>
      ) : null}

      <View style={styles.meta}>
        <Text style={styles.metaText}>
          {matching} {matching === 1 ? 'Outward DC' : 'Outward DCs'} · <Text style={styles.metaBold}>{label(status)}</Text>
        </Text>
        <Pressable onPress={() => setSortSheet(true)} accessibilityRole="button" accessibilityLabel="Sort" style={({ pressed }) => [styles.sort, pressed && { opacity: 0.6 }]}>
          <Text style={styles.metaText}>
            Sort: <Text style={styles.metaBold}>{SORT_OPTIONS.find((o) => o.value === filters.sort)?.label}</Text> ▾
          </Text>
        </Pressable>
      </View>
    </View>
  );

  if (query.isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (query.error) {
    return (
      <Centered>
        <ErrorText message={query.error instanceof Error ? query.error.message : null} />
        <Button title="Try again" tone="secondary" onPress={() => void query.refetch()} />
      </Centered>
    );
  }

  return (
    <>
      <FlatList
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={styles.list}
        data={rows}
        keyExtractor={(o) => o.id}
        ListHeaderComponent={header}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        renderItem={({ item }) => (
          <DcRow dc={item} onOpen={() => router.push({ pathname: '/sales/delivery-challans/[id]', params: { id: item.id } })} onActions={() => actions.open(item)} />
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No Outward DC Records Found</Text>
            <Text style={styles.emptyText}>
              {search || filterCount || status !== LIST_FILTER.ALL ? 'No Outward DCs match your current search or filters.' : 'No Outward DCs created yet. Tap + to make your first Outward DC.'}
            </Text>
          </View>
        }
        ListFooterComponent={query.isFetchingNextPage ? <ActivityIndicator style={{ margin: spacing.md }} color={colors.brandText} /> : undefined}
        onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && void query.fetchNextPage()}
        onEndReachedThreshold={0.5}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={() => void query.refetch()} tintColor={colors.brandText} />}
      />
      <OrderFilterSheet
        visible={filterSheet}
        value={filters}
        onChange={setFilters}
        // The customer list opens once this sheet has closed (a phone can't show two at once).
        onPickCustomer={() => {
          setFilterSheet(false);
          setTimeout(() => setCustomerSheet(true), 400);
        }}
        onClose={() => setFilterSheet(false)}
      />
      <PartySheet visible={customerSheet} title="Customer" selectedId={filters.customer?.id} onPick={(p) => setFilters({ ...filters, customer: { id: p.id, name: p.name } })} onClose={() => setCustomerSheet(false)} />
      {actions.sheets}
      <OptionSheet visible={sortSheet} title="Sort" options={SORT_OPTIONS} value={filters.sort} onSelect={(sort) => setFilters({ ...filters, sort })} onClose={() => setSortSheet(false)} />
    </>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    list: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg * 2 },
    header: { gap: spacing.md, marginBottom: spacing.sm },
    square: { width: 48, height: 48, borderRadius: 12, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' },
    searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, paddingHorizontal: spacing.md },
    searchInput: { ...type.body, flex: 1, color: c.ink, fontFamily: 'Inter_400Regular', paddingVertical: 10 },
    badge: { position: 'absolute', top: -6, right: -6, minWidth: 20, height: 20, borderRadius: 10, backgroundColor: c.brand, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
    badgeText: { ...type.footnoteBold, color: '#FFFFFF' },
    chips: { marginHorizontal: -spacing.md, flexGrow: 0 },
    chip: { minHeight: 44, paddingHorizontal: spacing.md, borderRadius: 22, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, justifyContent: 'center' },
    chipActive: { borderColor: c.brandText, backgroundColor: c.brandTint },
    chipText: { ...type.subhead, fontWeight: '600', color: c.ink },
    chipRow: { flexDirection: 'row' },
    filterChip: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44, maxWidth: '100%', paddingHorizontal: spacing.md, borderRadius: 22, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface },
    filterChipText: { ...type.subhead, fontWeight: '600', color: c.ink, flexShrink: 1 },
    meta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 32 },
    metaText: { ...type.subhead, color: c.muted },
    metaBold: { color: c.ink, fontWeight: '700' },
    sort: { minHeight: 44, justifyContent: 'center' },
    separator: { height: StyleSheet.hairlineWidth, backgroundColor: c.divider },
    empty: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.lg * 2 },
    emptyTitle: { ...type.headline, color: c.ink },
    emptyText: { ...type.subhead, color: c.muted, textAlign: 'center' },
  });
