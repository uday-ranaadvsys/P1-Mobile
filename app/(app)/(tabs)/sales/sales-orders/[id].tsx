import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { DISCOUNT_TYPE, SYSTEM_DEFAULTS, TODAY_GROUP } from 'floman-shared/constants';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { BILLABLE_SO_STATUSES, SO_STATUS } from 'floman-shared/statuses';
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
import { listCustomFields } from '@/features/quotations/api';
import { HistoryTimeline } from '@/features/quotations/components/HistoryTimeline';
import { getSalesOrder } from '@/features/sales-orders/api';
import { StatusPill } from '@/features/sales-orders/components/StatusPill';
import { useSalesOrderActions } from '@/features/sales-orders/useSalesOrderActions';
import { addressCopy, CLOSED_STATUSES, money, personName, statusInWords } from '@/features/sales-orders/text';
import { formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

const TAB = { ITEMS: 'items', DETAILS: 'details', LINKED: 'linked', HISTORY: 'history' } as const;
type Tab = (typeof TAB)[keyof typeof TAB];

/**
 * One Sales Order, as the web's side panel: the total, what to do next, then Items (with what is invoiced, sent and
 * received per line), Details, Linked documents and History. Review opens the Approve / Return screen.
 */
export default function SalesOrderDetail() {
  const { id, tab: tabParam } = useLocalSearchParams<{ id: string; tab?: string }>();
  const router = useRouter();
  const { can } = useSession();
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const hide = useHide();
  const [tab, setTab] = useState<Tab>(tabParam === TAB.HISTORY ? TAB.HISTORY : TAB.ITEMS);
  // The ⋯ menu: Edit, Duplicate, View history (this screen's own tab), Cancel, Restore.
  const actions = useSalesOrderActions({ onHistory: () => setTab(TAB.HISTORY) });

  const { data: q, error, isLoading, refetch } = useQuery({ queryKey: ['sales-order', id], queryFn: () => getSalesOrder(id!) });
  const fields = useQuery({ queryKey: ['custom-fields', DOCUMENT_TYPE.SALES_ORDER], queryFn: () => listCustomFields(DOCUMENT_TYPE.SALES_ORDER), retry: false });
  const canViewConfidential = can(PERMISSIONS.DOCUMENTS.VIEW_PRICING);

  const comingSoon = (title: string) => router.push({ pathname: '/sales/soon', params: { title } });

  // Back from the review screen: show what it changed.
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  if (isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (error || !q) {
    return (
      <Centered>
        <ErrorText message={error instanceof Error ? error.message : 'Sales Order not found'} />
        <Button title="Try again" tone="secondary" onPress={() => void refetch()} />
      </Centered>
    );
  }

  const canApprove = can(PERMISSIONS.SALES_ORDERS.APPROVE);
  const closed = CLOSED_STATUSES.includes(q.status);
  const approver = personName(q.approvedBy);
  const billable = BILLABLE_SO_STATUSES.includes(q.status);
  const amount = (v: number | string | null | undefined) => (hide.hidden ? hide.rupees(0) : money(v));

  // What to do now, and what was said about it (the web's "next step" card).
  const nextStep = ((): { title: string; body: string } | null => {
    const said = (text?: string | null) => (text ? `“${text}”\n` : '');
    switch (q.status) {
      case SO_STATUS.DRAFT:
        return { title: 'Finish it and send it for approval', body: 'Edit it, check the items and prices, then send it.' };
      case SO_STATUS.PENDING_APPROVAL:
        return canApprove
          ? { title: 'Your decision', body: 'Check the quantities and rates, then approve it or return it with a remark.' }
          : { title: 'Waiting for approval', body: 'An approver will approve it or return it with a remark.' };
      case SO_STATUS.RETURNED:
        return { title: 'Returned for changes', body: `${said(q.approvalRemarks)}${approver ? `Returned by ${approver}${q.returnedAt ? ` on ${formatDate(q.returnedAt)}` : ''}. ` : ''}Edit it and send it again.` };
      case SO_STATUS.APPROVED:
        return { title: 'Ready to deliver and invoice', body: `${said(q.approvalRemarks)}${approver ? `Approved by ${approver}${q.approvedAt ? ` on ${formatDate(q.approvedAt)}` : ''}.\n` : ''}Send the goods with an Outward DC and bill them with an Invoice.` };
      case SO_STATUS.PARTIALLY_INVOICED:
        return { title: 'Part of it is invoiced', body: 'Invoice the rest as it is delivered.' };
      case SO_STATUS.FULLY_INVOICED:
        return { title: 'All done', body: 'Every line is invoiced.' };
      case SO_STATUS.CANCELLED:
        return { title: 'Cancelled', body: `${said(q.cancellationReason)}${q.cancelledAt ? `Cancelled on ${formatDate(q.cancelledAt)}. ` : ''}It can't be changed or invoiced.` };
      default:
        return null;
    }
  })();

  const linked: { id: string; kind: string; number: string; status: string; total: number | string | null; date: string | null }[] = [
    ...(q.quotation ? [{ id: q.quotation.id, kind: 'Quotation', number: q.quotation.quotationNumber, status: q.quotation.status, total: null, date: null }] : []),
    ...(q.proformaInvoices ?? []).map((d) => ({ id: d.id, kind: 'Proforma Invoice', number: d.proformaNumber, status: d.status, total: d.grandTotal ?? null, date: d.proformaDate ?? null })),
    ...(q.invoices ?? []).map((d) => ({ id: d.id, kind: 'Invoice', number: d.invoiceNumber, status: d.status, total: d.grandTotal, date: d.invoiceDate })),
    ...(q.deliveryChallans ?? []).map((d) => ({ id: d.id, kind: DOCUMENT_NAMES[DOCUMENT_TYPE.DELIVERY_CHALLAN], number: d.dcNumber, status: d.status, total: null, date: d.dcDate ?? null })),
    ...(q.inwardDcs ?? []).map((d) => ({ id: d.id, kind: DOCUMENT_NAMES[DOCUMENT_TYPE.INWARD_DC], number: d.idcNumber, status: d.status, total: null, date: d.idcDate })),
  ];

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: TAB.ITEMS, label: 'Items', count: q.items?.length ?? 0 },
    { key: TAB.DETAILS, label: 'Details' },
    { key: TAB.LINKED, label: 'Linked documents', count: linked.length },
    { key: TAB.HISTORY, label: 'History' },
  ];

  // The company's own fields with their saved values (a confidential one only for those who may see prices).
  const customRows = (fields.data ?? [])
    .filter((f) => !f.isConfidential || canViewConfidential)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((f) => {
      const value = q.customFields?.[f.fieldKey];
      const text = value === undefined || value === null || value === '' ? null : f.fieldType === 'checkbox' ? (value ? 'Yes' : 'No') : String(value);
      return { key: f.fieldKey, label: f.displayLabel, text };
    })
    .filter((r) => r.text !== null);

  /** What happened to a line: invoiced, sent, received from the customer, rejected (only what is not zero). */
  const progress = (item: NonNullable<typeof q.items>[number]) =>
    [
      Number(item.invoicedQty) > 0 && `Invoiced ${Number(item.invoicedQty)}`,
      Number(item.dispatchedQty) > 0 && `Sent ${Number(item.dispatchedQty)}`,
      Number(item.receivedQty) > 0 && `Received ${Number(item.receivedQty)}`,
      Number(item.rejectedQty) > 0 && `Rejected ${Number(item.rejectedQty)}`,
    ]
      .filter(Boolean)
      .join(' · ');

  const bill = addressCopy(q.billTo);
  const ship = addressCopy(q.shipTo);
  const deductions = [
    Number(q.tcsAmount) > 0 && { label: `TCS (${Number(q.tcsRate) || 0}%)`, value: Number(q.tcsAmount), sign: '' },
  ].filter(Boolean) as { label: string; value: number; sign: string }[];

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={styles.page}>
        <ScreenTitle back="Sales Orders" />

        <View style={{ gap: spacing.xs }}>
          <View style={styles.numberRow}>
            <Text style={[styles.number, { flex: 1 }]} accessibilityRole="header">{q.soNumber}</Text>
            <Pressable onPress={() => actions.open(q)} accessibilityRole="button" accessibilityLabel="Actions" style={({ pressed }) => [styles.more, pressed && { opacity: 0.6 }]}>
              <Ionicons name="ellipsis-horizontal" size={22} color={colors.ink} />
            </Pressable>
          </View>
          <StatusPill status={q.status} edited={Boolean(q.editedAt)} />
          <Text style={styles.sub}>
            Ordered {formatDate(q.orderDate)}
            {q.deliveryDueDate ? ` · Delivery due ${formatDate(q.deliveryDueDate)}` : ''}
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.totalLabel}>Grand Total</Text>
          <Text style={styles.total}>{amount(q.grandTotal)}</Text>
          <Text style={styles.sub}>{Number(q.taxAmount) === 0 ? 'No GST' : `Taxable ${amount(q.totalAmount)} + GST ${amount(q.taxAmount)}`}</Text>
        </View>

        {nextStep ? (
          <View style={styles.card}>
            <Text style={styles.nextTitle}>{nextStep.title}</Text>
            <Text style={styles.sub}>{nextStep.body}</Text>
          </View>
        ) : null}

        <Button title="Share PDF" tone="secondary" onPress={() => void actions.share(q)} busy={actions.sharing} />

        {can(PERMISSIONS.SALES_ORDERS.UPDATE) && (q.status === SO_STATUS.DRAFT || q.status === SO_STATUS.RETURNED) ? (
          <Button title="Edit" onPress={() => router.push({ pathname: '/sales/sales-orders/edit', params: { id: q.id } })} />
        ) : null}

        {/* Invoice, Outward DC and Inward DC are made from here once those screens are built. */}
        {billable && can(PERMISSIONS.INVOICES.CREATE) ? <Button title="Create Invoice" onPress={() => router.push({ pathname: '/sales/invoices/edit', params: { fromSo: q.id } })} /> : null}
        {billable && can(PERMISSIONS.PROFORMA_INVOICES.CREATE) ? <Button title="Create Proforma" tone="secondary" onPress={() => router.push({ pathname: '/sales/proforma-invoices/edit', params: { fromSo: q.id } })} /> : null}
        {billable && can(PERMISSIONS.DELIVERY_CHALLANS.CREATE) ? <Button title={`Create ${DOCUMENT_NAMES[DOCUMENT_TYPE.DELIVERY_CHALLAN]}`} tone="secondary" onPress={() => router.push({ pathname: '/sales/delivery-challans/edit', params: { fromSo: q.id } })} /> : null}
        {billable && can(PERMISSIONS.INWARD_DCS.CREATE) ? <Button title={`Create ${DOCUMENT_NAMES[DOCUMENT_TYPE.INWARD_DC]}`} tone="secondary" onPress={() => comingSoon(`${DOCUMENT_NAMES[DOCUMENT_TYPE.INWARD_DC]}s`)} /> : null}

        {q.status === SO_STATUS.PENDING_APPROVAL && canApprove ? (
          <Button
            title="Review"
            onPress={() =>
              router.push({
                pathname: '/document/[kind]/[id]',
                params: { kind: DOCUMENT_TYPE.SALES_ORDER, id: q.id, group: TODAY_GROUP.APPROVE, number: q.soNumber, party: q.vendor?.name ?? '', date: q.createdAt },
              })
            }
          />
        ) : null}

        {/* Items, Details, Linked documents, History */}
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
          <View style={{ gap: spacing.lg }}>
            <View style={[styles.card, { padding: 0 }]}>
              {(q.items ?? []).map((item, i) => (
                <View key={item.id ?? i} style={[styles.line, i > 0 && styles.lineDivider]}>
                  <View style={styles.lineTop}>
                    <Text style={styles.lineNo}>{i + 1}</Text>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.lineName}>{item.partName}</Text>
                      {item.partCode ? <Text style={styles.small}>{item.partCode}</Text> : null}
                      {item.scopeOfWork ? <Text style={[styles.small, { fontStyle: 'italic' }]}>{item.scopeOfWork}</Text> : null}
                    </View>
                    <Text style={styles.lineTotal}>{amount(item.totalAmount)}</Text>
                  </View>
                  <Text style={styles.small}>
                    {Number(item.qty)} {item.uom} × {amount(item.unitPrice)}
                    {Number(item.discount) ? ` · Disc ${Number(item.discount)}${item.discountType === DISCOUNT_TYPE.AMOUNT ? '' : '%'}` : ''} · GST {Number(item.taxRate)}%
                  </Text>
                  {progress(item) ? <Text style={styles.small}>{progress(item)}</Text> : null}
                  {item.approverRemarks ? (
                    <View style={styles.remark}>
                      <Text style={[styles.small, { color: colors.warnText, fontWeight: '600' }]}>Approver Remark: “{item.approverRemarks}”</Text>
                    </View>
                  ) : null}
                </View>
              ))}
              {(q.items ?? []).length === 0 ? <Text style={[styles.sub, { padding: spacing.md }]}>No items.</Text> : null}
            </View>

            <View style={styles.card}>
              <SumRow label="Taxable amount" value={amount(q.totalAmount)} />
              <SumRow label="GST" value={amount(q.taxAmount)} />
              {Number(q.extraDiscount) ? <SumRow label={`Extra Discount (${Number(q.extraDiscount)}%)`} value={`-${amount(q.discountAmount)}`} /> : null}
              {deductions.map((d) => <SumRow key={d.label} label={d.label} value={`${d.sign}${amount(d.value)}`} />)}
              <View style={styles.sumTotal}>
                <Text style={styles.nextTitle}>Grand Total</Text>
                <Text style={styles.nextTitle}>{amount(q.grandTotal)}</Text>
              </View>
            </View>
          </View>
        ) : null}

        {tab === TAB.DETAILS ? (
          <View style={{ gap: spacing.lg }}>
            <View>
              <SectionHeader>Customer / Vendor</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Name" value={q.vendor ? hide.text(q.vendor.name) : null} />
                <InfoRow label="GSTIN" value={q.vendor?.gstin ? hide.text(q.vendor.gstin) : null} />
                <InfoRow label="Bill to" value={bill ? hide.text(bill) : null} />
                <InfoRow label="Ship to" value={ship ? hide.text(ship) : null} />
                <InfoRow label="City" value={q.vendor?.city ? hide.text(q.vendor.city) : null} />
              </View>
            </View>
            <View>
              <SectionHeader>Project</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Project" value={q.projectName} />
                <InfoRow label="Project code" value={q.projectCode} />
                <InfoRow label="Client" value={q.clientName} />
                <InfoRow label="Customer PO" value={q.customerPoNumber && q.customerPoNumber !== SYSTEM_DEFAULTS.DRAFT_CUSTOMER_PO ? q.customerPoNumber : null} />
                <InfoRow label="Customer PO date" value={q.poDate ? formatDate(q.poDate) : null} />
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
            {q.notes ? (
              <View>
                <SectionHeader>Internal Notes</SectionHeader>
                <View style={styles.card}><Text style={styles.body}>{q.notes}</Text></View>
              </View>
            ) : null}
            {q.terms ? (
              <View>
                <SectionHeader>Terms & Conditions</SectionHeader>
                <View style={styles.card}><Text style={styles.body}>{q.terms}</Text></View>
              </View>
            ) : null}
          </View>
        ) : null}

        {tab === TAB.LINKED ? (
          linked.length === 0 ? (
            <Text style={[styles.sub, { textAlign: 'center', paddingVertical: spacing.lg }]}>Nothing has been made from this order yet.</Text>
          ) : (
            <View style={[styles.card, { padding: 0 }]}>
              {linked.map((doc, i) => (
                <View key={doc.id} style={[styles.linked, i > 0 && styles.lineDivider]}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.lineName}>{doc.number}</Text>
                    <Text style={styles.small}>{[doc.kind, doc.date ? formatDate(doc.date) : null, statusInWords(doc.status)].filter(Boolean).join(' · ')}</Text>
                  </View>
                  {doc.total !== null ? <Text style={styles.lineTotal}>{amount(doc.total)}</Text> : null}
                </View>
              ))}
            </View>
          )
        ) : null}

        {tab === TAB.HISTORY ? <HistoryTimeline entries={q.auditLogs ?? []} /> : null}
      </ScrollView>
      {actions.sheets}
    </View>
  );
}

function SumRow({ label, value }: { label: string; value: string }) {
  const styles = useThemed(makeStyles);
  return (
    <View style={styles.sumRow}>
      <Text style={styles.sub}>{label}</Text>
      <Text style={[styles.sub, { fontWeight: '600' }]}>{value}</Text>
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
    lineDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider },
    lineTop: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
    lineNo: { ...type.footnote, color: c.faint, width: 18 },
    lineName: { ...type.headline, color: c.ink },
    lineTotal: { ...type.headline, color: c.ink },
    remark: { backgroundColor: 'rgba(245,158,11,0.12)', borderRadius: 8, padding: spacing.sm },
    linked: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
    sumRow: { flexDirection: 'row', justifyContent: 'space-between' },
    sumTotal: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: c.outline, paddingTop: spacing.sm, marginTop: spacing.xs },
  });
