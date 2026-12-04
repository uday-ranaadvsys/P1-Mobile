import { useMutation, useQueryClient } from '@tanstack/react-query';
import { qtyTextAllowed } from 'floman-shared/quantity';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { Field } from '@/components/Field';
import { ReasonSheet } from '@/components/ReasonSheet';
import { notify } from '@/lib/notify';
import { spacing, type, useThemed, type Colors } from '@/theme';
import { cancelDcReturn, markDcFullyReturned, setDcExpectedReturn, type DcItem, type DcReturn, type DeliveryChallan } from '../api';
import { expectedBack, materialOut, returnedQty, sentQty } from '../returns';

// The approver's corrections on returns, as the web's three boxes. Each asks for a reason.

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One correction: runs it, refreshes what it changes, says so and closes. */
function useCorrection<T>(dcId: string | undefined, run: (input: T) => Promise<{ message: string | null }>, done: string, onClose: () => void) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: run,
    onSuccess: (res) => {
      for (const key of [['delivery-challans'], ['delivery-challan', dcId], ['sales-order'], ['inward-dcs'], ['inward-dc']]) void queryClient.invalidateQueries({ queryKey: key });
      notify(res.message || done);
      onClose();
    },
  });
  return { ...mutation, errorText: mutation.error ? message(mutation.error) : null };
}

/** Cancel a recorded return: its quantities come off the Outward DC. */
export function CancelReturnSheet({ dc, entry, onClose }: { dc: DeliveryChallan; entry: DcReturn | null; onClose: () => void }) {
  const cancel = useCorrection(dc.id, ({ id, reason }: { id: string; reason: string }) => cancelDcReturn(dc.id, id, reason), 'Return entry cancelled.', onClose);
  useEffect(() => {
    if (entry) cancel.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.id]);
  return (
    <ReasonSheet
      visible={entry !== null}
      title={`Cancel return entry ${entry?.inwardNumber ?? ''}?`}
      description="Its quantities come off this Outward DC. The user can then record the return again correctly."
      label="Reason (required)"
      placeholder="e.g. Recorded on the wrong DC / wrong quantity"
      confirmText="Cancel Entry"
      cancelText="Keep"
      tone="danger"
      required
      busy={cancel.isPending}
      error={cancel.errorText}
      onConfirm={(reason) => entry && cancel.mutate({ id: entry.id, reason })}
      onClose={onClose}
    />
  );
}

/**
 * Close the returns: no more can be recorded. The customer material still out is typed as used up (waste), per Inward
 * DC; left empty it stays pending there. `dc` must be the whole DC (a list row doesn't carry the material).
 */
export function MarkReturnedSheet({ dc, onClose }: { dc: DeliveryChallan | null; onClose: () => void }) {
  const styles = useThemed(makeStyles);
  const [waste, setWaste] = useState<Record<string, string>>({});
  const close = useCorrection(
    dc?.id,
    (reason: string) =>
      markDcFullyReturned(dc!.id, {
        reason,
        waste: Object.entries(waste)
          .filter(([, v]) => Number(v) > 0)
          .map(([inwardUseId, v]) => ({ inwardUseId, qty: Number(v) })),
      }),
    'Marked fully returned.',
    onClose,
  );
  useEffect(() => {
    if (!dc) return;
    setWaste({});
    close.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dc?.id]);
  const out = (dc?.items ?? []).flatMap((item) => materialOut(item).map((u) => ({ ...u, part: item.partName || item.part?.name || 'Item' })));
  return (
    <ReasonSheet
      visible={dc !== null}
      title={`Mark ${dc?.dcNumber ?? ''} fully returned?`}
      description="The quantities stay as recorded; no more returns can be recorded on this challan."
      extra={
        out.length ? (
          <View style={{ gap: spacing.sm }}>
            <Text style={styles.heading}>Customer material still out: how much is used up (waste)?</Text>
            {out.map((u) => (
              <View key={u.id} style={{ gap: spacing.xs }}>
                <Text style={styles.small}>
                  {u.inwardDcItem?.inwardDc?.idcNumber} · {u.part} · still out {u.out} {u.inwardDcItem?.uom}
                </Text>
                <Field
                  label="Used (waste)"
                  value={waste[u.id] ?? ''}
                  onChangeText={(v) => qtyTextAllowed(v) && setWaste((prev) => ({ ...prev, [u.id]: v }))}
                  placeholder="0"
                  keyboardType="decimal-pad"
                  suffix={u.inwardDcItem?.uom}
                  error={Number(waste[u.id]) > u.out ? `Only ${u.out} ${u.inwardDcItem?.uom ?? ''} is out.` : null}
                />
              </View>
            ))}
            <Text style={styles.small}>Left empty: it stays pending on the Inward DC.</Text>
          </View>
        ) : null
      }
      label="Note (required)"
      placeholder="e.g. Only 12 of 15 came back due to material waste"
      confirmText="Mark Fully Returned"
      cancelText="Not yet"
      required
      busy={close.isPending}
      error={close.errorText}
      onConfirm={(reason) => close.mutate(reason)}
      onClose={onClose}
    />
  );
}

/** The approver changes how much should come back on a line (e.g. 15 → 12 after cutting waste). */
export function ExpectedReturnSheet({ dc, item, onClose }: { dc: DeliveryChallan; item: DcItem | null; onClose: () => void }) {
  const styles = useThemed(makeStyles);
  const [qty, setQty] = useState('');
  const change = useCorrection(
    dc.id,
    ({ itemId, reason }: { itemId: string; reason: string }) => setDcExpectedReturn(dc.id, itemId, { expectedReturnQty: Number(qty), reason }),
    'Expected return updated.',
    onClose,
  );
  useEffect(() => {
    if (!item) return;
    setQty(String(expectedBack(item)));
    change.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);
  const returned = item ? returnedQty(item) : 0;
  const problem = !(Number(qty) > 0) ? 'Enter a quantity above 0.' : Number(qty) < returned ? `${returned} have already come back, so it can't be less than that.` : null;
  return (
    <ReasonSheet
      visible={item !== null}
      title="Change expected return"
      description={item ? `${item.partName || item.part?.name}: dispatched ${sentQty(item)} ${item.uom}, returned so far ${returned}.` : ''}
      extra={
          <Field label="Expected to come back" value={qty} onChangeText={(v) => qtyTextAllowed(v) && setQty(v)} keyboardType="decimal-pad" suffix={item?.uom} error={item ? problem : null} />
      }
      label="Reason"
      placeholder="e.g. Cutting loss 3 pcs"
      confirmText="Save"
      cancelText="Close"
      required
      blocked={Boolean(problem)}
      busy={change.isPending}
      error={change.errorText}
      onConfirm={(reason) => item && change.mutate({ itemId: item.id, reason })}
      onClose={onClose}
    />
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    heading: { ...type.subhead, fontWeight: '600', color: c.ink },
    small: { ...type.footnote, color: c.muted },
  });
