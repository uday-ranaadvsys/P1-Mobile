import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { DOCUMENT_EDIT_TEXT } from 'floman-shared/constants';
import { DOCUMENT_NAMES, DOCUMENT_TYPE } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { INVOICE_STATUS, PROFORMA_STATUS, SO_STATUS } from 'floman-shared/statuses';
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
 * What a Proforma can do, as the web's ⋯ menu: Edit (draft, waiting or returned; approved or converted after the
 * server's check), Convert to Sales Order / Invoice, Duplicate, Share PDF, View history, Cancel (waits for what it
 * became; a reason is required) and Restore. `open(proforma)` shows the menu; render `sheets` once on the screen.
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
    const list: SheetAction[] = [];
    const editable = [PROFORMA_STATUS.DRAFT, PROFORMA_STATUS.PENDING_APPROVAL, PROFORMA_STATUS.RETURNED].includes(p.status as never);
    const approved = APPROVED_PROFORMA_STATUSES.includes(p.status);
    const live = liveConversions(p);
    if (canUpdate && editable) list.push({ label: 'Edit', onPress: () => edit(p) });
    if (canUpdate && approved) {
      list.push(
        locked
          ? { label: 'Edit', onPress: () => undefined, disabled: true, hint: DOCUMENT_EDIT_TEXT.lockedHint('Proformas') }
          : { label: 'Edit', onPress: () => void editApproved(p) },
      );
    }
    for (const t of convertTargets(p)) list.push({ label: t.label, onPress: () => router.push({ pathname: t.pathname as never, params: t.params }) });
    if (canCreate && p.status !== PROFORMA_STATUS.DRAFT && p.status !== PROFORMA_STATUS.CANCELLED) {
      list.push({ label: 'Duplicate', onPress: () => router.push({ pathname: '/sales/proforma-invoices/edit', params: { duplicateFrom: p.id } }) });
    }
    list.push({ label: 'Share PDF', onPress: () => void share(p) });
    list.push({
      label: 'View history',
      onPress: () => (options.onHistory ? options.onHistory(p) : router.push({ pathname: '/sales/proforma-invoices/[id]', params: { id: p.id, tab: 'history' } })),
    });
    if (canCancel && p.status !== PROFORMA_STATUS.CANCELLED) {
      list.push(
        live.length
          ? { label: 'Cancel', onPress: () => undefined, destructive: true, disabled: true, hint: DOCUMENT_EDIT_TEXT.cancelFirst(live) }
          : { label: 'Cancel', destructive: true, onPress: () => { setError(null); setCancelFor(p); } },
      );
    }
    // Cancelled: back as a Draft with the same number, once the company's lock is off.
    if (canUpdate && p.status === PROFORMA_STATUS.CANCELLED) {
      list.push(
        locked
          ? { label: DOCUMENT_EDIT_TEXT.RESTORE, onPress: () => undefined, disabled: true, hint: DOCUMENT_EDIT_TEXT.RESTORE_LOCKED_HINT }
          : { label: DOCUMENT_EDIT_TEXT.RESTORE, onPress: () => { setError(null); setRestoreFor(p); } },
      );
    }
    return list;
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
