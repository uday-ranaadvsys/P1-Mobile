import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DOCUMENT_EDIT_TEXT } from 'floman-shared/constants';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { DC_STATUS, INVOICE_STATUS, INWARD_DC_STATUS, ORDERED_SO_STATUSES, PROFORMA_STATUS, SO_STATUS } from 'floman-shared/statuses';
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
import { cancelSalesOrder, restoreSalesOrder, salesOrderEditCheck, type SalesOrder } from './api';
import { pdfName } from './text';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The name the screens use for this kind of document (shared/documentTypes.ts). */
const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.SALES_ORDER];

/** Invoices, Outward DCs, Proformas and Inward DCs made from it that are not cancelled: its Cancel waits for them. */
export const liveMadeFrom = (so: Pick<SalesOrder, 'invoices' | 'deliveryChallans' | 'proformaInvoices' | 'inwardDcs'>): string[] => [
  ...(so.invoices ?? []).filter((d) => d.status !== INVOICE_STATUS.CANCELLED).map((d) => d.invoiceNumber),
  ...(so.deliveryChallans ?? []).filter((d) => d.status !== DC_STATUS.CANCELLED).map((d) => d.dcNumber),
  ...(so.proformaInvoices ?? []).filter((d) => d.status !== PROFORMA_STATUS.CANCELLED).map((d) => d.proformaNumber),
  ...(so.inwardDcs ?? []).filter((d) => d.status !== INWARD_DC_STATUS.CANCELLED).map((d) => d.idcNumber),
];

/**
 * What a Sales Order can do, as the web's ⋯ menu: Edit (a draft or returned one; an approved one after the server's
 * check), Duplicate, Share PDF, View history, Cancel (waits for the documents made from it) and Restore (a cancelled
 * one). `open(order)` shows the menu; render `sheets` once on the screen. Cancel (a reason is required) and Restore ask.
 * `onHistory`: where View history goes when the screen can show it itself (the detail's History tab).
 */
export function useSalesOrderActions(options: { onHistory?: (so: SalesOrder) => void } = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const colors = useColors();
  const { can } = useSession();
  const [target, setTarget] = useState<SalesOrder | null>(null);
  const [menu, setMenu] = useState(false);
  const [cancelFor, setCancelFor] = useState<SalesOrder | null>(null);
  const [restoreFor, setRestoreFor] = useState<SalesOrder | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The company's "Lock Approved & Cancelled Docs": Edit (approved) and Restore wait while it is on.
  const lock = useQuery({ queryKey: ['document-lock'], queryFn: getDocumentLock, retry: false });
  const locked = lock.data === true;

  const canCreate = can(PERMISSIONS.SALES_ORDERS.CREATE);
  const canUpdate = can(PERMISSIONS.SALES_ORDERS.UPDATE);
  // The server lets only someone who may approve cancel a Sales Order.
  const canCancel = can(PERMISSIONS.SALES_ORDERS.APPROVE);

  const changed = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ['sales-orders'] });
    void queryClient.invalidateQueries({ queryKey: ['sales-order', id] });
    // A cancelled order gives its quantities back to the Quotation it was made from.
    void queryClient.invalidateQueries({ queryKey: ['quotations'] });
    void queryClient.invalidateQueries({ queryKey: ['quotation'] });
  };

  const edit = (so: SalesOrder) => router.push({ pathname: '/sales/sales-orders/edit', params: { id: so.id } });

  // Share PDF: the server makes it (the default print template), then the phone's share sheet opens (WhatsApp, email, save).
  const [preparing, setPreparing] = useState(false);
  const share = async (so: SalesOrder) => {
    setPreparing(true);
    try {
      await sharePdf(`/sales-orders/${so.id}/pdf`, pdfName(so), `${NAME} ${so.soNumber}`);
    } catch (e) {
      Alert.alert('Could not share the PDF', message(e));
    } finally {
      setPreparing(false);
    }
  };

  // An approved order: asked first what stops it; a block is told with its words.
  const editApproved = async (so: SalesOrder) => {
    try {
      const block = await salesOrderEditCheck(so.id);
      if (block) Alert.alert(DOCUMENT_EDIT_TEXT.blockedTitle(NAME), block.message, [{ text: DOCUMENT_EDIT_TEXT.OK }]);
      else edit(so);
    } catch (e) {
      Alert.alert(DOCUMENT_EDIT_TEXT.CHECK_FAILED(NAME), message(e));
    }
  };

  const cancel = useMutation({
    mutationFn: ({ so, reason }: { so: SalesOrder; reason: string }) => cancelSalesOrder(so.id, reason),
    onSuccess: (_, { so }) => {
      changed(so.id);
      notify(`Sales Order "${so.soNumber}" marked as CANCELLED.`);
      setCancelFor(null);
    },
    onError: (e) => setError(message(e)),
  });

  const restore = useMutation({
    mutationFn: ({ so, reason }: { so: SalesOrder; reason: string }) => restoreSalesOrder(so.id, reason),
    onSuccess: ({ message: said }, { so }) => {
      changed(so.id);
      notify(said);
      setRestoreFor(null);
      // Back as a Draft: its form opens straight away.
      edit(so);
    },
    onError: (e) => setError(message(e)),
  });

  const actionsFor = (so: SalesOrder): SheetAction[] => {
    const list: SheetAction[] = [];
    const draftOrReturned = so.status === SO_STATUS.DRAFT || so.status === SO_STATUS.RETURNED;
    const approved = ORDERED_SO_STATUSES.includes(so.status);
    const live = liveMadeFrom(so);
    if (canUpdate && draftOrReturned) list.push({ label: 'Edit', onPress: () => edit(so) });
    if (canUpdate && approved) {
      list.push(
        locked
          ? { label: 'Edit', onPress: () => undefined, disabled: true, hint: DOCUMENT_EDIT_TEXT.lockedHint('sales orders') }
          : { label: 'Edit', onPress: () => void editApproved(so) },
      );
    }
    if (canCreate && so.status !== SO_STATUS.DRAFT && so.status !== SO_STATUS.CANCELLED) {
      list.push({ label: 'Duplicate', onPress: () => router.push({ pathname: '/sales/sales-orders/edit', params: { duplicateFrom: so.id } }) });
    }
    list.push({ label: 'Share PDF', onPress: () => void share(so) });
    list.push({
      label: 'View history',
      onPress: () => (options.onHistory ? options.onHistory(so) : router.push({ pathname: '/sales/sales-orders/[id]', params: { id: so.id, tab: 'history' } })),
    });
    if (canCancel && so.status !== SO_STATUS.CANCELLED) {
      list.push(
        live.length
          ? { label: 'Cancel Sales Order', onPress: () => undefined, destructive: true, disabled: true, hint: DOCUMENT_EDIT_TEXT.cancelFirst(live) }
          : { label: 'Cancel Sales Order', destructive: true, onPress: () => { setError(null); setCancelFor(so); } },
      );
    }
    // Cancelled: back as a Draft with the same number, once the company's lock is off.
    if (canUpdate && so.status === SO_STATUS.CANCELLED) {
      list.push(
        locked
          ? { label: DOCUMENT_EDIT_TEXT.RESTORE, onPress: () => undefined, disabled: true, hint: DOCUMENT_EDIT_TEXT.RESTORE_LOCKED_HINT }
          : { label: DOCUMENT_EDIT_TEXT.RESTORE, onPress: () => { setError(null); setRestoreFor(so); } },
      );
    }
    return list;
  };

  // "Need to correct it? Edit keeps the same number." — in the Cancel box of an approved order.
  const editInstead =
    cancelFor && canUpdate && !locked && ORDERED_SO_STATUSES.includes(cancelFor.status) ? (
      <Pressable
        onPress={() => {
          const so = cancelFor;
          setCancelFor(null);
          void editApproved(so);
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
      <ActionSheet visible={menu} title={target?.soNumber} actions={target ? actionsFor(target) : []} onClose={() => setMenu(false)} />
      <ReasonSheet
        visible={cancelFor !== null}
        title="Cancel Sales Order"
        description={cancelFor ? `Are you sure you want to mark Sales Order ${cancelFor.soNumber} as CANCELLED? This will void this order and prevent further operations.` : ''}
        extra={editInstead}
        label="Cancellation Reason (required)"
        placeholder="e.g. Customer cancelled purchase order, duplicate entry, project postponed..."
        confirmText="Yes, Cancel Order"
        cancelText="Keep Active"
        tone="danger"
        required
        busy={cancel.isPending}
        error={error}
        onConfirm={(reason) => cancelFor && cancel.mutate({ so: cancelFor, reason })}
        onClose={() => setCancelFor(null)}
      />
      <ReasonSheet
        visible={restoreFor !== null}
        title={DOCUMENT_EDIT_TEXT.restoreTitle(NAME)}
        description={restoreFor ? `${NAME} ${restoreFor.soNumber} ${DOCUMENT_EDIT_TEXT.RESTORE_BODY}` : ''}
        label={DOCUMENT_EDIT_TEXT.REASON_LABEL}
        placeholder={DOCUMENT_EDIT_TEXT.REASON_PLACEHOLDER}
        suggestions={DOCUMENT_EDIT_TEXT.REASON_SUGGESTIONS}
        confirmText={DOCUMENT_EDIT_TEXT.RESTORE_CONFIRM}
        cancelText={DOCUMENT_EDIT_TEXT.KEEP_CANCELLED}
        busy={restore.isPending}
        error={error}
        onConfirm={(reason) => restoreFor && restore.mutate({ so: restoreFor, reason })}
        onClose={() => setRestoreFor(null)}
      />
    </>
  );

  return {
    open: (so: SalesOrder) => {
      setTarget(so);
      setMenu(true);
    },
    /** Makes the PDF and opens the share sheet (the detail screen's Share PDF button). */
    share,
    sharing: preparing,
    /** The menu and the Cancel and Restore boxes: render once on the screen. */
    sheets,
  };
}
