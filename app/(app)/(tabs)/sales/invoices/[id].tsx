import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { DISCOUNT_TYPE, TODAY_GROUP } from 'floman-shared/constants';
import { DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { INVOICE_STATUS, PAYMENT_STATUS } from 'floman-shared/statuses';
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
import { getInvoice } from '@/features/invoices/api';
import { StatusPill } from '@/features/invoices/components/StatusPill';
import { addressCopy, money, personName, receivedLabel, statusInWords, takesPayment } from '@/features/invoices/text';
import { useInvoiceActions } from '@/features/invoices/useInvoiceActions';
import { listCustomFields } from '@/features/quotations/api';
import { HistoryTimeline } from '@/features/quotations/components/HistoryTimeline';
import { daysAgo, formatDate } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';

const TAB = { ITEMS: 'items', DETAILS: 'details', MONEY: 'money', LINKED: 'linked', HISTORY: 'history' } as const;
type Tab = (typeof TAB)[keyof typeof TAB];

/**
 * One Invoice, as the web's side panel: the total and what is received, what to do next, then Items, Details, Money in
 * (payments and Credit Notes), Linked documents and History. Review opens the Approve / Return screen; Receive opens the
 * Receive form on this invoice.
 */
export default function InvoiceDetail() {
  const { id, tab: tabParam } = useLocalSearchParams<{ id: string; tab?: string }>();
  const router = useRouter();
  const { can } = useSession();
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const hide = useHide();
  const [tab, setTab] = useState<Tab>(tabParam === TAB.HISTORY ? TAB.HISTORY : TAB.ITEMS);
  // The ⋯ menu: Edit, Duplicate, Share PDF, Receive, View history (this screen's own tab), Cancel, Restore.
  const actions = useInvoiceActions({ onHistory: () => setTab(TAB.HISTORY) });

  const { data: inv, error, isLoading, refetch } = useQuery({ queryKey: ['invoice', id], queryFn: () => getInvoice(id!) });
  const fields = useQuery({ queryKey: ['custom-fields', DOCUMENT_TYPE.INVOICE], queryFn: () => listCustomFields(DOCUMENT_TYPE.INVOICE), retry: false });
  const canViewConfidential = can(PERMISSIONS.DOCUMENTS.VIEW_PRICING);

  // Back from the review screen or Receive: show what it changed.
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  if (isLoading) return <Centered><ActivityIndicator color={colors.brandText} /></Centered>;
  if (error || !inv) {
    return (
      <Centered>
        <ErrorText message={error instanceof Error ? error.message : 'Invoice not found'} />
        <Button title="Try again" tone="secondary" onPress={() => void refetch()} />
      </Centered>
    );
  }

  const canApprove = can(PERMISSIONS.INVOICES.APPROVE);
  const approver = personName(inv.approvedBy);
  const approved = inv.status === INVOICE_STATUS.APPROVED;
  const open = takesPayment(inv);
  const late = open && inv.dueDate ? daysAgo(inv.dueDate) : 0;
  const amount = (v: number | string | null | undefined) => (hide.hidden ? hide.rupees(0) : money(v));

  // What to do now, and what was said about it (the web's "next step" card).
  const nextStep = ((): { title: string; body: string } | null => {
    const said = (text?: string | null) => (text ? `“${text}”\n` : '');
    switch (inv.status) {
      case INVOICE_STATUS.DRAFT:
        return { title: 'Finish it and send it for approval', body: 'Edit it, check the items, GST and prices, then send it.' };
      case INVOICE_STATUS.PENDING_APPROVAL:
        return canApprove
          ? { title: 'Your decision', body: 'Check the items, GST and totals, then approve it or return it with a remark.' }
          : { title: 'Waiting for approval', body: 'An approver will approve it or return it with a remark.' };
      case INVOICE_STATUS.RETURNED:
        return { title: 'Returned for changes', body: `${said(inv.approvalRemarks)}${approver ? `Returned by ${approver}${inv.returnedAt ? ` on ${formatDate(inv.returnedAt)}` : ''}. ` : ''}Edit it and send it again.` };
      case INVOICE_STATUS.APPROVED:
        return inv.paymentStatus === PAYMENT_STATUS.PAID
          ? { title: 'All received', body: 'The customer has paid this invoice in full.' }
          : { title: late > 0 ? `${late} ${late === 1 ? 'day' : 'days'} late` : 'Waiting for the money', body: `Share the PDF with the customer. When the money comes in, press Receive.${inv.dueDate ? `\nDue on ${formatDate(inv.dueDate)}.` : ''}` };
      case INVOICE_STATUS.CANCELLED:
        return { title: 'Cancelled', body: `${said(inv.cancellationReason)}${inv.cancelledAt ? `Cancelled on ${formatDate(inv.cancelledAt)}. ` : ''}It can be restored as a Draft with the same number.` };
      default:
        return null;
    }
  })();

  const payments = (inv.paymentLinks ?? []).filter((p) => p.payment);
  const notes = inv.creditNotes ?? [];
  const linked: { id: string; kind: string; number: string; status: string; total: number | string | null; date: string | null; route?: string }[] = [
    ...(inv.salesOrder ? [{ id: inv.salesOrder.id, kind: 'Sales Order', number: inv.salesOrder.soNumber, status: inv.salesOrder.status ?? '', total: null, date: null, route: '/sales/sales-orders/[id]' }] : []),
    ...(inv.proformaInvoice ? [{ id: inv.proformaInvoice.id, kind: 'Proforma Invoice', number: inv.proformaInvoice.proformaNumber, status: inv.proformaInvoice.status, total: null, date: null }] : []),
    ...notes.map((n) => ({ id: n.id, kind: 'Credit Note', number: n.noteNumber, status: n.status, total: n.grandTotal, date: n.noteDate ?? null, route: '/sales/credit-notes/[id]' })),
  ];

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: TAB.ITEMS, label: 'Items', count: inv.items?.length ?? 0 },
    { key: TAB.DETAILS, label: 'Details' },
    ...(approved ? [{ key: TAB.MONEY, label: 'Money in', count: payments.length }] : []),
    { key: TAB.LINKED, label: 'Linked documents', count: linked.length },
    { key: TAB.HISTORY, label: 'History' },
  ];

  // The company's own fields with their saved values (a confidential one only for those who may see prices).
  const customRows = (fields.data ?? [])
    .filter((f) => !f.isConfidential || canViewConfidential)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((f) => {
      const value = inv.customFields?.[f.fieldKey];
      const text = value === undefined || value === null || value === '' ? null : f.fieldType === 'checkbox' ? (value ? 'Yes' : 'No') : String(value);
      return { key: f.fieldKey, label: f.displayLabel, text };
    })
    .filter((r) => r.text !== null);

  const bill = addressCopy(inv.billTo);
  const ship = addressCopy(inv.shipTo);
  const deductions = [
    Number(inv.tcsAmount) > 0 && { label: `TCS (${Number(inv.tcsRate) || 0}%)`, value: Number(inv.tcsAmount), sign: '' },
    Number(inv.gstTdsAmount) > 0 && { label: `GST TDS (${Number(inv.gstTdsRate) || 0}%)`, value: Number(inv.gstTdsAmount), sign: '-' },
    Number(inv.incomeTdsAmount) > 0 && { label: `TDS (${Number(inv.incomeTdsRate) || 0}%)`, value: Number(inv.incomeTdsAmount), sign: '-' },
  ].filter(Boolean) as { label: string; value: number; sign: string }[];

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView contentContainerStyle={styles.page}>
        <ScreenTitle back="Invoices" />

        <View style={{ gap: spacing.xs }}>
          <View style={styles.numberRow}>
            <Text style={[styles.number, { flex: 1 }]} accessibilityRole="header">{inv.invoiceNumber}</Text>
            <Pressable onPress={() => actions.open(inv)} accessibilityRole="button" accessibilityLabel="Actions" style={({ pressed }) => [styles.more, pressed && { opacity: 0.6 }]}>
              <Ionicons name="ellipsis-horizontal" size={22} color={colors.ink} />
            </Pressable>
          </View>
          <StatusPill status={inv.status} edited={Boolean(inv.editedAt)} />
          <Text style={styles.sub}>
            Dated {formatDate(inv.invoiceDate)}
            {inv.dueDate ? ` · Due ${formatDate(inv.dueDate)}` : ''}
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.totalLabel}>Grand Total</Text>
          <Text style={styles.total}>{amount(inv.grandTotal)}</Text>
          <Text style={styles.sub}>{Number(inv.taxAmount) === 0 ? 'No GST' : `Taxable ${amount(inv.totalAmount)} + GST ${amount(inv.taxAmount)}`}</Text>
          {approved ? (
            <View style={styles.moneyRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.small}>Received</Text>
                <Text style={[styles.nextTitle, { color: colors.receive }]}>{amount(inv.paidAmount ?? 0)}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.small}>Balance</Text>
                <Text style={[styles.nextTitle, late > 0 && { color: colors.danger }]}>{amount(inv.balanceAmount ?? 0)}</Text>
              </View>
              <Text style={styles.small}>{receivedLabel(inv.paymentStatus)}</Text>
            </View>
          ) : null}
        </View>

        {nextStep ? (
          <View style={styles.card}>
            <Text style={styles.nextTitle}>{nextStep.title}</Text>
            <Text style={styles.sub}>{nextStep.body}</Text>
          </View>
        ) : null}

        {open && actions.canReceive ? <Button title="Receive" tone="receive" onPress={() => actions.receive(inv)} /> : null}

        <Button title="Share PDF" tone="secondary" onPress={() => void actions.share(inv)} busy={actions.sharing} />

        {approved && can(PERMISSIONS.CREDIT_NOTES.CREATE) ? (
          <Button title="Create Credit Note" tone="secondary" onPress={() => router.push({ pathname: '/sales/credit-notes/edit', params: { sourceId: inv.id } })} />
        ) : null}

        {can(PERMISSIONS.INVOICES.UPDATE) && (inv.status === INVOICE_STATUS.DRAFT || inv.status === INVOICE_STATUS.RETURNED) ? (
          <Button title="Edit" onPress={() => router.push({ pathname: '/sales/invoices/edit', params: { id: inv.id } })} />
        ) : null}

        {inv.status === INVOICE_STATUS.PENDING_APPROVAL && canApprove ? (
          <Button
            title="Review"
            onPress={() =>
              router.push({
                pathname: '/document/[kind]/[id]',
                params: { kind: DOCUMENT_TYPE.INVOICE, id: inv.id, group: TODAY_GROUP.APPROVE, number: inv.invoiceNumber, party: inv.vendor?.name ?? '', date: inv.createdAt },
              })
            }
          />
        ) : null}

        {/* Items, Details, Money in, Linked documents, History */}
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
              {(inv.items ?? []).map((item, i) => (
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
                  {/* What it bills from: "Billing from: DC/… · 2 NOS" / "Extra material: IDC/… · 2 KGS" */}
                  {(item.dcLinks ?? []).map((l) => (
                    <Text key={l.id} style={styles.small}>Billing from: {l.dcItem?.deliveryChallan?.dcNumber ?? ''} · {Number(l.usedQty)} {l.dcItem?.uom ?? ''}</Text>
                  ))}
                  {(item.inwardLinks ?? []).map((l) => (
                    <Text key={l.id} style={styles.small}>Extra material: {l.inwardDcItem?.inwardDc?.idcNumber ?? ''} · {Number(l.usedQty)} {l.inwardDcItem?.uom ?? ''}</Text>
                  ))}
                </View>
              ))}
              {(inv.items ?? []).length === 0 ? <Text style={[styles.sub, { padding: spacing.md }]}>No items.</Text> : null}
            </View>

            <View style={styles.card}>
              <SumRow label="Taxable amount" value={amount(inv.totalAmount)} />
              <SumRow label="GST" value={amount(inv.taxAmount)} />
              {Number(inv.extraDiscount) ? <SumRow label={`Extra Discount (${Number(inv.extraDiscount)}%)`} value={`-${amount(inv.discountAmount)}`} /> : null}
              {deductions.map((d) => <SumRow key={d.label} label={d.label} value={`${d.sign}${amount(d.value)}`} />)}
              <View style={styles.sumTotal}>
                <Text style={styles.nextTitle}>Grand Total</Text>
                <Text style={styles.nextTitle}>{amount(inv.grandTotal)}</Text>
              </View>
            </View>
          </View>
        ) : null}

        {tab === TAB.DETAILS ? (
          <View style={{ gap: spacing.lg }}>
            <View>
              <SectionHeader>Customer</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Name" value={inv.vendor ? hide.text(inv.vendor.name) : null} />
                <InfoRow label="GSTIN" value={inv.vendor?.gstin ? hide.text(inv.vendor.gstin) : null} />
                <InfoRow label="Bill to" value={bill ? hide.text(bill) : null} />
                <InfoRow label="Ship to" value={ship ? hide.text(ship) : null} />
                <InfoRow label="City" value={inv.vendor?.city ? hide.text(inv.vendor.city) : null} />
              </View>
            </View>
            <View>
              <SectionHeader>Order and terms</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Sales Order" value={inv.salesOrder?.soNumber ?? null} />
                <InfoRow label="Customer PO" value={inv.customerPoNumber ?? null} />
                <InfoRow label="Customer PO date" value={inv.poDate ? formatDate(inv.poDate) : null} />
                <InfoRow label="Reference" value={inv.reference ?? null} />
                <InfoRow label="Payment terms" value={inv.paymentTerms ?? null} />
                <InfoRow label="E-Way Bill" value={inv.ewayBillNo ?? null} />
              </View>
            </View>
            <View>
              <SectionHeader>Project</SectionHeader>
              <View style={[styles.card, { gap: spacing.md }]}>
                <InfoRow label="Project" value={inv.projectName ?? null} />
                <InfoRow label="Project code" value={inv.projectCode ?? null} />
                <InfoRow label="Client" value={inv.clientName ?? null} />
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
            {inv.notes ? (
              <View>
                <SectionHeader>Invoice & Dispatch Notes</SectionHeader>
                <View style={styles.card}><Text style={styles.body}>{inv.notes}</Text></View>
              </View>
            ) : null}
            {inv.terms ? (
              <View>
                <SectionHeader>Terms & Conditions</SectionHeader>
                <View style={styles.card}><Text style={styles.body}>{inv.terms}</Text></View>
              </View>
            ) : null}
          </View>
        ) : null}

        {tab === TAB.MONEY ? (
          payments.length === 0 ? (
            <Text style={[styles.sub, { textAlign: 'center', paddingVertical: spacing.lg }]}>Nothing has been received on this invoice yet.</Text>
          ) : (
            <View style={[styles.card, { padding: 0 }]}>
              {payments.map((p, i) => (
                <Pressable
                  key={p.id}
                  onPress={() => router.push({ pathname: '/ledger/payments/[id]', params: { id: p.payment.id } })}
                  accessibilityRole="button"
                  style={[styles.linked, i > 0 && styles.lineDivider]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.lineName}>{formatDate(p.payment.paymentDate)}</Text>
                    <Text style={styles.small}>{[p.payment.mode, statusInWords(p.payment.status)].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <Text style={styles.lineTotal}>{amount(p.amount)}</Text>
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Pressable>
              ))}
            </View>
          )
        ) : null}

        {tab === TAB.LINKED ? (
          linked.length === 0 ? (
            <Text style={[styles.sub, { textAlign: 'center', paddingVertical: spacing.lg }]}>Nothing is linked to this invoice yet.</Text>
          ) : (
            <View style={[styles.card, { padding: 0 }]}>
              {linked.map((doc, i) => (
                <Pressable
                  key={doc.id}
                  disabled={!doc.route}
                  onPress={() => doc.route && router.push({ pathname: doc.route as never, params: { id: doc.id } })}
                  accessibilityRole={doc.route ? 'button' : 'text'}
                  style={[styles.linked, i > 0 && styles.lineDivider]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.lineName}>{doc.number}</Text>
                    <Text style={styles.small}>{[doc.kind, doc.date ? formatDate(doc.date) : null, doc.status ? statusInWords(doc.status) : null].filter(Boolean).join(' · ')}</Text>
                  </View>
                  {doc.total !== null ? <Text style={styles.lineTotal}>{amount(doc.total)}</Text> : null}
                  {doc.route ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
                </Pressable>
              ))}
            </View>
          )
        ) : null}

        {tab === TAB.HISTORY ? <HistoryTimeline entries={inv.auditLogs ?? []} /> : null}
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
    moneyRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider, paddingTop: spacing.sm, marginTop: spacing.xs },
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
