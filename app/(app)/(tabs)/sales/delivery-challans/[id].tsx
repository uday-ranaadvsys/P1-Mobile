import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { DC_INVOICE_TEXT, DC_TYPE, DC_TYPE_LABEL, TODAY_GROUP } from 'floman-shared/constants';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { roundQty } from 'floman-shared/quantity';
import { DC_STATUS } from 'floman-shared/statuses';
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
import { getDeliveryChallan, type DcItem, type DcReturn } from '@/features/delivery-challans/api';
import { CancelReturnSheet, ExpectedReturnSheet } from '@/features/delivery-challans/components/ReturnSheets';
import { ReturnsList } from '@/features/delivery-challans/components/ReturnsList';
import { StatusPill } from '@/features/delivery-challans/components/StatusPill';
import { expectedBack, hasPendingReturn, returnedQty, stillOut } from '@/features/delivery-challans/returns';
import { addressCopy, money, OUT_DC_STATUSES, personName } from '@/features/delivery-challans/text';
import { useDcActions } from '@/features/delivery-challans/useDcActions';
import { HistoryTimeline } from '@/features/quotations/components/HistoryTimeline';
import { listCustomFields } from '@/features/quotations/api';
import { daysAgo, formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

const TAB = { ITEMS: 'items', DETAILS: 'details', RETURNS: 'returns', HISTORY: 'history' } as const;
type Tab = (typeof TAB)[keyof typeof TAB];

const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.DELIVERY_CHALLAN];

/**
 * One Outward DC, as the web's side panel: the value, what to do next, then Items (with what came back and the
 * customer's material each line carries), Details, Returns (a Returnable DC) and History. Review opens the Approve /
 * Return screen for an edit waiting for approval. Record Inward Return opens its own screen.
 */
export default function DeliveryChallanDetail() {
  const { id, tab: tabParam } = useLocalSearchParams<{ id: string; tab?: string }>();
  const router = useRouter();
  const { can } = useSession();
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const hide = useHide();
  const [tab, setTab] = useState<Tab>(tabParam === TAB.HISTORY ? TAB.HISTORY : TAB.ITEMS);
  // The ⋯ menu: Edit, Duplicate, Share PDF, View history (this screen's own tab), Cancel, Restore.
  const actions = useDcActions({ onHistory: () => setTab(TAB.HISTORY) });
  // The approver's corrections: a return to cancel, a line whose expected return changes.
  const [cancelEntry, setCancelEntry] = useState<DcReturn | null>(null);
  const [expectedItem, setExpectedItem] = useState<DcItem | null>(null);

  const { data: dc, error, isLoading, refetch } = useQuery({ queryKey: ['delivery-challan', id], queryFn: () => getDeliveryChallan(id!) });
  const fields = useQuery({ queryKey: ['custom-fields', DOCUMENT_TYPE.DELIVERY_CHALLAN], queryFn: () => listCustomFields(DOCUMENT_TYPE.DELIVERY_CHALLAN), retry: false });
  const canViewConfidential = can(PERMISSIONS.DOCUMENTS.VIEW_PRICING);

  // Back from the review screen: show what it changed.
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  if (isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (error || !dc) {
    return (
      <Centered>
        <ErrorText message={error instanceof Error ? error.message : `${NAME} not found`} />
        <Button title="Try again" tone="secondary" onPress={() => void refetch()} />
      </Centered>
    );
  }

  const returnable = dc.type === DC_TYPE.RETURNABLE;
  const canApprove = can(PERMISSIONS.DELIVERY_CHALLANS.APPROVE);
  const approver = personName(dc.approvedBy);
  const out = returnable && OUT_DC_STATUSES.includes(dc.status) && dc.validityDate;
  const late = out ? daysAgo(dc.validityDate as string) : 0;
  const amount = (v: number | string | null | undefined) => (hide.hidden ? hide.rupees(0) : money(v));
  // Cancelled returns are listed too (struck through), as on the web.
  const returns = dc.inwardLogs ?? [];
  const totalOut = roundQty((dc.items ?? []).reduce((sum, l) => sum + stillOut(l), 0));
  const returnsCorrectable = returnable && dc.status !== DC_STATUS.CANCELLED;
  const canChangeExpected = returnable && canApprove && ([DC_STATUS.PENDING_RETURN, DC_STATUS.PARTIALLY_RETURNED, DC_STATUS.FULLY_RETURNED] as string[]).includes(dc.status);
  const canRecordReturn = can(PERMISSIONS.DELIVERY_CHALLANS.UPDATE) && hasPendingReturn(dc);

  // What to do now, and what was said about it (the web's "next step" card).
  const nextStep = ((): { title: string; body: string } | null => {
    const said = (text?: string | null) => (text ? `“${text}”\n` : '');
    switch (dc.status) {
      case DC_STATUS.DRAFT:
        return { title: 'Finish it and send the goods', body: 'Edit it, check the items and the vehicle, then create it.' };
      case DC_STATUS.CREATED:
        return { title: 'Sent', body: 'The goods are on their way. Share the PDF with the driver or the customer.' };
      case DC_STATUS.PENDING_APPROVAL:
        return canApprove
          ? { title: 'Your decision', body: 'This challan was edited after it was sent. Check it, then approve it or return it with a remark.' }
          : { title: 'Waiting for approval', body: 'An approver will approve the edit or return it with a remark.' };
      case DC_STATUS.RETURNED:
        return { title: 'Returned for changes', body: `${said(dc.approvalRemarks)}${approver ? `Returned by ${approver}${dc.returnedAt ? ` on ${formatDate(dc.returnedAt)}` : ''}. ` : ''}Edit it and send it again.` };
      case DC_STATUS.PENDING_RETURN:
      case DC_STATUS.PARTIALLY_RETURNED:
        return {
          title: `${totalOut} still to come back`,
          body: !dc.validityDate
            ? 'Record what comes back.'
            : late > 0
              ? `Return was due on ${formatDate(dc.validityDate)}: ${late} ${late === 1 ? 'day' : 'days'} overdue. Record what comes back.`
              : `Return due on ${formatDate(dc.validityDate)}. Record what comes back.`,
        };
      case DC_STATUS.FULLY_RETURNED:
        return { title: 'All back', body: dc.returnClosureNote ? `${said(dc.returnClosureNote)}Marked fully returned by the approver.` : 'Everything that went out has come back.' };
      case DC_STATUS.CANCELLED:
        return { title: 'Cancelled', body: 'It can be restored as a Draft with the same number.' };
      default:
        return null;
    }
  })();

  // Every order on its lines (a DC can carry several); an older one may only have the header order.
  const orders = new Map((dc.items ?? []).map((l) => l.soItem?.salesOrder).filter(Boolean).map((so) => [so!.id, so!.soNumber]));
  if (dc.salesOrder) orders.set(dc.salesOrder.id, dc.salesOrder.soNumber);
  const linked = [...orders].map(([orderId, number]) => ({ id: orderId, kind: 'Sales Order', number }));

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: TAB.ITEMS, label: 'Items', count: dc.items?.length ?? 0 },
    { key: TAB.DETAILS, label: 'Details' },
    ...(returnable ? [{ key: TAB.RETURNS, label: 'Returns', count: returns.length }] : []),
    { key: TAB.HISTORY, label: 'History' },
  ];

  // The company's own fields with their saved values (a confidential one only for those who may see prices).
  const customRows = (fields.data ?? [])
    .filter((f) => !f.isConfidential || canViewConfidential)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((f) => {
      const value = dc.customFields?.[f.fieldKey];
      const text = value === undefined || value === null || value === '' ? null : f.fieldType === 'checkbox' ? (value ? 'Yes' : 'No') : String(value);
      return { key: f.fieldKey, label: f.displayLabel, text };
    })
    .filter((r) => r.text !== null);

  const bill = addressCopy(dc.billTo);
  const ship = addressCopy(dc.shipTo);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={styles.page}>
        <ScreenTitle back="Outward DCs" />

        <View style={{ gap: spacing.xs }}>
          <View style={styles.numberRow}>
            <Text style={[styles.number, { flex: 1 }]} accessibilityRole="header">{dc.dcNumber}</Text>
            <Pressable onPress={() => actions.open(dc)} accessibilityRole="button" accessibilityLabel="Actions" style={({ pressed }) => [styles.more, pressed && { opacity: 0.6 }]}>
              <Ionicons name="ellipsis-horizontal" size={22} color={colors.ink} />
            </Pressable>
          </View>
          <StatusPill status={dc.status} edited={Boolean(dc.editedAt)} />
          <Text style={styles.sub}>
            Dated {formatDate(dc.dcDate)} · {DC_TYPE_LABEL[dc.type as keyof typeof DC_TYPE_LABEL] ?? dc.type}
            {out ? ` · ${late > 0 ? 'Return was due' : 'Return due'} ${formatDate(dc.validityDate)}` : ''}
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.totalLabel}>Value</Text>
          <Text style={styles.total}>{amount(dc.totalValue)}</Text>
          <Text style={styles.sub}>Before GST</Text>
        </View>

        {nextStep ? (
          <View style={styles.card}>
            <Text style={styles.nextTitle}>{nextStep.title}</Text>
            <Text style={styles.sub}>{nextStep.body}</Text>
          </View>
        ) : null}

        {canRecordReturn ? <Button title="Record Inward Return" onPress={() => router.push({ pathname: '/sales/delivery-challans/return', params: { id: dc.id } })} /> : null}

        <Button title="Share PDF" tone="secondary" onPress={() => void actions.share(dc)} busy={actions.sharing} />

        {can(PERMISSIONS.DELIVERY_CHALLANS.UPDATE) && (dc.status === DC_STATUS.DRAFT || dc.status === DC_STATUS.RETURNED) ? (
          <Button title="Edit" onPress={() => router.push({ pathname: '/sales/delivery-challans/edit', params: { id: dc.id } })} />
        ) : null}

        {dc.status === DC_STATUS.PENDING_APPROVAL && canApprove ? (
          <Button
            title="Review"
            onPress={() =>
              router.push({
                pathname: '/document/[kind]/[id]',
                params: { kind: DOCUMENT_TYPE.DELIVERY_CHALLAN, id: dc.id, group: TODAY_GROUP.APPROVE, number: dc.dcNumber, party: dc.vendor?.name ?? '', date: dc.createdAt },
              })
            }
          />
        ) : null}

        {/* Items, Details, Returns, History */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs} contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.md }}>
          {tabs.map((t) => {
            const active = tab === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setTab(t.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && { opacity: 0.6 }]}
              >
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
            {(dc.items ?? []).map((item, i) => (
              <View key={item.id ?? i} style={[styles.line, i > 0 && styles.lineDivider]}>
                <View style={styles.lineTop}>
                  <Text style={styles.lineNo}>{i + 1}</Text>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.lineName}>{item.partName ?? item.part?.name}</Text>
                    {item.partDescription ? <Text style={[styles.small, { fontStyle: 'italic' }]}>{item.partDescription}</Text> : null}
                  </View>
                  <Text style={styles.lineTotal}>{amount(item.totalAmount)}</Text>
                </View>
                <Text style={styles.small}>
                  {Number(item.qty)} {item.uom}
                  {Number(item.unitPrice) ? ` × ${amount(item.unitPrice)}` : ''}
                  {Number(item.invoicedQty) > 0 ? ` · ${DC_INVOICE_TEXT.INVOICED} ${DC_INVOICE_TEXT.invoicedOf(Number(item.invoicedQty), Number(item.qty))}` : ''}
                </Text>
                {returnable ? (
                  <Text style={styles.small}>
                    {item.expectedReturnQty !== null && item.expectedReturnQty !== undefined ? `Expected back: ${expectedBack(item)} · ` : ''}
                    Returned {returnedQty(item)} · Still out {stillOut(item)} {item.uom}
                  </Text>
                ) : null}
                {canChangeExpected ? (
                  <Pressable onPress={() => setExpectedItem(item)} accessibilityRole="button" accessibilityLabel={`Change expected return of ${item.partName ?? item.part?.name}`} style={styles.change}>
                    <Text style={styles.changeText}>Change expected</Text>
                  </Pressable>
                ) : null}
                {item.remarks ? <Text style={styles.small}>{item.remarks}</Text> : null}
                {/* The customer's material it carries: "Customer material: IDC/… · DC No: … · 2 KGS" */}
                {(item.inwardUses ?? []).map((u) => (
                  <Text key={u.id} style={styles.small}>
                    Customer material: {u.inwardDcItem?.inwardDc?.idcNumber ?? ''}
                    {u.inwardDcItem?.customerDcNumber ? ` · DC No: ${u.inwardDcItem.customerDcNumber}` : ''} · {Number(u.usedQty)} {u.inwardDcItem?.uom ?? ''}
                  </Text>
                ))}
              </View>
            ))}
            {(dc.items ?? []).length === 0 ? <Text style={[styles.sub, { padding: spacing.md }]}>No items.</Text> : null}
          </View>
        ) : null}

        {tab === TAB.DETAILS ? (
          <View style={{ gap: spacing.lg }}>
            <View>
              <SectionHeader>Customer</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Name" value={dc.vendor ? hide.text(dc.vendor.name) : null} />
                <InfoRow label="GSTIN" value={dc.vendor?.gstin ? hide.text(dc.vendor.gstin) : null} />
                <InfoRow label="Bill to" value={bill ? hide.text(bill) : null} />
                <InfoRow label="Ship to" value={ship ? hide.text(ship) : null} />
                <InfoRow label="City" value={dc.vendor?.city ? hide.text(dc.vendor.city) : null} />
              </View>
            </View>
            <View>
              <SectionHeader>Transport</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Dispatch mode" value={dc.modeOfDispatch} />
                <InfoRow label="Vehicle number" value={dc.vehicleNo} />
                <InfoRow label="Transporter" value={dc.transporterName} />
                <InfoRow label="LR / Bilty number" value={dc.lrNo} />
                <InfoRow label="E-Way Bill number" value={dc.eWayBillNo} />
                <InfoRow label="Goods weight" value={dc.goodWeight} />
              </View>
            </View>
            <View>
              <SectionHeader>Order</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Sales Order" value={[...orders.values()].join(', ') || null} />
                <InfoRow label="Customer PO" value={dc.poNo} />
                <InfoRow label="Customer PO date" value={dc.poDate ? formatDate(dc.poDate) : null} />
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
            {dc.notes ? (
              <View>
                <SectionHeader>Internal Notes</SectionHeader>
                <View style={styles.card}><Text style={styles.body}>{dc.notes}</Text></View>
              </View>
            ) : null}
            {dc.terms ? (
              <View>
                <SectionHeader>Terms & Conditions</SectionHeader>
                <View style={styles.card}><Text style={styles.body}>{dc.terms}</Text></View>
              </View>
            ) : null}
            {linked.length > 0 ? (
              <View>
                <SectionHeader>Made from</SectionHeader>
                <View style={[styles.card, { padding: 0 }]}>
                  {linked.map((d) => (
                    <Pressable key={d.id} onPress={() => router.push({ pathname: '/sales/sales-orders/[id]', params: { id: d.id } })} accessibilityRole="button" style={styles.linked}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.lineName}>{d.number}</Text>
                        <Text style={styles.small}>{d.kind}</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}

        {tab === TAB.RETURNS ? (
          <ReturnsList
            returns={returns}
            onEdit={returnsCorrectable && can(PERMISSIONS.DELIVERY_CHALLANS.UPDATE) ? (r) => router.push({ pathname: '/sales/delivery-challans/return', params: { id: dc.id, inwardId: r.id } }) : undefined}
            onCancel={returnsCorrectable && canApprove ? setCancelEntry : undefined}
          />
        ) : null}

        {tab === TAB.HISTORY ? <HistoryTimeline entries={dc.auditLogs ?? []} /> : null}
      </ScrollView>
      {actions.sheets}
      <CancelReturnSheet dc={dc} entry={cancelEntry} onClose={() => setCancelEntry(null)} />
      <ExpectedReturnSheet dc={dc} item={expectedItem} onClose={() => setExpectedItem(null)} />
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
    card: { backgroundColor: c.surface, borderRadius: 16, borderWidth: 1, borderColor: c.outline, padding: spacing.md, gap: spacing.xs },
    totalLabel: { ...type.footnote, color: c.muted },
    total: { ...type.title1, color: c.ink },
    nextTitle: { ...type.headline, color: c.ink },
    tabs: { marginHorizontal: -spacing.md, flexGrow: 0 },
    chip: { minHeight: 44, paddingHorizontal: spacing.md, borderRadius: 22, borderWidth: 1, borderColor: c.outline, backgroundColor: c.surface, justifyContent: 'center' },
    chipActive: { borderColor: c.brandText, backgroundColor: c.brandTint },
    chipText: { ...type.subhead, fontWeight: '600', color: c.ink },
    line: { padding: spacing.md, gap: spacing.xs },
    change: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
    changeText: { ...type.subhead, fontWeight: '600', color: c.ink, textDecorationLine: 'underline' },
    lineDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider },
    lineTop: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
    lineNo: { ...type.footnote, color: c.faint, width: 18 },
    lineName: { ...type.headline, color: c.ink },
    lineTotal: { ...type.headline, color: c.ink },
    linked: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, minHeight: 56 },
  });
