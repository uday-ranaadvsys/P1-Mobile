import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DOCUMENT_EDIT_TEXT } from 'floman-shared/constants';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { DC_STATUS } from 'floman-shared/statuses';
import { useState } from 'react';
import { Alert } from 'react-native';
import { ActionSheet, type SheetAction } from '@/components/ActionSheet';
import { BusyModal } from '@/components/BusyModal';
import { ReasonSheet } from '@/components/ReasonSheet';
import { useSession } from '@/features/auth/session';
import { getDocumentLock } from '@/features/company/api';
import { notify } from '@/lib/notify';
import { sharePdf } from '@/lib/sharePdf';
import { cancelDeliveryChallan, dcEditCheck, restoreDeliveryChallan, type DeliveryChallan } from './api';
import { EDITABLE_AFTER_SENT, pdfName } from './text';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The name the screens use for this kind of document (shared/documentTypes.ts). */
const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.DELIVERY_CHALLAN];

/**
 * What an Outward DC can do, as the web's ⋯ menu: Edit (a draft; a sent one after the server's check, its edit waits
 * for approval), Duplicate, Share PDF, View history, Cancel (waits for the invoices that use it; a reason is
 * required) and Restore (a cancelled one). `open(dc)` shows the menu; render `sheets` once on the screen.
 * `onHistory`: where View history goes when the screen can show it itself (the detail's History tab).
 * `usedOn`: the live invoices using the DC (the detail does not know them: the list sends them per row).
 */
export function useDcActions(options: { onHistory?: (dc: DeliveryChallan) => void } = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const [target, setTarget] = useState<DeliveryChallan | null>(null);
  const [menu, setMenu] = useState(false);
  const [cancelFor, setCancelFor] = useState<DeliveryChallan | null>(null);
  const [restoreFor, setRestoreFor] = useState<DeliveryChallan | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The company's "Lock Approved & Cancelled Docs": Edit (sent) and Restore wait while it is on.
  const lock = useQuery({ queryKey: ['document-lock'], queryFn: getDocumentLock, retry: false });
  const locked = lock.data === true;

  const canCreate = can(PERMISSIONS.DELIVERY_CHALLANS.CREATE);
  const canUpdate = can(PERMISSIONS.DELIVERY_CHALLANS.UPDATE);
  // The server lets only someone who may approve cancel an Outward DC.
  const canCancel = can(PERMISSIONS.DELIVERY_CHALLANS.APPROVE);

  const changed = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ['delivery-challans'] });
    void queryClient.invalidateQueries({ queryKey: ['delivery-challan', id] });
    // What it dispatched on its Sales Order changes with it.
    void queryClient.invalidateQueries({ queryKey: ['sales-order'] });
  };

  const edit = (dc: DeliveryChallan) => router.push({ pathname: '/sales/delivery-challans/edit', params: { id: dc.id } });

  // Share PDF: the server makes it (the default print template), then the phone's share sheet opens (WhatsApp, email, save).
  const [preparing, setPreparing] = useState(false);
  const share = async (dc: DeliveryChallan) => {
    setPreparing(true);
    try {
      await sharePdf(`/delivery-challans/${dc.id}/pdf`, pdfName(dc), `${NAME} ${dc.dcNumber}`);
    } catch (e) {
      Alert.alert('Could not share the PDF', message(e));
    } finally {
      setPreparing(false);
    }
  };

  // A sent challan: asked first what stops it; a block is told with its words.
  const editSent = async (dc: DeliveryChallan) => {
    try {
      const block = await dcEditCheck(dc.id);
      if (block) Alert.alert(DOCUMENT_EDIT_TEXT.blockedTitle(NAME), block.message, [{ text: DOCUMENT_EDIT_TEXT.OK }]);
      else edit(dc);
    } catch (e) {
      Alert.alert(DOCUMENT_EDIT_TEXT.CHECK_FAILED(NAME), message(e));
    }
  };

  const cancel = useMutation({
    mutationFn: ({ dc, reason }: { dc: DeliveryChallan; reason: string }) => cancelDeliveryChallan(dc.id, reason),
    onSuccess: ({ message: said }, { dc }) => {
      changed(dc.id);
      notify(said ?? `${NAME} "${dc.dcNumber}" cancelled.`);
      setCancelFor(null);
    },
    onError: (e) => setError(message(e)),
  });

  const restore = useMutation({
    mutationFn: ({ dc, reason }: { dc: DeliveryChallan; reason: string }) => restoreDeliveryChallan(dc.id, reason),
    onSuccess: ({ message: said }, { dc }) => {
      changed(dc.id);
      notify(said);
      setRestoreFor(null);
      // Back as a Draft: its form opens straight away.
      edit(dc);
    },
    onError: (e) => setError(message(e)),
  });

  const actionsFor = (dc: DeliveryChallan): SheetAction[] => {
    const list: SheetAction[] = [];
    const sent = EDITABLE_AFTER_SENT.includes(dc.status);
    const usedOn = dc.usedOnInvoices ?? [];
    if (canUpdate && dc.status === DC_STATUS.DRAFT) list.push({ label: 'Edit', onPress: () => edit(dc) });
    if (canUpdate && sent) {
      list.push(
        locked
          ? { label: 'Edit', onPress: () => undefined, disabled: true, hint: DOCUMENT_EDIT_TEXT.lockedHint('Outward DCs') }
          : { label: 'Edit', onPress: () => void editSent(dc) },
      );
    }
    if (canCreate && dc.status !== DC_STATUS.CANCELLED) {
      list.push({ label: 'Duplicate', onPress: () => router.push({ pathname: '/sales/delivery-challans/edit', params: { duplicateFrom: dc.id } }) });
    }
    // Something left to bill: an invoice can be made from it.
    if (can(PERMISSIONS.INVOICES.CREATE) && dc.canInvoice) list.push({ label: 'Create Invoice', onPress: () => router.push({ pathname: '/sales/invoices/edit', params: { fromDc: dc.id } }) });
    list.push({ label: 'Share PDF', onPress: () => void share(dc) });
    list.push({
      label: 'View history',
      onPress: () => (options.onHistory ? options.onHistory(dc) : router.push({ pathname: '/sales/delivery-challans/[id]', params: { id: dc.id, tab: 'history' } })),
    });
    if (canCancel && dc.status !== DC_STATUS.CANCELLED) {
      list.push(
        usedOn.length
          ? { label: 'Cancel', onPress: () => undefined, destructive: true, disabled: true, hint: DOCUMENT_EDIT_TEXT.cancelFirst(usedOn) }
          : { label: 'Cancel', destructive: true, onPress: () => { setError(null); setCancelFor(dc); } },
      );
    }
    // Cancelled: back as a Draft with the same number, once the company's lock is off.
    if (canUpdate && dc.status === DC_STATUS.CANCELLED) {
      list.push(
        locked
          ? { label: DOCUMENT_EDIT_TEXT.RESTORE, onPress: () => undefined, disabled: true, hint: DOCUMENT_EDIT_TEXT.RESTORE_LOCKED_HINT }
          : { label: DOCUMENT_EDIT_TEXT.RESTORE, onPress: () => { setError(null); setRestoreFor(dc); } },
      );
    }
    return list;
  };

  const sheets = (
    <>
      <BusyModal visible={preparing} text="Preparing the PDF…" />
      <ActionSheet visible={menu} title={target?.dcNumber} actions={target ? actionsFor(target) : []} onClose={() => setMenu(false)} />
      <ReasonSheet
        visible={cancelFor !== null}
        title={`Cancel ${NAME} ${cancelFor?.dcNumber ?? ''}?`}
        description="Cancel this outward DC? It can be restored later as a Draft."
        label="Cancellation Reason (required)"
        placeholder="Enter reason for cancelling this Outward DC (mandatory)..."
        confirmText="Cancel Outward DC"
        cancelText="Keep Active"
        tone="danger"
        required
        busy={cancel.isPending}
        error={error}
        onConfirm={(reason) => cancelFor && cancel.mutate({ dc: cancelFor, reason })}
        onClose={() => setCancelFor(null)}
      />
      <ReasonSheet
        visible={restoreFor !== null}
        title={DOCUMENT_EDIT_TEXT.restoreTitle(NAME)}
        description={restoreFor ? `${NAME} ${restoreFor.dcNumber} ${DOCUMENT_EDIT_TEXT.RESTORE_BODY}` : ''}
        label={DOCUMENT_EDIT_TEXT.REASON_LABEL}
        placeholder={DOCUMENT_EDIT_TEXT.REASON_PLACEHOLDER}
        suggestions={DOCUMENT_EDIT_TEXT.REASON_SUGGESTIONS}
        confirmText={DOCUMENT_EDIT_TEXT.RESTORE_CONFIRM}
        cancelText={DOCUMENT_EDIT_TEXT.KEEP_CANCELLED}
        busy={restore.isPending}
        error={error}
        onConfirm={(reason) => restoreFor && restore.mutate({ dc: restoreFor, reason })}
        onClose={() => setRestoreFor(null)}
      />
    </>
  );

  return {
    open: (dc: DeliveryChallan) => {
      setTarget(dc);
      setMenu(true);
    },
    /** Makes the PDF and opens the share sheet (the detail screen's Share PDF button). */
    share,
    sharing: preparing,
    /** The menu and the Cancel and Restore boxes: render once on the screen. */
    sheets,
  };
}
