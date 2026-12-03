import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DOCUMENT_EDIT_TEXT, MENU_REASON, PAYMENT_TYPE } from 'floman-shared/constants';
import { DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { GRN_STATUS, PAYABLE_GRN_STATUSES } from 'floman-shared/statuses';
import { useState } from 'react';
import { Alert, Linking, Pressable } from 'react-native';
import { Text } from '@/components/AppText';
import { ActionSheet, type SheetAction } from '@/components/ActionSheet';
import { BusyModal } from '@/components/BusyModal';
import { ReasonSheet } from '@/components/ReasonSheet';
import { mediaSource } from '@/api/client';
import { useSession } from '@/features/auth/session';
import { getDocumentLock } from '@/features/company/api';
import { notify } from '@/lib/notify';
import { sharePdf } from '@/lib/sharePdf';
import { useColors } from '@/theme';
import { cancelGrn, grnEditCheck, restoreGrn, type Grn } from './api';
import { billFiles, pdfName } from './text';
import { cancelEntry, convertEntry, duplicateEntry, editEntry, menuItem, notSentEntries, openReview, restoreEntry, reviewEntry } from '@/lib/documentMenu';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * What a GRN can do, as the web's ⋯ menu: Review, Edit, Duplicate, Convert, Record Payment, View Scanned Bill, Share PDF, View history, Restore, Cancel.
 * An item that doesn't apply now is greyed with the reason (src/lib/documentMenu.ts). `open(doc)` shows the menu; render `sheets` once on the screen.
 * `onHistory`: where View history goes when the screen can show it itself (the detail's History tab).
 */
export function useGrnActions(options: { onHistory?: (grn: Grn) => void } = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const colors = useColors();
  const { can } = useSession();
  const [target, setTarget] = useState<Grn | null>(null);
  const [menu, setMenu] = useState(false);
  const [cancelFor, setCancelFor] = useState<Grn | null>(null);
  const [restoreFor, setRestoreFor] = useState<Grn | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The company's "Lock Approved & Cancelled Docs": Edit (approved) and Restore wait while it is on.
  const lock = useQuery({ queryKey: ['document-lock'], queryFn: getDocumentLock, retry: false });
  const locked = lock.data === true;

  const canCreate = can(PERMISSIONS.GRNS.CREATE);
  const canUpdate = can(PERMISSIONS.GRNS.UPDATE);
  const canApprove = can(PERMISSIONS.GRNS.APPROVE);

  const changed = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ['grns'] });
    void queryClient.invalidateQueries({ queryKey: ['grn', id] });
    void queryClient.invalidateQueries({ queryKey: ['purchase-order'] });
  };

  const edit = (grn: Grn) => router.push({ pathname: '/purchase/grns/edit', params: { id: grn.id } });

  // Share PDF: the server makes it (the default print template), then the phone's share sheet opens (WhatsApp, email, save).
  const [preparing, setPreparing] = useState(false);
  const share = async (grn: Grn) => {
    setPreparing(true);
    try {
      await sharePdf(`/grns/${grn.id}/pdf`, pdfName(grn), `GRN ${grn.grnNumber}`);
    } catch (e) {
      Alert.alert('Could not share the PDF', message(e));
    } finally {
      setPreparing(false);
    }
  };

  // An approved GRN: asked first what stops it (the lock, or a live Debit Note); a block is told with its words.
  const editApproved = async (grn: Grn) => {
    try {
      const block = await grnEditCheck(grn.id);
      if (block) Alert.alert(DOCUMENT_EDIT_TEXT.blockedTitle('GRN'), block.message, [{ text: DOCUMENT_EDIT_TEXT.OK }]);
      else edit(grn);
    } catch (e) {
      Alert.alert(DOCUMENT_EDIT_TEXT.CHECK_FAILED('GRN'), message(e));
    }
  };

  const cancel = useMutation({
    mutationFn: ({ grn, reason }: { grn: Grn; reason: string }) => cancelGrn(grn.id, reason),
    onSuccess: (_, { grn }) => {
      changed(grn.id);
      notify(`GRN "${grn.grnNumber}" cancelled and stock reverted.`);
      setCancelFor(null);
    },
    onError: (e) => setError(message(e)),
  });

  const restore = useMutation({
    mutationFn: ({ grn, reason }: { grn: Grn; reason: string }) => restoreGrn(grn.id, reason),
    onSuccess: ({ message: said }, { grn }) => {
      changed(grn.id);
      notify(said);
      setRestoreFor(null);
      // Back as a Draft: its form opens straight away.
      edit(grn);
    },
    onError: (e) => setError(message(e)),
  });

  const actionsFor = (grn: Grn): SheetAction[] => {
    const cancelled = grn.status === GRN_STATUS.CANCELLED;
    const approved = PAYABLE_GRN_STATUSES.includes(grn.status);
    const firstBill = billFiles(grn)[0]?.url;
    const approveFirst = !approved && MENU_REASON.approveFirst('GRN');
    return [
      ...reviewEntry(canApprove, () => openReview(DOCUMENT_TYPE.GRN, { id: grn.id, number: grn.grnNumber, party: grn.vendor?.name, date: grn.createdAt }), grn.status !== GRN_STATUS.PENDING_APPROVAL && grn.status !== GRN_STATUS.RETURNED && MENU_REASON.REVIEW_ONLY_WAITING),
      ...editEntry({
        canUpdate,
        cancelled: cancelled && 'GRN',
        direct: ([GRN_STATUS.DRAFT, GRN_STATUS.PENDING_APPROVAL, GRN_STATUS.RETURNED] as string[]).includes(grn.status),
        onEdit: () => edit(grn),
        approved,
        locked,
        docs: 'GRNs',
        onEditApproved: () => void editApproved(grn),
      }),
      ...duplicateEntry(canCreate, () => router.push({ pathname: '/purchase/grns/edit', params: { duplicateFrom: grn.id } })),
      ...convertEntry(DOCUMENT_TYPE.GRN, { DEBIT_NOTE: { onPress: () => router.push({ pathname: '/purchase/debit-notes/edit', params: { sourceId: grn.id } }), why: !approved && MENU_REASON.convertWhen('GRN', 'approved') } }, can),
      ...(can(PERMISSIONS.PAYMENTS.CREATE)
        ? [menuItem({ label: 'Record Payment', onPress: () => router.push({ pathname: '/ledger/payments/new', params: { type: PAYMENT_TYPE.PAYMENT, vendorId: grn.vendorId ?? '', documentId: grn.id } }) }, approveFirst || (!(Number(grn.balanceAmount) > 0) && MENU_REASON.FULLY_PAID))]
        : []),
      menuItem({ label: 'View Scanned Bill', onPress: () => firstBill && void Linking.openURL(mediaSource(firstBill)?.uri ?? firstBill) }, !firstBill && MENU_REASON.NO_BILL),
      { label: 'Share PDF', onPress: () => void share(grn) },
      ...notSentEntries(),
      {
        label: 'View history',
        onPress: () => (options.onHistory ? options.onHistory(grn) : router.push({ pathname: '/purchase/grns/[id]', params: { id: grn.id, tab: 'history' } })),
      },
      ...restoreEntry(canUpdate, cancelled, 'GRN', locked, () => { setError(null); setRestoreFor(grn); }),
      ...cancelEntry(canApprove, cancelled, () => { setError(null); setCancelFor(grn); }),
    ];
  };

  // "Need to correct it? Edit keeps the same number." — in the Cancel box of an approved GRN.
  const editInstead =
    cancelFor && canUpdate && !locked && PAYABLE_GRN_STATUSES.includes(cancelFor.status) ? (
      <Pressable
        onPress={() => {
          const grn = cancelFor;
          setCancelFor(null);
          void editApproved(grn);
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
      <ActionSheet visible={menu} title={target?.grnNumber} actions={target ? actionsFor(target) : []} onClose={() => setMenu(false)} />
      <ReasonSheet
        visible={cancelFor !== null}
        title={cancelFor ? `Cancel GRN ${cancelFor.grnNumber}` : 'Cancel GRN'}
        description={cancelFor ? `Are you sure you want to cancel GRN ${cancelFor.grnNumber}? Its received quantities are taken back out of stock.` : ''}
        extra={editInstead}
        label="Cancellation Reason"
        placeholder="State the reason for cancelling this bill (reverts inventory)..."
        confirmText="Confirm Cancellation"
        cancelText="Keep Active"
        tone="danger"
        required
        busy={cancel.isPending}
        error={error}
        onConfirm={(reason) => cancelFor && cancel.mutate({ grn: cancelFor, reason })}
        onClose={() => setCancelFor(null)}
      />
      <ReasonSheet
        visible={restoreFor !== null}
        title={DOCUMENT_EDIT_TEXT.restoreTitle('GRN')}
        description={restoreFor ? `GRN ${restoreFor.grnNumber} ${DOCUMENT_EDIT_TEXT.RESTORE_BODY}` : ''}
        label={DOCUMENT_EDIT_TEXT.REASON_LABEL}
        placeholder={DOCUMENT_EDIT_TEXT.REASON_PLACEHOLDER}
        suggestions={DOCUMENT_EDIT_TEXT.REASON_SUGGESTIONS}
        confirmText={DOCUMENT_EDIT_TEXT.RESTORE_CONFIRM}
        cancelText={DOCUMENT_EDIT_TEXT.KEEP_CANCELLED}
        busy={restore.isPending}
        error={error}
        onConfirm={(reason) => restoreFor && restore.mutate({ grn: restoreFor, reason })}
        onClose={() => setRestoreFor(null)}
      />
    </>
  );

  return {
    open: (grn: Grn) => {
      setTarget(grn);
      setMenu(true);
    },
    /** Makes the PDF and opens the share sheet (the detail screen's Share PDF button). */
    share,
    sharing: preparing,
    /** The menu and the Cancel and Restore boxes: render once on the screen. */
    sheets,
  };
}
