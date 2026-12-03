import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DOCUMENT_EDIT_TEXT, MENU_REASON } from 'floman-shared/constants';
import { SHARE_DOCUMENT, SHARE_TEXT, canShareStatus } from 'floman-shared/share';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { EDITABLE_PROFORMA_STATUSES, INVOICE_STATUS, PROFORMA_STATUS, SO_STATUS } from 'floman-shared/statuses';
import { useState } from 'react';
import { Alert, Pressable } from 'react-native';
import { Text } from '@/components/AppText';
import { ActionSheet, type SheetAction } from '@/components/ActionSheet';
import { BusyModal } from '@/components/BusyModal';
import { ReasonSheet } from '@/components/ReasonSheet';
import { useSession } from '@/features/auth/session';
import { getDocumentLock } from '@/features/company/api';
import { notify } from '@/lib/notify';
import { sharePdf } from '@/lib/sharePdf';
import { useColors } from '@/theme';
import { cancelProforma, proformaEditCheck, restoreProforma, type Proforma } from './api';
import { APPROVED_PROFORMA_STATUSES, pdfName } from './text';
import { cancelEntry, convertEntry, duplicateEntry, editEntry, openReview, restoreEntry, reviewEntry, sendEntries } from '@/lib/documentMenu';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The name the screens use for this kind of document (shared/documentTypes.ts). */
const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.PROFORMA_INVOICE];

/** What it became that is not cancelled: its Cancel waits for them. */
export const liveConversions = (p: Pick<Proforma, 'convertedSalesOrders' | 'convertedInvoices'>): string[] => [
  ...(p.convertedSalesOrders ?? []).filter((so) => so.status !== SO_STATUS.CANCELLED).map((so) => so.soNumber),
  ...(p.convertedInvoices ?? []).filter((inv) => inv.status !== INVOICE_STATUS.CANCELLED).map((inv) => inv.invoiceNumber),
];

/**
 * What an approved Proforma can become (once), as the web: from a Quotation only a Sales Order, from a Sales Order only
 * an Invoice, a direct one either. The form opens filled, and saving marks the Proforma Converted.
 */
export function useConvertTargets() {
  const { can } = useSession();
  const canSo = can(PERMISSIONS.SALES_ORDERS.CREATE);
  const canInvoice = can(PERMISSIONS.INVOICES.CREATE);
  return (p: Proforma): { key: string; label: string; pathname: string; params: Record<string, string> }[] => {
    if (p.status !== PROFORMA_STATUS.APPROVED) return [];
    return [
      ...(canSo && !p.salesOrderId
        ? [{ key: 'so', label: 'Convert to Sales Order', pathname: '/sales/sales-orders/edit', params: p.quotationId ? { fromQuotation: p.quotationId, proforma: p.id } : { fromProforma: p.id } }]
        : []),
      ...(canInvoice && !p.quotationId
        ? [{ key: 'invoice', label: 'Convert to Invoice', pathname: '/sales/invoices/edit', params: p.salesOrderId ? { fromSo: p.salesOrderId, proforma: p.id } : { fromProforma: p.id } }]
        : []),
    ];
  };
}

/**
 * What a Proforma can do, as the web's ⋯ menu: Review, Edit, Duplicate, Convert (once), Share PDF, Send Email, Send WhatsApp, View history, Restore, Cancel.
 * An item that doesn't apply now is greyed with the reason (src/lib/documentMenu.ts). `open(doc)` shows the menu; render `sheets` once on the screen.
 * `onHistory`: where View history goes when the screen can show it itself (the detail's History tab).
 */
export function useProformaActions(options: { onHistory?: (p: Proforma) => void } = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const colors = useColors();
  const { can } = useSession();
  const convertTargets = useConvertTargets();
  const [target, setTarget] = useState<Proforma | null>(null);
  const [menu, setMenu] = useState(false);
  const [cancelFor, setCancelFor] = useState<Proforma | null>(null);
  const [restoreFor, setRestoreFor] = useState<Proforma | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The company's "Lock Approved & Cancelled Docs": Edit (approved) and Restore wait while it is on.
  const lock = useQuery({ queryKey: ['document-lock'], queryFn: getDocumentLock, retry: false });
  const locked = lock.data === true;

  const canCreate = can(PERMISSIONS.PROFORMA_INVOICES.CREATE);
  const canUpdate = can(PERMISSIONS.PROFORMA_INVOICES.UPDATE);
  // The server lets only someone who may approve cancel a Proforma.
  const canCancel = can(PERMISSIONS.PROFORMA_INVOICES.APPROVE);

  const changed = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ['proformas'] });
    void queryClient.invalidateQueries({ queryKey: ['proforma', id] });
    void queryClient.invalidateQueries({ queryKey: ['quotation'] });
    void queryClient.invalidateQueries({ queryKey: ['sales-order'] });
  };

  const edit = (p: Proforma) => router.push({ pathname: '/sales/proforma-invoices/edit', params: { id: p.id } });

  // Share PDF: the server makes it (the default print template), then the phone's share sheet opens (WhatsApp, email, save).
  const [preparing, setPreparing] = useState(false);
  const share = async (p: Proforma) => {
    setPreparing(true);
    try {
      await sharePdf(`/proforma-invoices/${p.id}/pdf`, pdfName(p), `${NAME} ${p.proformaNumber}`);
    } catch (e) {
      Alert.alert('Could not share the PDF', message(e));
    } finally {
      setPreparing(false);
    }
  };

  // An approved or converted Proforma: asked first what stops it; a block is told with its words.
  const editApproved = async (p: Proforma) => {
    try {
      const block = await proformaEditCheck(p.id);
      if (block) Alert.alert(DOCUMENT_EDIT_TEXT.blockedTitle('Proforma'), block.message, [{ text: DOCUMENT_EDIT_TEXT.OK }]);
      else edit(p);
    } catch (e) {
      Alert.alert(DOCUMENT_EDIT_TEXT.CHECK_FAILED('Proforma'), message(e));
    }
  };

  const cancel = useMutation({
    mutationFn: ({ p, reason }: { p: Proforma; reason: string }) => cancelProforma(p.id, reason),
    onSuccess: ({ message: said }, { p }) => {
      changed(p.id);
      notify(said ?? `${NAME} "${p.proformaNumber}" cancelled.`);
      setCancelFor(null);
    },
    onError: (e) => setError(message(e)),
  });

  const restore = useMutation({
    mutationFn: ({ p, reason }: { p: Proforma; reason: string }) => restoreProforma(p.id, reason),
    onSuccess: ({ message: said }, { p }) => {
      changed(p.id);
      notify(said);
      setRestoreFor(null);
      // Back as a Draft: its form opens straight away.
      edit(p);
    },
    onError: (e) => setError(message(e)),
  });

  const actionsFor = (p: Proforma): SheetAction[] => {
    const cancelled = p.status === PROFORMA_STATUS.CANCELLED;
    const live = liveConversions(p);
    const shareWhy = !canShareStatus(SHARE_DOCUMENT.PROFORMA_INVOICE, p.status) && SHARE_TEXT.APPROVE_FIRST;
    // Approved: converts once. From a Quotation only a Sales Order, from a Sales Order only an Invoice.
    const notNow = p.status === PROFORMA_STATUS.CONVERTED ? MENU_REASON.CONVERTED_ONCE : p.status !== PROFORMA_STATUS.APPROVED && MENU_REASON.convertWhen(NAME, 'approved');
    return [
      ...reviewEntry(canCancel, () => openReview(DOCUMENT_TYPE.PROFORMA_INVOICE, { id: p.id, number: p.proformaNumber, party: p.vendor?.name, date: p.createdAt }), p.status !== PROFORMA_STATUS.PENDING_APPROVAL && MENU_REASON.REVIEW_ONLY_WAITING),
      ...editEntry({
        canUpdate,
        cancelled: cancelled && NAME,
        direct: EDITABLE_PROFORMA_STATUSES.includes(p.status),
        onEdit: () => edit(p),
        approved: APPROVED_PROFORMA_STATUSES.includes(p.status),
        locked,
        docs: 'Proformas',
        onEditApproved: () => void editApproved(p),
      }),
      ...duplicateEntry(canCreate, () => router.push({ pathname: '/sales/proforma-invoices/edit', params: { duplicateFrom: p.id } })),
      ...convertEntry(DOCUMENT_TYPE.PROFORMA_INVOICE, {
        SALES_ORDER: {
          onPress: () => router.push({ pathname: '/sales/sales-orders/edit', params: p.quotationId ? { fromQuotation: p.quotationId, proforma: p.id } : { fromProforma: p.id } }),
          why: notNow || (Boolean(p.salesOrderId) && MENU_REASON.PI_FROM_SO),
        },
        INVOICE: {
          onPress: () => router.push({ pathname: '/sales/invoices/edit', params: p.salesOrderId ? { fromSo: p.salesOrderId, proforma: p.id } : { fromProforma: p.id } }),
          why: notNow || (Boolean(p.quotationId) && MENU_REASON.PI_FROM_QUOTATION),
        },
      }, can),
      { label: 'Share PDF', onPress: () => void share(p) },
      ...sendEntries(DOCUMENT_TYPE.PROFORMA_INVOICE, p.id, shareWhy),
      {
        label: 'View history',
        onPress: () => (options.onHistory ? options.onHistory(p) : router.push({ pathname: '/sales/proforma-invoices/[id]', params: { id: p.id, tab: 'history' } })),
      },
      ...restoreEntry(canUpdate, cancelled, NAME, locked, () => { setError(null); setRestoreFor(p); }),
      ...cancelEntry(canCancel, cancelled, () => { setError(null); setCancelFor(p); }, live.length > 0 && DOCUMENT_EDIT_TEXT.cancelFirst(live)),
    ];
  };

  // "Need to correct it? Edit keeps the same number." — in the Cancel box of an approved Proforma.
  const editInstead =
    cancelFor && canUpdate && !locked && APPROVED_PROFORMA_STATUSES.includes(cancelFor.status) ? (
      <Pressable
        onPress={() => {
          const p = cancelFor;
          setCancelFor(null);
          void editApproved(p);
        }}
        accessibilityRole="button"
        style={{ minHeight: 44, justifyContent: 'center' }}
      >
        <Text style={{ color: colors.ink }}>
          {DOCUMENT_EDIT_TEXT.CANCEL_HINT} <Text style={{ fontWeight: '700', textDecorationLine: 'underline' }}>{DOCUMENT_EDIT_TEXT.EDIT_INSTEAD}</Text>
        </Text>
      </Pressable>
    ) : null;

  const sheets = (
    <>
      <BusyModal visible={preparing} text="Preparing the PDF…" />
      <ActionSheet visible={menu} title={target?.proformaNumber} actions={target ? actionsFor(target) : []} onClose={() => setMenu(false)} />
      <ReasonSheet
        visible={cancelFor !== null}
        title={`Cancel ${NAME}`}
        description={cancelFor ? `Are you sure you want to mark Proforma ${cancelFor.proformaNumber} as CANCELLED? It can no longer be converted.` : ''}
        extra={editInstead}
        label="Cancellation Reason"
        placeholder="e.g. Customer dropped the requirement, prices revised..."
        confirmText="Yes, Cancel Proforma"
        cancelText="Keep Active"
        tone="danger"
        required
        busy={cancel.isPending}
        error={error}
        onConfirm={(reason) => cancelFor && cancel.mutate({ p: cancelFor, reason })}
        onClose={() => setCancelFor(null)}
      />
      <ReasonSheet
        visible={restoreFor !== null}
        title={DOCUMENT_EDIT_TEXT.restoreTitle(NAME)}
        description={restoreFor ? `${NAME} ${restoreFor.proformaNumber} ${DOCUMENT_EDIT_TEXT.RESTORE_BODY}` : ''}
        label={DOCUMENT_EDIT_TEXT.REASON_LABEL}
        placeholder={DOCUMENT_EDIT_TEXT.REASON_PLACEHOLDER}
        suggestions={DOCUMENT_EDIT_TEXT.REASON_SUGGESTIONS}
        confirmText={DOCUMENT_EDIT_TEXT.RESTORE_CONFIRM}
        cancelText={DOCUMENT_EDIT_TEXT.KEEP_CANCELLED}
        busy={restore.isPending}
        error={error}
        onConfirm={(reason) => restoreFor && restore.mutate({ p: restoreFor, reason })}
        onClose={() => setRestoreFor(null)}
      />
    </>
  );

  return {
    open: (p: Proforma) => {
      setTarget(p);
      setMenu(true);
    },
    convertTargets,
    share,
    sharing: preparing,
    /** The menu and the Cancel and Restore boxes: render once on the screen. */
    sheets,
  };
}
