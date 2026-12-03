import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DOCUMENT_EDIT_TEXT, MENU_REASON, NOTE_TYPE, PAYMENT_TYPE, TODAY_GROUP } from 'floman-shared/constants';
import { NOTE_REFUND_TEXT } from 'floman-shared/notes';
import { SHARE_TEXT } from 'floman-shared/share';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { NOTE_STATUS } from 'floman-shared/statuses';
import { useState } from 'react';
import { Alert } from 'react-native';
import { ActionSheet, type SheetAction } from '@/components/ActionSheet';
import { BusyModal } from '@/components/BusyModal';
import { ReasonSheet } from '@/components/ReasonSheet';
import { useSession } from '@/features/auth/session';
import { getDocumentLock } from '@/features/company/api';
import { notify } from '@/lib/notify';
import { sharePdf } from '@/lib/sharePdf';
import { cancelCreditNote, creditNoteEditCheck, restoreCreditNote, type CreditNote } from './api';
import { EDITABLE, pdfName } from './text';
import { cancelEntry, convertEntry, editEntry, menuItem, restoreEntry, reviewEntry, sendEntries } from '@/lib/documentMenu';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * What a Credit Note can do, as the web's ⋯ menu: Review, Edit, Convert, Refund to Customer, Share PDF, Send Email, Send WhatsApp, View history, Restore, Cancel.
 * An item that doesn't apply now is greyed with the reason (src/lib/documentMenu.ts). `open(doc)` shows the menu; render `sheets` once on the screen.
 * `onHistory`: where View history goes when the screen can show it itself (the detail's History tab).
 */
export function useCreditNoteActions(options: { onHistory?: (note: CreditNote) => void } = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const [target, setTarget] = useState<CreditNote | null>(null);
  const [menu, setMenu] = useState(false);
  const [cancelFor, setCancelFor] = useState<CreditNote | null>(null);
  const [restoreFor, setRestoreFor] = useState<CreditNote | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The company's "Lock Approved & Cancelled Docs": Edit (approved) and Restore wait while it is on.
  const lock = useQuery({ queryKey: ['document-lock'], queryFn: getDocumentLock, retry: false });
  const locked = lock.data === true;

  const canUpdate = can(PERMISSIONS.CREDIT_NOTES.UPDATE);
  const canApprove = can(PERMISSIONS.CREDIT_NOTES.APPROVE);

  const changed = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ['credit-notes'] });
    void queryClient.invalidateQueries({ queryKey: ['credit-note', id] });
    void queryClient.invalidateQueries({ queryKey: ['invoices'] });
    void queryClient.invalidateQueries({ queryKey: ['invoice'] });
  };

  // Share PDF: the server makes it, then the phone's share sheet opens (WhatsApp, email, save).
  const [preparing, setPreparing] = useState(false);
  const share = async (note: CreditNote) => {
    setPreparing(true);
    try {
      await sharePdf(`/credit-notes/${note.id}/pdf`, pdfName(note), `Credit Note ${note.noteNumber}`);
    } catch (e) {
      Alert.alert('Could not share the PDF', message(e));
    } finally {
      setPreparing(false);
    }
  };

  const edit = (note: CreditNote) => router.push({ pathname: '/sales/credit-notes/edit', params: { id: note.id } });

  // An approved note: asked first what stops it (the lock, or money refunded from it); a block is told with its words.
  const editApproved = async (note: CreditNote) => {
    try {
      const block = await creditNoteEditCheck(note.id);
      if (block) Alert.alert(DOCUMENT_EDIT_TEXT.blockedTitle('Credit Note'), block.message, [{ text: DOCUMENT_EDIT_TEXT.OK }]);
      else edit(note);
    } catch (e) {
      Alert.alert(DOCUMENT_EDIT_TEXT.CHECK_FAILED('Credit Note'), message(e));
    }
  };

  /** The same Approve / Return screen as Today. */
  const review = (note: CreditNote) =>
    router.push({
      pathname: '/document/[kind]/[id]',
      params: { kind: DOCUMENT_TYPE.CREDIT_NOTE, id: note.id, group: TODAY_GROUP.APPROVE, number: note.noteNumber, party: note.vendor?.name ?? '', date: note.createdAt },
    });

  const cancel = useMutation({
    mutationFn: ({ note, reason }: { note: CreditNote; reason: string }) => cancelCreditNote(note.id, reason),
    onSuccess: ({ message: said }, { note }) => {
      changed(note.id);
      notify(said);
      setCancelFor(null);
    },
    onError: (e) => setError(message(e)),
  });

  const restore = useMutation({
    mutationFn: ({ note, reason }: { note: CreditNote; reason: string }) => restoreCreditNote(note.id, reason),
    onSuccess: ({ message: said }, { note }) => {
      changed(note.id);
      notify(said);
      setRestoreFor(null);
      // Back as a Draft: its form opens straight away.
      edit(note);
    },
    onError: (e) => setError(message(e)),
  });

  /** Waiting for approval or a draft, and this user may approve; return only while it waits. */
  const approvable = (note: CreditNote) => canApprove && (note.status === NOTE_STATUS.DRAFT || note.status === NOTE_STATUS.PENDING_APPROVAL);
  const returnable = (note: CreditNote) => canApprove && note.status === NOTE_STATUS.PENDING_APPROVAL;

  const actionsFor = (note: CreditNote): SheetAction[] => {
    const cancelled = note.status === NOTE_STATUS.CANCELLED;
    const approved = note.status === NOTE_STATUS.APPROVED;
    const shareWhy = !approved && SHARE_TEXT.APPROVE_FIRST;
    const payBackWhy = !approved ? MENU_REASON.approveFirst('Credit Note') : !(Number(note.unappliedAmount) > 0) && MENU_REASON.NOTHING_TO_PAY_BACK;
    return [
      ...reviewEntry(canApprove, () => review(note), !returnable(note) && MENU_REASON.REVIEW_ONLY_WAITING),
      ...editEntry({
        canUpdate,
        cancelled: cancelled && 'Credit Note',
        direct: EDITABLE.includes(note.status),
        onEdit: () => edit(note),
        approved,
        locked,
        docs: 'Credit Notes',
        onEditApproved: () => void editApproved(note),
      }),
      ...convertEntry(DOCUMENT_TYPE.CREDIT_NOTE, {}, can, MENU_REASON.noteMadeFrom('Credit Note', DOCUMENT_NAMES[DOCUMENT_TYPE.INVOICE])),
      // What is left of it, paid back (a refund linked to this note).
      ...(can(PERMISSIONS.PAYMENTS.CREATE)
        ? [menuItem({ label: NOTE_REFUND_TEXT[NOTE_TYPE.CREDIT].label, onPress: () => router.push({ pathname: '/ledger/payments/new', params: { type: PAYMENT_TYPE.PAYMENT, vendorId: note.vendorId ?? '', documentId: note.id, refund: '1' } }) }, payBackWhy)]
        : []),
      { label: 'Share PDF', onPress: () => void share(note) },
      ...sendEntries(DOCUMENT_TYPE.CREDIT_NOTE, note.id, shareWhy),
      {
        label: 'View history',
        onPress: () => (options.onHistory ? options.onHistory(note) : router.push({ pathname: '/sales/credit-notes/[id]', params: { id: note.id, tab: 'history' } })),
      },
      ...restoreEntry(canUpdate, cancelled, 'Credit Note', locked, () => { setError(null); setRestoreFor(note); }),
      ...cancelEntry(canApprove, cancelled, () => { setError(null); setCancelFor(note); }),
    ];
  };

  const sheets = (
    <>
      <BusyModal visible={preparing} text="Preparing the PDF…" />
      <ActionSheet visible={menu} title={target?.noteNumber} actions={target ? actionsFor(target) : []} onClose={() => setMenu(false)} />
      <ReasonSheet
        visible={cancelFor !== null}
        title="Cancel Credit Note"
        description={cancelFor ? `Are you sure you want to mark Credit Note ${cancelFor.noteNumber} as CANCELLED? If it was approved, what it adjusted on Invoices becomes due again.` : ''}
        label="Cancellation Reason"
        placeholder="e.g. Raised against the wrong Invoice, goods not returned..."
        confirmText="Yes, Cancel Credit Note"
        cancelText="Keep Active"
        tone="danger"
        required
        busy={cancel.isPending}
        error={error}
        onConfirm={(reason) => cancelFor && cancel.mutate({ note: cancelFor, reason })}
        onClose={() => setCancelFor(null)}
      />
      <ReasonSheet
        visible={restoreFor !== null}
        title={DOCUMENT_EDIT_TEXT.restoreTitle('Credit Note')}
        description={restoreFor ? `Credit Note ${restoreFor.noteNumber} ${DOCUMENT_EDIT_TEXT.RESTORE_BODY}` : ''}
        label={DOCUMENT_EDIT_TEXT.REASON_LABEL}
        placeholder={DOCUMENT_EDIT_TEXT.REASON_PLACEHOLDER}
        suggestions={DOCUMENT_EDIT_TEXT.REASON_SUGGESTIONS}
        confirmText={DOCUMENT_EDIT_TEXT.RESTORE_CONFIRM}
        cancelText={DOCUMENT_EDIT_TEXT.KEEP_CANCELLED}
        busy={restore.isPending}
        error={error}
        onConfirm={(reason) => restoreFor && restore.mutate({ note: restoreFor, reason })}
        onClose={() => setRestoreFor(null)}
      />
    </>
  );

  return {
    open: (note: CreditNote) => {
      setTarget(note);
      setMenu(true);
    },
    review,
    share,
    sharing: preparing,
    approvable,
    returnable,
    editApproved,
    locked,
    /** The menu and the Cancel and Restore boxes: render once on the screen. */
    sheets,
  };
}
