import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DOCUMENT_EDIT_TEXT, PAYMENT_TYPE } from 'floman-shared/constants';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { INVOICE_STATUS } from 'floman-shared/statuses';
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
import { cancelInvoice, invoiceEditCheck, restoreInvoice, type Invoice } from './api';
import { pdfName, takesPayment } from './text';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The name the screens use for this kind of document (shared/documentTypes.ts). */
const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.INVOICE];

/** Credit Notes on it that are not cancelled: its Cancel waits for them (cancel from the end of the chain). */
export const liveNotes = (inv: Pick<Invoice, 'creditNotes'>): string[] =>
  (inv.creditNotes ?? []).filter((n) => n.status !== INVOICE_STATUS.CANCELLED).map((n) => n.noteNumber);

/**
 * What an Invoice can do, as the web's ⋯ menu: Edit (a draft or returned one; an approved one after the server's
 * check), Duplicate, Share PDF, Receive (approved and not fully received), View history, Cancel (waits for its Credit
 * Notes; a reason is required) and Restore (a cancelled one). `open(invoice)` shows the menu; render `sheets` once.
 * `onHistory`: where View history goes when the screen can show it itself (the detail's History tab).
 */
export function useInvoiceActions(options: { onHistory?: (inv: Invoice) => void } = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const colors = useColors();
  const { can } = useSession();
  const [target, setTarget] = useState<Invoice | null>(null);
  const [menu, setMenu] = useState(false);
  const [cancelFor, setCancelFor] = useState<Invoice | null>(null);
  const [restoreFor, setRestoreFor] = useState<Invoice | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The company's "Lock Approved & Cancelled Docs": Edit (approved) and Restore wait while it is on.
  const lock = useQuery({ queryKey: ['document-lock'], queryFn: getDocumentLock, retry: false });
  const locked = lock.data === true;

  const canCreate = can(PERMISSIONS.INVOICES.CREATE);
  const canUpdate = can(PERMISSIONS.INVOICES.UPDATE);
  // The server lets only someone who may approve cancel an Invoice.
  const canCancel = can(PERMISSIONS.INVOICES.APPROVE);
  const canReceive = can(PERMISSIONS.PAYMENTS.CREATE);

  const changed = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ['invoices'] });
    void queryClient.invalidateQueries({ queryKey: ['invoice', id] });
    // A cancelled invoice gives its quantities back to its Sales Order, and its money leaves the ledger.
    void queryClient.invalidateQueries({ queryKey: ['sales-orders'] });
    void queryClient.invalidateQueries({ queryKey: ['sales-order'] });
    void queryClient.invalidateQueries({ queryKey: ['ledger'] });
  };

  const edit = (inv: Invoice) => router.push({ pathname: '/sales/invoices/edit', params: { id: inv.id } });

  /** Money in against it: the Receive form, opened on this invoice. */
  const receive = (inv: Invoice) =>
    router.push({ pathname: '/ledger/payments/new', params: { type: PAYMENT_TYPE.RECEIPT, vendorId: inv.vendor?.id ?? inv.vendorId ?? '', documentId: inv.id } });

  // Share PDF: the server makes it (the default print template), then the phone's share sheet opens (WhatsApp, email, save).
  const [preparing, setPreparing] = useState(false);
  const share = async (inv: Invoice) => {
    setPreparing(true);
    try {
      await sharePdf(`/invoices/${inv.id}/pdf`, pdfName(inv), `${NAME} ${inv.invoiceNumber}`);
    } catch (e) {
      Alert.alert('Could not share the PDF', message(e));
    } finally {
      setPreparing(false);
    }
  };

  // An approved invoice: asked first what stops it (the lock, its own Credit Notes, an e-way bill); a block is told with its words.
  const editApproved = async (inv: Invoice) => {
    try {
      const block = await invoiceEditCheck(inv.id);
      if (block) Alert.alert(DOCUMENT_EDIT_TEXT.blockedTitle('invoice'), block.message, [{ text: DOCUMENT_EDIT_TEXT.OK }]);
      else edit(inv);
    } catch (e) {
      Alert.alert(DOCUMENT_EDIT_TEXT.CHECK_FAILED('invoice'), message(e));
    }
  };

  const cancel = useMutation({
    mutationFn: ({ inv, reason }: { inv: Invoice; reason: string }) => cancelInvoice(inv.id, reason),
    onSuccess: ({ message: said }, { inv }) => {
      changed(inv.id);
      notify(said ?? `Invoice "${inv.invoiceNumber}" cancelled.`);
      setCancelFor(null);
    },
    onError: (e) => setError(message(e)),
  });

  const restore = useMutation({
    mutationFn: ({ inv, reason }: { inv: Invoice; reason: string }) => restoreInvoice(inv.id, reason),
    onSuccess: ({ message: said }, { inv }) => {
      changed(inv.id);
      notify(said);
      setRestoreFor(null);
      // Back as a Draft: its form opens straight away.
      edit(inv);
    },
    onError: (e) => setError(message(e)),
  });

  const actionsFor = (inv: Invoice): SheetAction[] => {
    const list: SheetAction[] = [];
    const draftOrReturned = inv.status === INVOICE_STATUS.DRAFT || inv.status === INVOICE_STATUS.RETURNED;
    const approved = inv.status === INVOICE_STATUS.APPROVED;
    const live = liveNotes(inv);
    if (canUpdate && draftOrReturned) list.push({ label: 'Edit', onPress: () => edit(inv) });
    if (canUpdate && approved) {
      list.push(
        locked
          ? { label: 'Edit', onPress: () => undefined, disabled: true, hint: DOCUMENT_EDIT_TEXT.lockedHint('invoices') }
          : { label: 'Edit', onPress: () => void editApproved(inv) },
      );
    }
    if (canCreate && inv.status !== INVOICE_STATUS.DRAFT && inv.status !== INVOICE_STATUS.CANCELLED) {
      list.push({ label: 'Duplicate', onPress: () => router.push({ pathname: '/sales/invoices/edit', params: { duplicateFrom: inv.id } }) });
    }
    list.push({ label: 'Share PDF', onPress: () => void share(inv) });
    if (canReceive && takesPayment(inv)) list.push({ label: 'Receive', onPress: () => receive(inv) });
    // Approved: a Credit Note can be raised against it (the web's takesCreditNote).
    if (can(PERMISSIONS.CREDIT_NOTES.CREATE) && inv.status === INVOICE_STATUS.APPROVED) {
      list.push({ label: 'Create Credit Note', onPress: () => router.push({ pathname: '/sales/credit-notes/edit', params: { sourceId: inv.id } }) });
    }
    list.push({
      label: 'View history',
      onPress: () => (options.onHistory ? options.onHistory(inv) : router.push({ pathname: '/sales/invoices/[id]', params: { id: inv.id, tab: 'history' } })),
    });
    if (canCancel && inv.status !== INVOICE_STATUS.CANCELLED) {
      list.push(
        live.length
          ? { label: 'Cancel', onPress: () => undefined, destructive: true, disabled: true, hint: DOCUMENT_EDIT_TEXT.cancelFirst(live) }
          : { label: 'Cancel', destructive: true, onPress: () => { setError(null); setCancelFor(inv); } },
      );
    }
    // Cancelled: back as a Draft with the same number, once the company's lock is off.
    if (canUpdate && inv.status === INVOICE_STATUS.CANCELLED) {
      list.push(
        locked
          ? { label: DOCUMENT_EDIT_TEXT.RESTORE, onPress: () => undefined, disabled: true, hint: DOCUMENT_EDIT_TEXT.RESTORE_LOCKED_HINT }
          : { label: DOCUMENT_EDIT_TEXT.RESTORE, onPress: () => { setError(null); setRestoreFor(inv); } },
      );
    }
    return list;
  };

  // "Need to correct it? Edit keeps the same number." — in the Cancel box of an approved invoice.
  const editInstead =
    cancelFor && canUpdate && !locked && cancelFor.status === INVOICE_STATUS.APPROVED ? (
      <Pressable
        onPress={() => {
          const inv = cancelFor;
          setCancelFor(null);
          void editApproved(inv);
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
      <ActionSheet visible={menu} title={target?.invoiceNumber} actions={target ? actionsFor(target) : []} onClose={() => setMenu(false)} />
      <ReasonSheet
        visible={cancelFor !== null}
        title="Cancel Invoice"
        description={cancelFor ? `Are you sure you want to cancel Invoice ${cancelFor.invoiceNumber}? This will revert the invoiced quantities back to the originating Sales Order.` : ''}
        extra={editInstead}
        label="Cancellation Reason (required)"
        placeholder="e.g. Rate revision, incorrect quantities billed, duplicate invoice..."
        confirmText="Yes, Cancel Invoice"
        cancelText="Keep Active"
        tone="danger"
        required
        busy={cancel.isPending}
        error={error}
        onConfirm={(reason) => cancelFor && cancel.mutate({ inv: cancelFor, reason })}
        onClose={() => setCancelFor(null)}
      />
      <ReasonSheet
        visible={restoreFor !== null}
        title={DOCUMENT_EDIT_TEXT.restoreTitle(NAME)}
        description={restoreFor ? `${NAME} ${restoreFor.invoiceNumber} ${DOCUMENT_EDIT_TEXT.RESTORE_BODY}` : ''}
        label={DOCUMENT_EDIT_TEXT.REASON_LABEL}
        placeholder={DOCUMENT_EDIT_TEXT.REASON_PLACEHOLDER}
        suggestions={DOCUMENT_EDIT_TEXT.REASON_SUGGESTIONS}
        confirmText={DOCUMENT_EDIT_TEXT.RESTORE_CONFIRM}
        cancelText={DOCUMENT_EDIT_TEXT.KEEP_CANCELLED}
        busy={restore.isPending}
        error={error}
        onConfirm={(reason) => restoreFor && restore.mutate({ inv: restoreFor, reason })}
        onClose={() => setRestoreFor(null)}
      />
    </>
  );

  return {
    open: (inv: Invoice) => {
      setTarget(inv);
      setMenu(true);
    },
    /** Opens Receive on this invoice (the detail screen's Receive button). */
    receive,
    canReceive,
    /** Makes the PDF and opens the share sheet (the detail screen's Share PDF button). */
    share,
    sharing: preparing,
    /** The menu and the Cancel and Restore boxes: render once on the screen. */
    sheets,
  };
}
