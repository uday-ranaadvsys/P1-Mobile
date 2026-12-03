import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DOCUMENT_EDIT_TEXT, IDC_CONVERT_TEXT, MENU_REASON, TODAY_GROUP } from 'floman-shared/constants';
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
import { idcLinesLeft, idcSalesOrderOf, loadIdcForConvert } from './convert';
import { isMade } from './text';
import { cancelEntry, convertEntry, duplicateEntry, editEntry, restoreEntry, reviewEntry } from '@/lib/documentMenu';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The name the screens use for this kind of document (shared/documentTypes.ts). */
const NAME = DOCUMENT_NAMES[DOCUMENT_TYPE.INWARD_DC];

/**
 * What an Inward DC can do, as the web's ⋯ menu: Review, Edit, Convert, Duplicate, View history, Cancel, Restore. There is no print yet, so Share PDF and Send are greyed.
 * An item that doesn't apply now is greyed with the reason (src/lib/documentMenu.ts). `open(doc)` shows the menu; render `sheets` once on the screen.
 * `onHistory`: where View history goes when the screen can show it itself (the detail's History tab).
 */
export function useIdcActions(options: { onHistory?: (idc: InwardDc) => void } = {}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const [target, setTarget] = useState<InwardDc | null>(null);
  const [menu, setMenu] = useState(false);
  const [cancelFor, setCancelFor] = useState<InwardDc | null>(null);
  const [restoreFor, setRestoreFor] = useState<InwardDc | null>(null);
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

  // Checked first, as on the web: already on an order, or nothing left to take.
  const convert = async (idc: InwardDc, to: 'so' | 'invoice' | 'dc') => {
    try {
      const full = await loadIdcForConvert(idc.id);
      const order = to === 'so' ? idcSalesOrderOf(full) : null;
      if (order) return Alert.alert(IDC_CONVERT_TEXT.alreadyOnSo(full.idcNumber, order));
      if (to !== 'so' && !idcLinesLeft(full).length) return Alert.alert(IDC_CONVERT_TEXT.nothingLeft(full.idcNumber));
      const pathname = to === 'so' ? '/sales/sales-orders/edit' : to === 'invoice' ? '/sales/invoices/edit' : '/sales/delivery-challans/edit';
      router.push({ pathname, params: { fromIdc: idc.id } });
    } catch {
      Alert.alert(IDC_CONVERT_TEXT.LOAD_FAILED);
    }
  };

  const actionsFor = (idc: InwardDc): SheetAction[] => {
    const cancelled = idc.status === INWARD_DC_STATUS.CANCELLED;
    const usedOn = idc.usedOnDcs ?? [];
    const notCreated = idc.status !== INWARD_DC_STATUS.CREATED && MENU_REASON.convertWhen(NAME, 'Created');
    // No Inward DC print yet: shown greyed, without a reason, as on the web.
    const noPrint = (label: string): SheetAction => ({ label, onPress: () => undefined, disabled: true });
    return [
      ...reviewEntry(canApprove, () => review(idc), !canReview(idc) && MENU_REASON.REVIEW_ONLY_WAITING),
      ...editEntry({
        canUpdate,
        cancelled: cancelled && NAME,
        direct: idc.status === INWARD_DC_STATUS.DRAFT,
        onEdit: () => edit(idc),
        approved: isMade(idc.status),
        locked,
        docs: 'Inward DCs',
        onEditApproved: () => void editMade(idc),
      }),
      // To a Sales Order only when standalone; an Invoice / Outward DC at what each line has left.
      ...convertEntry(DOCUMENT_TYPE.INWARD_DC, {
        SALES_ORDER: { onPress: () => void convert(idc, 'so'), why: notCreated || (Boolean(idc.soId) && MENU_REASON.hasSalesOrder(idc.salesOrder?.soNumber ?? '')) },
        INVOICE: { onPress: () => void convert(idc, 'invoice'), why: notCreated },
        DELIVERY_CHALLAN: { onPress: () => void convert(idc, 'dc'), why: notCreated },
      }, can),
      ...duplicateEntry(can(PERMISSIONS.INWARD_DCS.CREATE), () => router.push({ pathname: '/sales/inward-dcs/edit', params: { duplicateFrom: idc.id } })),
      noPrint('Share PDF'),
      noPrint('Send Email'),
      noPrint('Send WhatsApp'),
      {
        label: 'View history',
        onPress: () => (options.onHistory ? options.onHistory(idc) : router.push({ pathname: '/sales/inward-dcs/[id]', params: { id: idc.id, tab: 'history' } })),
      },
      ...cancelEntry(canApprove, cancelled, () => { setError(null); setCancelFor(idc); }, usedOn.length > 0 && DOCUMENT_EDIT_TEXT.cancelFirst(usedOn)),
      ...restoreEntry(canUpdate, cancelled, NAME, locked, () => { setError(null); setRestoreFor(idc); }),
    ];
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
    </>
  );

  return {
    open: (idc: InwardDc) => {
      setTarget(idc);
      setMenu(true);
    },
    canReview,
    review,
    /** The menu and the Cancel / Restore boxes: render once on the screen. */
    sheets,
  };
}
