import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { DISCOUNT_TYPE, TODAY_GROUP } from 'floman-shared/constants';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { EDITABLE_PROFORMA_STATUSES, PROFORMA_STATUS } from 'floman-shared/statuses';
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
import { getProforma } from '@/features/proforma-invoices/api';
import { StatusPill } from '@/features/proforma-invoices/components/StatusPill';
import { addressCopy, CLOSED_STATUSES, money, personName, statusInWords } from '@/features/proforma-invoices/text';
import { useProformaActions } from '@/features/proforma-invoices/useProformaActions';
import { listCustomFields } from '@/features/quotations/api';
import { HistoryTimeline } from '@/features/quotations/components/HistoryTimeline';
import { daysLeft } from '@/features/quotations/text';
import { formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

const TAB = { ITEMS: 'items', DETAILS: 'details', LINKED: 'linked', HISTORY: 'history' } as const;
type Tab = (typeof TAB)[keyof typeof TAB];

const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.PROFORMA_INVOICE];

/**
 * One Proforma Invoice, as the web's side panel: the total, what to do next (with Convert to Sales Order / Invoice once
 * approved), then Items, Details, Linked documents (what it was made from and what it became) and History.
 */
export default function ProformaDetail() {
  const { id, tab: tabParam } = useLocalSearchParams<{ id: string; tab?: string }>();
  const router = useRouter();
  const { can } = useSession();
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const hide = useHide();
  const [tab, setTab] = useState<Tab>(tabParam === TAB.HISTORY ? TAB.HISTORY : TAB.ITEMS);
  // The ⋯ menu: Edit, Convert, Duplicate, Share PDF, View history (this screen's own tab), Cancel, Restore.
  const actions = useProformaActions({ onHistory: () => setTab(TAB.HISTORY) });

  const { data: p, error, isLoading, refetch } = useQuery({ queryKey: ['proforma', id], queryFn: () => getProforma(id!) });
  const fields = useQuery({ queryKey: ['custom-fields', DOCUMENT_TYPE.PROFORMA_INVOICE], queryFn: () => listCustomFields(DOCUMENT_TYPE.PROFORMA_INVOICE), retry: false });
  const canViewConfidential = can(PERMISSIONS.DOCUMENTS.VIEW_PRICING);

  // Back from the review screen or a conversion: show what it changed.
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  if (isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (error || !p) {
    return (
      <Centered>
        <ErrorText message={error instanceof Error ? error.message : `${NAME} not found`} />
        <Button title="Try again" tone="secondary" onPress={() => void refetch()} />
      </Centered>
    );
  }

  const canApprove = can(PERMISSIONS.PROFORMA_INVOICES.APPROVE);
  const closed = CLOSED_STATUSES.includes(p.status);
  const approver = personName(p.approvedBy);
  const targets = actions.convertTargets(p);
  const amount = (v: number | string | null | undefined) => (hide.hidden ? hide.rupees(0) : money(v));

  // What to do now, and what was said about it (the web's "next step" card).
  const nextStep = ((): { title: string; body: string } | null => {
    const said = (text?: string | null) => (text ? `“${text}”\n` : '');
    switch (p.status) {
      case PROFORMA_STATUS.DRAFT:
        return { title: 'Finish it and send it for approval', body: 'Edit it, check the items and prices, then send it.' };
      case PROFORMA_STATUS.PENDING_APPROVAL:
        return canApprove
          ? { title: 'Your decision', body: 'Check the rates, then approve it or return it with a remark.' }
          : { title: 'Waiting for approval', body: 'An approver will approve it or return it with a remark.' };
      case PROFORMA_STATUS.RETURNED:
        return { title: 'Returned for changes', body: `${said(p.approvalRemarks)}${approver ? `Returned by ${approver}${p.returnedAt ? ` on ${formatDate(p.returnedAt)}` : ''}. ` : ''}Edit it and send it again.` };
      case PROFORMA_STATUS.APPROVED:
        return { title: 'Waiting for the customer', body: 'Send the PDF to the customer. When they confirm, convert it.' };
      case PROFORMA_STATUS.CONVERTED:
        return { title: 'Converted', body: `It became ${[...(p.convertedSalesOrders ?? []).map((d) => d.soNumber), ...(p.convertedInvoices ?? []).map((d) => d.invoiceNumber)].join(', ') || 'a Sales Order or an Invoice'}.` };
      case PROFORMA_STATUS.CANCELLED:
        return { title: 'Cancelled', body: `${said(p.cancellationReason)}${p.cancelledAt ? `Cancelled on ${formatDate(p.cancelledAt)}. ` : ''}It can be restored as a Draft with the same number.` };
      default:
        return null;
    }
  })();

  const linked: { id: string; kind: string; number: string; status: string; route: string }[] = [
    ...(p.quotation ? [{ id: p.quotation.id, kind: 'Made from Quotation', number: p.quotation.quotationNumber, status: '', route: '/sales/quotations/[id]' }] : []),
    ...(p.salesOrder ? [{ id: p.salesOrder.id, kind: 'Made from Sales Order', number: p.salesOrder.soNumber, status: '', route: '/sales/sales-orders/[id]' }] : []),
    ...(p.convertedSalesOrders ?? []).map((d) => ({ id: d.id, kind: 'Sales Order', number: d.soNumber, status: d.status, route: '/sales/sales-orders/[id]' })),
    ...(p.convertedInvoices ?? []).map((d) => ({ id: d.id, kind: 'Invoice', number: d.invoiceNumber, status: d.status, route: '/sales/invoices/[id]' })),
  ];

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: TAB.ITEMS, label: 'Items', count: p.items?.length ?? 0 },
    { key: TAB.DETAILS, label: 'Details' },
    { key: TAB.LINKED, label: 'Linked documents', count: linked.length },
    { key: TAB.HISTORY, label: 'History' },
  ];

  // The company's own fields with their saved values (a confidential one only for those who may see prices).
  const customRows = (fields.data ?? [])
    .filter((f) => !f.isConfidential || canViewConfidential)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((f) => {
      const value = p.customFields?.[f.fieldKey];
      const text = value === undefined || value === null || value === '' ? null : f.fieldType === 'checkbox' ? (value ? 'Yes' : 'No') : String(value);
      return { key: f.fieldKey, label: f.displayLabel, text };
    })
    .filter((r) => r.text !== null);

  const bill = addressCopy(p.billTo);
  const ship = addressCopy(p.shipTo);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={styles.page}>
        <ScreenTitle back="Proforma Invoices" />

        <View style={{ gap: spacing.xs }}>
          <View style={styles.numberRow}>
            <Text style={[styles.number, { flex: 1 }]} accessibilityRole="header">{p.proformaNumber}</Text>
            <Pressable onPress={() => actions.open(p)} accessibilityRole="button" accessibilityLabel="Actions" style={({ pressed }) => [styles.more, pressed && { opacity: 0.6 }]}>
              <Ionicons name="ellipsis-horizontal" size={22} color={colors.ink} />
            </Pressable>
          </View>
          <StatusPill status={p.status} edited={Boolean(p.editedAt)} />
          <Text style={styles.sub}>
            Dated {formatDate(p.proformaDate)}
            {p.validUntil ? ` · Valid until ${formatDate(p.validUntil)}${closed ? '' : ` · ${daysLeft(p.validUntil)}`}` : ''}
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.totalLabel}>Grand Total</Text>
          <Text style={styles.total}>{amount(p.grandTotal)}</Text>
          <Text style={styles.sub}>{Number(p.taxAmount) === 0 ? 'No GST' : `Taxable ${amount(p.subtotal)} + GST ${amount(p.taxAmount)}`}</Text>
        </View>

        {nextStep ? (
          <View style={styles.card}>
            <Text style={styles.nextTitle}>{nextStep.title}</Text>
            <Text style={styles.sub}>{nextStep.body}</Text>
          </View>
        ) : null}

        {targets.map((t) => <Button key={t.key} title={t.label} onPress={() => router.push({ pathname: t.pathname as never, params: t.params })} />)}

        <Button title="Share PDF" tone="secondary" onPress={() => void actions.share(p)} busy={actions.sharing} />

        {can(PERMISSIONS.PROFORMA_INVOICES.UPDATE) && EDITABLE_PROFORMA_STATUSES.includes(p.status) && p.status !== PROFORMA_STATUS.PENDING_APPROVAL ? (
          <Button title="Edit" tone="secondary" onPress={() => router.push({ pathname: '/sales/proforma-invoices/edit', params: { id: p.id } })} />
        ) : null}

        {p.status === PROFORMA_STATUS.PENDING_APPROVAL && canApprove ? (
          <Button
            title="Review"
            onPress={() =>
              router.push({
                pathname: '/document/[kind]/[id]',
                params: { kind: DOCUMENT_TYPE.PROFORMA_INVOICE, id: p.id, group: TODAY_GROUP.APPROVE, number: p.proformaNumber, party: p.vendor?.name ?? '', date: p.createdAt },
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
              {(p.items ?? []).map((item, i) => (
                <View key={item.id ?? i} style={[styles.line, i > 0 && styles.lineDivider]}>
                  <View style={styles.lineTop}>
                    <Text style={styles.lineNo}>{i + 1}</Text>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.lineName}>{item.partName}</Text>
                      {item.hsn ? <Text style={styles.small}>HSN {item.hsn}</Text> : null}
                      {item.scopeOfWork ? <Text style={[styles.small, { fontStyle: 'italic' }]}>{item.scopeOfWork}</Text> : null}
                    </View>
                    <Text style={styles.lineTotal}>{amount(item.totalAmount)}</Text>
                  </View>
                  <Text style={styles.small}>
                    {Number(item.qty)} {item.uom} × {amount(item.unitPrice)}
                    {Number(item.discount) ? ` · Disc ${Number(item.discount)}${item.discountType === DISCOUNT_TYPE.AMOUNT ? '' : '%'}` : ''} · GST {Number(item.taxRate)}%
                  </Text>
                </View>
              ))}
              {(p.items ?? []).length === 0 ? <Text style={[styles.sub, { padding: spacing.md }]}>No items.</Text> : null}
            </View>

            <View style={styles.card}>
              <SumRow label="Taxable amount" value={amount(p.subtotal)} />
              <SumRow label="GST" value={amount(p.taxAmount)} />
              {Number(p.extraDiscount) ? <SumRow label={`Extra Discount (${Number(p.extraDiscount)}%)`} value={`-${amount(p.discountAmount)}`} /> : null}
              {Number(p.tcsAmount) > 0 ? <SumRow label={`TCS (${Number(p.tcsRate) || 0}%)`} value={amount(p.tcsAmount)} /> : null}
              <View style={styles.sumTotal}>
                <Text style={styles.nextTitle}>Grand Total</Text>
                <Text style={styles.nextTitle}>{amount(p.grandTotal)}</Text>
              </View>
            </View>
          </View>
        ) : null}

        {tab === TAB.DETAILS ? (
          <View style={{ gap: spacing.lg }}>
            <View>
              <SectionHeader>Customer</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Name" value={p.vendor ? hide.text(p.vendor.name) : null} />
                <InfoRow label="GSTIN" value={p.vendor?.gstin ? hide.text(p.vendor.gstin) : null} />
                <InfoRow label="Bill to" value={bill ? hide.text(bill) : null} />
                <InfoRow label="Ship to" value={ship ? hide.text(ship) : null} />
                <InfoRow label="City" value={p.vendor?.city ? hide.text(p.vendor.city) : null} />
              </View>
            </View>
            <View>
              <SectionHeader>Order and terms</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Customer PO" value={p.customerPoNumber ?? null} />
                <InfoRow label="Customer PO date" value={p.poDate ? formatDate(p.poDate) : null} />
                <InfoRow label="Payment terms" value={p.paymentTerms ?? null} />
                <InfoRow label="Project" value={p.projectName ?? null} />
                <InfoRow label="Project code" value={p.projectCode ?? null} />
                <InfoRow label="Client" value={p.clientName ?? null} />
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
            {p.notes ? (
              <View>
                <SectionHeader>Proforma Notes</SectionHeader>
                <View style={styles.card}><Text style={styles.body}>{p.notes}</Text></View>
              </View>
            ) : null}
            {p.terms ? (
              <View>
                <SectionHeader>Terms & Conditions</SectionHeader>
                <View style={styles.card}><Text style={styles.body}>{p.terms}</Text></View>
              </View>
            ) : null}
          </View>
        ) : null}

        {tab === TAB.LINKED ? (
          linked.length === 0 ? (
            <Text style={[styles.sub, { textAlign: 'center', paddingVertical: spacing.lg }]}>Nothing is linked to this Proforma yet.</Text>
          ) : (
            <View style={[styles.card, { padding: 0 }]}>
              {linked.map((doc, i) => (
                <Pressable
                  key={`${doc.kind}-${doc.id}`}
                  onPress={() => router.push({ pathname: doc.route as never, params: { id: doc.id } })}
                  accessibilityRole="button"
                  style={[styles.linked, i > 0 && styles.lineDivider]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.lineName}>{doc.number}</Text>
                    <Text style={styles.small}>{[doc.kind, doc.status ? statusInWords(doc.status) : null].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Pressable>
              ))}
            </View>
          )
        ) : null}

        {tab === TAB.HISTORY ? <HistoryTimeline entries={p.auditLogs ?? []} /> : null}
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
    linked: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, minHeight: 56 },
    sumRow: { flexDirection: 'row', justifyContent: 'space-between' },
    sumTotal: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: c.outline, paddingTop: spacing.sm, marginTop: spacing.xs },
  });
