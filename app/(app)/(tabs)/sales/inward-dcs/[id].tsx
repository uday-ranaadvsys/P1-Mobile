import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { DC_TYPE, REFERENCE_LABEL, referenceText } from 'floman-shared/constants';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { DC_STATUS, INVOICE_STATUS, INWARD_DC_STATUS } from 'floman-shared/statuses';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { Button } from '@/components/Button';
import { InfoRow } from '@/components/InfoRow';
import { Centered } from '@/components/Screen';
import { ScreenTitle } from '@/components/ScreenTitle';
import { ErrorText } from '@/components/Text';
import { SectionHeader } from '@/components/FormParts';
import { useSession } from '@/features/auth/session';
import { getInwardDc } from '@/features/inward-dcs/api';
import { StatusPill } from '@/features/inward-dcs/components/StatusPill';
import { money } from '@/features/inward-dcs/text';
import { useIdcActions } from '@/features/inward-dcs/useIdcActions';
import { listCustomFields } from '@/features/quotations/api';
import { HistoryTimeline } from '@/features/quotations/components/HistoryTimeline';
import { formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

const TAB = { ITEMS: 'items', DETAILS: 'details', HISTORY: 'history' } as const;
type Tab = (typeof TAB)[keyof typeof TAB];

const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.INWARD_DC];

/**
 * One Inward DC, as the web's side panel: what to do next, then Items (with Pending · Used · Balance per line and the
 * Outward DCs and invoices that took its material), Details (customer, Sales Order, project, custom fields, notes,
 * challans) and History.
 */
export default function InwardDcDetail() {
  const { id, tab: tabParam } = useLocalSearchParams<{ id: string; tab?: string }>();
  const router = useRouter();
  const { can } = useSession();
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const hide = useHide();
  const [tab, setTab] = useState<Tab>(tabParam === TAB.HISTORY ? TAB.HISTORY : TAB.ITEMS);
  const actions = useIdcActions({ onHistory: () => setTab(TAB.HISTORY) });

  const { data: idc, error, isLoading, refetch } = useQuery({ queryKey: ['inward-dc', id], queryFn: () => getInwardDc(id!) });
  const fields = useQuery({ queryKey: ['custom-fields', DOCUMENT_TYPE.INWARD_DC], queryFn: () => listCustomFields(DOCUMENT_TYPE.INWARD_DC), retry: false });
  const canViewConfidential = can(PERMISSIONS.DOCUMENTS.VIEW_PRICING);

  // Back from the review screen or an edit: show what it changed.
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  if (isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (error || !idc) {
    return (
      <Centered>
        <ErrorText message={error instanceof Error ? error.message : `${NAME} not found`} />
        <Button title="Try again" tone="secondary" onPress={() => void refetch()} />
      </Centered>
    );
  }

  const canApprove = can(PERMISSIONS.INWARD_DCS.APPROVE);
  const amount = (v: number | string | null | undefined) => (hide.hidden ? hide.rupees(0) : money(v));

  // What to do now (the web's "next step" card, in its words).
  const nextStep = ((): { title: string; body: string } | null => {
    switch (idc.status) {
      case INWARD_DC_STATUS.DRAFT:
        return { title: 'Finish it and create it', body: 'Edit it, check the lines and the customer DC numbers, then create it.' };
      case INWARD_DC_STATUS.CREATED:
        return { title: 'Received', body: idc.salesOrder ? `Counted as received on ${idc.salesOrder.soNumber}.` : 'Material received.' };
      case INWARD_DC_STATUS.PENDING_APPROVAL:
        return canApprove
          ? { title: 'Your decision', body: 'It was edited after it was made. Check it, then approve or return it.' }
          : { title: 'Edit waiting for approval', body: 'An approver will approve it or return it with a reason.' };
      case INWARD_DC_STATUS.RETURNED:
        return { title: 'Edit returned', body: `${idc.approvalRemarks ? `“${idc.approvalRemarks}”\n` : ''}Edit it and send it again.` };
      case INWARD_DC_STATUS.CANCELLED:
        return { title: 'Cancelled', body: idc.cancelledAt ? `Cancelled on ${formatDate(idc.cancelledAt)}.` : '' };
      default:
        return null;
    }
  })();

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: TAB.ITEMS, label: 'Items', count: idc.items?.length ?? 0 },
    { key: TAB.DETAILS, label: 'Details' },
    { key: TAB.HISTORY, label: 'History' },
  ];

  const customRows = (fields.data ?? [])
    .filter((f) => !f.isConfidential || canViewConfidential)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((f) => {
      const value = idc.customFields?.[f.fieldKey];
      const text = value === undefined || value === null || value === '' ? null : f.fieldType === 'checkbox' ? (value ? 'Yes' : 'No') : String(value);
      return { key: f.fieldKey, label: f.displayLabel, text };
    })
    .filter((r) => r.text !== null);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={styles.page}>
        <ScreenTitle back="Inward DCs" />

        <View style={{ gap: spacing.xs }}>
          <View style={styles.numberRow}>
            <Text style={[styles.number, { flex: 1 }]} accessibilityRole="header">{idc.idcNumber}</Text>
            <Pressable onPress={() => actions.open(idc)} accessibilityRole="button" accessibilityLabel="Actions" style={({ pressed }) => [styles.more, pressed && { opacity: 0.6 }]}>
              <Ionicons name="ellipsis-horizontal" size={22} color={colors.ink} />
            </Pressable>
          </View>
          <StatusPill status={idc.status} />
          <Text style={styles.sub}>Received {formatDate(idc.idcDate)}{idc.salesOrder ? ` · For ${idc.salesOrder.soNumber}` : ''}</Text>
          {idc.vendor ? <Text style={styles.sub}>{hide.text(idc.vendor.name)}</Text> : null}
        </View>

        {Number(idc.totalValue) ? (
          <View style={styles.card}>
            <Text style={styles.totalLabel}>Value</Text>
            <Text style={styles.total}>{amount(idc.totalValue)}</Text>
            <Text style={styles.sub}>No GST: the material stays the customer's</Text>
          </View>
        ) : null}

        {nextStep ? (
          <View style={styles.card}>
            <Text style={styles.nextTitle}>{nextStep.title}</Text>
            {nextStep.body ? <Text style={styles.sub}>{nextStep.body}</Text> : null}
          </View>
        ) : null}

        {actions.canReview(idc) ? <Button title="Review" onPress={() => actions.review(idc)} /> : null}
        {can(PERMISSIONS.INWARD_DCS.UPDATE) && idc.status === INWARD_DC_STATUS.DRAFT ? (
          <Button title="Edit" onPress={() => router.push({ pathname: '/sales/inward-dcs/edit', params: { id: idc.id } })} />
        ) : null}
        {idc.salesOrder ? (
          <Button title={`Open ${idc.salesOrder.soNumber}`} tone="secondary" onPress={() => router.push({ pathname: '/sales/sales-orders/[id]', params: { id: idc.salesOrder!.id } })} />
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs} contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.md }}>
          {tabs.map((t) => {
            const active = tab === t.key;
            return (
              <Pressable key={t.key} onPress={() => setTab(t.key)} accessibilityRole="tab" accessibilityState={{ selected: active }} style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && { opacity: 0.6 }]}>
                <Text style={styles.chipText}>
                  {t.label}
                  {t.count !== undefined ? <Text style={{ color: colors.muted, fontWeight: '400' }}> {t.count}</Text> : null}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {tab === TAB.ITEMS ? (
          <View style={[styles.card, { padding: 0 }]}>
            {(idc.items ?? []).map((item, i) => (
              <View key={item.id} style={[styles.line, i > 0 && styles.lineDivider]}>
                <View style={styles.lineTop}>
                  <Text style={styles.lineNo}>{i + 1}</Text>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.lineName}>{item.partName || item.part?.name}</Text>
                    {item.partDescription ? <Text style={styles.small}>{item.partDescription}</Text> : null}
                    {item.remarks ? <Text style={[styles.small, { fontStyle: 'italic' }]}>Remarks: {item.remarks}</Text> : null}
                  </View>
                  <Text style={styles.lineTotal}>{item.totalAmount != null ? amount(item.totalAmount) : '—'}</Text>
                </View>
                <Text style={styles.small}>
                  {Number(item.qty)} {item.uom}
                  {item.customerDcNumber ? ` · ${referenceText(REFERENCE_LABEL.CUSTOMER_DC, item.customerDcNumber)}` : ''}
                  {item.customerDcDate ? ` · ${formatDate(item.customerDcDate)}` : ''}
                </Text>
                {/* Pending (out on Returnable DCs) · Used · Balance, in the line's unit */}
                {item.balance && (item.balance.out > 0 || item.balance.used > 0) ? (
                  <Text style={styles.small}>
                    {item.balance.out > 0 ? `Pending ${item.balance.out} ${item.uom} · ` : ''}
                    {item.balance.used > 0 ? `Used ${item.balance.used} ${item.uom} · ` : ''}
                    <Text style={item.balance.left < 0 ? { color: colors.warnText } : undefined}>Balance {item.balance.left} {item.uom}</Text>
                  </Text>
                ) : null}
                {/* The Outward DCs that took its material */}
                {(item.dcUses ?? []).map((u) => (
                  <Pressable key={u.deliveryChallan.id} onPress={() => router.push({ pathname: '/sales/delivery-challans/[id]', params: { id: u.deliveryChallan.id } })} accessibilityRole="button">
                    <Text style={[styles.small, u.deliveryChallan.status === DC_STATUS.CANCELLED && styles.struck]}>
                      {u.deliveryChallan.dcNumber} {u.deliveryChallan.type === DC_TYPE.RETURNABLE ? 'sent' : 'used'} {u.usedQty} {item.uom}
                      {u.returnedQty > 0 ? `, ${u.returnedQty} ${item.uom} came back` : ''}
                    </Text>
                  </Pressable>
                ))}
                {/* Invoices that used its material with no DC */}
                {(item.invoiceUses ?? []).map((u) => (
                  <Pressable key={u.invoice.id} onPress={() => router.push({ pathname: '/sales/invoices/[id]', params: { id: u.invoice.id } })} accessibilityRole="button">
                    <Text style={[styles.small, u.invoice.status === INVOICE_STATUS.CANCELLED && styles.struck]}>{u.invoice.invoiceNumber} used {u.usedQty} {item.uom}</Text>
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
        ) : null}

        {tab === TAB.DETAILS ? (
          <View style={{ gap: spacing.lg }}>
            <View>
              <SectionHeader>Customer</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Name" value={idc.vendor ? hide.text(idc.vendor.name) : null} />
                <InfoRow label="GSTIN" value={idc.vendor?.gstin ? hide.text(idc.vendor.gstin) : null} />
                <InfoRow label="City" value={idc.vendor?.city ? hide.text(idc.vendor.city) : null} />
              </View>
            </View>
            <View>
              <SectionHeader>Order and project</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Sales Order" value={idc.salesOrder?.soNumber ?? null} />
                <InfoRow label="Customer PO" value={idc.salesOrder?.customerPoNumber ?? null} />
                <InfoRow label="Received at" value={idc.billingLocation?.name ?? null} />
                <InfoRow label="Project" value={idc.projectName ?? null} />
                <InfoRow label="Project code" value={idc.projectCode ?? null} />
                <InfoRow label="Client / Principal" value={idc.clientName ?? null} />
              </View>
            </View>
            {customRows.length > 0 ? (
              <View>
                <SectionHeader>Custom fields</SectionHeader>
                <View style={[styles.card, { gap: spacing.md }]}>
                  {customRows.map((r) => <InfoRow key={r.key} label={r.label} value={r.text} />)}
                </View>
              </View>
            ) : null}
            {idc.notes ? (
              <View>
                <SectionHeader>Notes</SectionHeader>
                <View style={styles.card}><Text style={styles.body}>{idc.notes}</Text></View>
              </View>
            ) : null}
            {(idc.attachments ?? []).length ? (
              <View>
                <SectionHeader>Customer's challans</SectionHeader>
                <View style={[styles.card, { gap: spacing.sm }]}>
                  {(idc.attachments ?? []).map((f) => (
                    <View key={f.url} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                      <Ionicons name="document-attach-outline" size={18} color={colors.muted} />
                      <Text style={styles.body} numberOfLines={1}>{f.fileName}</Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}

        {tab === TAB.HISTORY ? <HistoryTimeline entries={idc.auditLogs ?? []} /> : null}
      </ScrollView>
      {actions.sheets}
    </View>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    page: { padding: spacing.md, gap: spacing.lg, paddingBottom: spacing.lg * 2 },
    number: { ...type.title1, color: c.ink },
    numberRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    more: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' },
    sub: { ...type.subhead, color: c.muted },
    body: { ...type.body, color: c.ink },
    small: { ...type.footnote, color: c.muted },
    struck: { textDecorationLine: 'line-through', color: c.faint },
    card: { backgroundColor: c.surface, borderRadius: 16, borderWidth: 1, borderColor: c.outline, padding: spacing.md, gap: spacing.xs },
    totalLabel: { ...type.footnote, color: c.muted },
    total: { ...type.title1, color: c.ink },
    nextTitle: { ...type.headline, color: c.ink },
    tabs: { marginHorizontal: -spacing.md, flexGrow: 0 },
    chip: { minHeight: 44, paddingHorizontal: spacing.md, borderRadius: 22, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, justifyContent: 'center' },
    chipActive: { borderColor: c.brandText, backgroundColor: c.brandTint },
    chipText: { ...type.subhead, fontWeight: '600', color: c.ink },
    line: { padding: spacing.md, gap: spacing.xs },
    lineDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider },
    lineTop: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
    lineNo: { ...type.footnote, color: c.faint, width: 18 },
    lineName: { ...type.headline, color: c.ink },
    lineTotal: { ...type.headline, color: c.ink },
  });
