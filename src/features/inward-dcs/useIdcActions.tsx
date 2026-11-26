import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DOCUMENT_EDIT_TEXT, TODAY_GROUP } from 'floman-shared/constants';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { INWARD_DC_STATUS } from 'floman-shared/statuses';
import { useState } from 'react';
import { Alert } from 'react-native';
import { ActionSheet, type SheetAction } from '@/components/ActionSheet';
import { ReasonSheet } from '@/components/ReasonSheet';
import { useSession } from '@/features/auth/session';
import { getDocumentLock } from '@/features/company/api';
import { notify } from '@/lib/notify';
import { cancelInwardDc, inwardDcEditCheck, restoreInwardDc, type InwardDc } from './api';
import { AttachToSoSheet } from './components/AttachToSoSheet';
import { isMade } from './text';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The name the screens use for this kind of document (shared/documentTypes.ts). */
const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.INWARD_DC];

/**
 * What an Inward DC can do, as the web's ⋯ menu: Review edit (an edit waiting or returned, for an approver), Edit (a
 * draft; a made one after the server's check, its edit goes for approval), Attach to SO (standalone and made), View
 * history, Cancel (off while Outward DCs use its material; a reason is required) and Restore. There is no print layout,
 * so no PDF. `open(idc)` shows the menu; render `sheets` once on the screen.
 */
export function useIdcActions(options: { onHistory?: (idc: InwardDc) => void } = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const [target, setTarget] = useState<InwardDc | null>(null);
  const [menu, setMenu] = useState(false);
  const [cancelFor, setCancelFor] = useState<InwardDc | null>(null);
  const [restoreFor, setRestoreFor] = useState<InwardDc | null>(null);
  const [attachFor, setAttachFor] = useState<InwardDc | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The company's "Lock Approved & Cancelled Docs": Edit (made) and Restore wait while it is on.
  const lock = useQuery({ queryKey: ['document-lock'], queryFn: getDocumentLock, retry: false });
  const locked = lock.data === true;

  const canUpdate = can(PERMISSIONS.INWARD_DCS.UPDATE);
  const canApprove = can(PERMISSIONS.INWARD_DCS.APPROVE);

  const changed = (id: string) => {
    void queryClient.invalidateQueries({ queryKey: ['inward-dcs'] });
    void queryClient.invalidateQueries({ queryKey: ['inward-dc', id] });
    // What it received counts on its Sales Order.
    void queryClient.invalidateQueries({ queryKey: ['sales-order'] });
  };

  const edit = (idc: InwardDc) => router.push({ pathname: '/sales/inward-dcs/edit', params: { id: idc.id } });

  /** Approvers review an edit waiting for approval (or one returned). */
  const canReview = (idc: InwardDc) => canApprove && (idc.status === INWARD_DC_STATUS.PENDING_APPROVAL || idc.status === INWARD_DC_STATUS.RETURNED);
  const review = (idc: InwardDc) =>
    router.push({
      pathname: '/document/[kind]/[id]',
      params: { kind: DOCUMENT_TYPE.INWARD_DC, id: idc.id, group: TODAY_GROUP.APPROVE, number: idc.idcNumber, party: idc.vendor?.name ?? '', date: idc.createdAt },
    });

  // A made one: asked first what stops it (the company's lock); a block is told with its words.
  const editMade = async (idc: InwardDc) => {
    try {
      const block = await inwardDcEditCheck(idc.id);
      if (block) Alert.alert(DOCUMENT_EDIT_TEXT.blockedTitle(NAME), block.message, [{ text: DOCUMENT_EDIT_TEXT.OK }]);
      else edit(idc);
    } catch (e) {
      Alert.alert(DOCUMENT_EDIT_TEXT.CHECK_FAILED(NAME), message(e));
    }
  };

  const cancel = useMutation({
    mutationFn: ({ idc, reason }: { idc: InwardDc; reason: string }) => cancelInwardDc(idc.id, reason),
    onSuccess: ({ message: said }, { idc }) => {
      changed(idc.id);
      notify(said);
      setCancelFor(null);
    },
    onError: (e) => setError(message(e)),
  });

  const restore = useMutation({
    mutationFn: ({ idc, reason }: { idc: InwardDc; reason: string }) => restoreInwardDc(idc.id, reason),
    onSuccess: ({ message: said }, { idc }) => {
      changed(idc.id);
      notify(said);
      setRestoreFor(null);
      // Back as a Draft: its form opens straight away.
      edit(idc);
    },
    onError: (e) => setError(message(e)),
  });

  const actionsFor = (idc: InwardDc): SheetAction[] => {
    const list: SheetAction[] = [];
    const usedOn = idc.usedOnDcs ?? [];
    if (canReview(idc)) list.push({ label: 'Review edit', onPress: () => review(idc) });
    if (canUpdate && idc.status === INWARD_DC_STATUS.DRAFT) list.push({ label: 'Edit', onPress: () => edit(idc) });
    if (canUpdate && isMade(idc.status)) {
      list.push(
        locked
          ? { label: 'Edit', onPress: () => undefined, disabled: true, hint: DOCUMENT_EDIT_TEXT.lockedHint('Inward DCs') }
          : { label: 'Edit', onPress: () => void editMade(idc) },
      );
    }
    // Standalone and made: attach it to the customer's Sales Order once its PO comes.
    if (canUpdate && !idc.soId && idc.status === INWARD_DC_STATUS.CREATED) list.push({ label: 'Attach to SO', onPress: () => setAttachFor(idc) });
    list.push({
      label: 'View history',
      onPress: () => (options.onHistory ? options.onHistory(idc) : router.push({ pathname: '/sales/inward-dcs/[id]', params: { id: idc.id, tab: 'history' } })),
    });
    if (canApprove && idc.status !== INWARD_DC_STATUS.CANCELLED) {
      list.push(
        usedOn.length
          ? // Its material is on Outward DCs: off until those are cancelled (the server refuses it too).
            { label: 'Cancel', onPress: () => undefined, destructive: true, disabled: true, hint: DOCUMENT_EDIT_TEXT.cancelFirst(usedOn) }
          : { label: 'Cancel', destructive: true, onPress: () => { setError(null); setCancelFor(idc); } },
      );
    }
    if (canUpdate && idc.status === INWARD_DC_STATUS.CANCELLED) {
      list.push(
        locked
          ? { label: DOCUMENT_EDIT_TEXT.RESTORE, onPress: () => undefined, disabled: true, hint: DOCUMENT_EDIT_TEXT.RESTORE_LOCKED_HINT }
          : { label: DOCUMENT_EDIT_TEXT.RESTORE, onPress: () => { setError(null); setRestoreFor(idc); } },
      );
    }
    return list;
  };

  const sheets = (
    <>
      <ActionSheet visible={menu} title={target?.idcNumber} actions={target ? actionsFor(target) : []} onClose={() => setMenu(false)} />
      <ReasonSheet
        visible={cancelFor !== null}
        title={`Cancel Inward DC ${cancelFor?.idcNumber ?? ''}?`}
        description="It stops counting as received. It can be restored later as a Draft."
        label="Reason"
        placeholder="Why is it cancelled? (required)"
        confirmText="Cancel Inward DC"
        cancelText="Keep it"
        tone="danger"
        required
        busy={cancel.isPending}
        error={error}
        onConfirm={(reason) => cancelFor && cancel.mutate({ idc: cancelFor, reason })}
        onClose={() => setCancelFor(null)}
      />
      <ReasonSheet
        visible={restoreFor !== null}
        title={DOCUMENT_EDIT_TEXT.restoreTitle(NAME)}
        description={restoreFor ? `${NAME} ${restoreFor.idcNumber} ${DOCUMENT_EDIT_TEXT.RESTORE_BODY}` : ''}
        label={DOCUMENT_EDIT_TEXT.REASON_LABEL}
        placeholder={DOCUMENT_EDIT_TEXT.REASON_PLACEHOLDER}
        suggestions={DOCUMENT_EDIT_TEXT.REASON_SUGGESTIONS}
        confirmText={DOCUMENT_EDIT_TEXT.RESTORE_CONFIRM}
        cancelText={DOCUMENT_EDIT_TEXT.KEEP_CANCELLED}
        busy={restore.isPending}
        error={error}
        onConfirm={(reason) => restoreFor && restore.mutate({ idc: restoreFor, reason })}
        onClose={() => setRestoreFor(null)}
      />
      <AttachToSoSheet
        idc={attachFor}
        onClose={() => setAttachFor(null)}
        onDone={() => {
          if (attachFor) changed(attachFor.id);
          setAttachFor(null);
        }}
      />
    </>
  );

  return {
    open: (idc: InwardDc) => {
      setTarget(idc);
      setMenu(true);
    },
    canReview,
    review,
    /** The menu, the Cancel / Restore boxes and the Attach to SO panel: render once on the screen. */
    sheets,
  };
}
