import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DC_TYPE, DOCUMENT_EDIT_TEXT, MENU_REASON } from 'floman-shared/constants';
import { SHARE_DOCUMENT, SHARE_TEXT, canShareStatus } from 'floman-shared/share';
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
import { cancelDeliveryChallan, dcEditCheck, getDeliveryChallan, restoreDeliveryChallan, type DeliveryChallan } from './api';
import { MarkReturnedSheet } from './components/ReturnSheets';
import { hasPendingReturn, returnsOpen } from './returns';
import { pdfName } from './text';
import { cancelEntry, convertEntry, duplicateEntry, editEntry, menuItem, openReview, restoreEntry, reviewEntry, sendEntries } from '@/lib/documentMenu';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The name the screens use for this kind of document (shared/documentTypes.ts). */
const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.DELIVERY_CHALLAN];

/**
 * What an Outward DC can do, as the web's ⋯ menu: Review, Edit, Duplicate, Convert, Share PDF, Send Email, Send WhatsApp, Record Inward Return, Mark Fully Returned, View history, Restore, Cancel.
 * `usedOn`: the live invoices using the DC (the detail does not know them: the list sends them per row).
 * An item that doesn't apply now is greyed with the reason (src/lib/documentMenu.ts). `open(doc)` shows the menu; render `sheets` once on the screen.
 * `onHistory`: where View history goes when the screen can show it itself (the detail's History tab).
 */
export function useDcActions(options: { onHistory?: (dc: DeliveryChallan) => void } = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const [target, setTarget] = useState<DeliveryChallan | null>(null);
  const [menu, setMenu] = useState(false);
  const [cancelFor, setCancelFor] = useState<DeliveryChallan | null>(null);
  const [restoreFor, setRestoreFor] = useState<DeliveryChallan | null>(null);
  const [markFor, setMarkFor] = useState<DeliveryChallan | null>(null);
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

  // The whole DC first: a list row doesn't carry the customer material still out.
  const markReturned = async (dc: DeliveryChallan) => setMarkFor(await getDeliveryChallan(dc.id).catch(() => dc));

  const actionsFor = (dc: DeliveryChallan): SheetAction[] => {
    const cancelled = dc.status === DC_STATUS.CANCELLED;
    const usedOn = dc.usedOnInvoices ?? [];
    const shareWhy = !canShareStatus(SHARE_DOCUMENT.DELIVERY_CHALLAN, dc.status) && SHARE_TEXT.APPROVE_FIRST;
    // Only a sent Returnable DC with something still out takes a return.
    const noReturns = dc.type !== DC_TYPE.RETURNABLE ? MENU_REASON.ONLY_RETURNABLE : !returnsOpen(dc) && MENU_REASON.RETURNS_CLOSED;
    // Can it be invoiced at all now (status), and is anything left (the server's canInvoice)?
    const invoiceable = dc.type === DC_TYPE.RETURNABLE
      ? ([DC_STATUS.PENDING_RETURN, DC_STATUS.PARTIALLY_RETURNED, DC_STATUS.FULLY_RETURNED] as string[]).includes(dc.status)
      : dc.status === DC_STATUS.CREATED;
    return [
      ...reviewEntry(canCancel, () => openReview(DOCUMENT_TYPE.DELIVERY_CHALLAN, { id: dc.id, number: dc.dcNumber, party: dc.vendor?.name, date: dc.createdAt }), dc.status !== DC_STATUS.PENDING_APPROVAL && dc.status !== DC_STATUS.RETURNED && MENU_REASON.REVIEW_ONLY_WAITING),
      ...editEntry({
        canUpdate,
        cancelled: cancelled && NAME,
        direct: dc.status === DC_STATUS.DRAFT,
        onEdit: () => edit(dc),
        approved: true,
        locked,
        docs: 'Outward DCs',
        onEditApproved: () => void editSent(dc),
      }),
      ...duplicateEntry(canCreate, () => router.push({ pathname: '/sales/delivery-challans/edit', params: { duplicateFrom: dc.id } })),
      ...convertEntry(DOCUMENT_TYPE.DELIVERY_CHALLAN, {
        INVOICE: { onPress: () => router.push({ pathname: '/sales/invoices/edit', params: { fromDc: dc.id } }), why: !invoiceable ? MENU_REASON.invoiceNotNow(NAME) : !dc.canInvoice && MENU_REASON.NOTHING_TO_INVOICE },
      }, can),
      { label: 'Share PDF', onPress: () => void share(dc) },
      ...sendEntries(DOCUMENT_TYPE.DELIVERY_CHALLAN, dc.id, shareWhy),
      ...(canUpdate ? [menuItem({ label: 'Record Inward Return', onPress: () => router.push({ pathname: '/sales/delivery-challans/return', params: { id: dc.id } }) }, noReturns || (!hasPendingReturn(dc) && MENU_REASON.ALL_BACK))] : []),
      ...(canCancel ? [menuItem({ label: 'Mark Fully Returned', onPress: () => void markReturned(dc) }, noReturns)] : []),
      {
        label: 'View history',
        onPress: () => (options.onHistory ? options.onHistory(dc) : router.push({ pathname: '/sales/delivery-challans/[id]', params: { id: dc.id, tab: 'history' } })),
      },
      ...restoreEntry(canUpdate, cancelled, NAME, locked, () => { setError(null); setRestoreFor(dc); }),
      ...cancelEntry(canCancel, cancelled, () => { setError(null); setCancelFor(dc); }, usedOn.length > 0 && DOCUMENT_EDIT_TEXT.cancelFirst(usedOn)),
    ];
  };

  const sheets = (
    <>
      <MarkReturnedSheet dc={markFor} onClose={() => setMarkFor(null)} />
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
