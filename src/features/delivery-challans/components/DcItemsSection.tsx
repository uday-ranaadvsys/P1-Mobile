import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { DC_SO_TEXT, IDC_CONVERT_TEXT, INWARD_USE_TEXT, QUANTITY_TEXT, REFERENCE_LABEL, referenceText } from 'floman-shared/constants';
import { DOCUMENT_NAMES } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { qtyTextAllowed, sameUnit } from 'floman-shared/quantity';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Field } from '@/components/Field';
import { FieldLink } from '@/components/FieldLink';
import { FormCard } from '@/components/FormParts';
import { ScrollAnchor } from '@/components/FormScroll';
import { FullScreenModal } from '@/components/FullScreenModal';
import { useSession } from '@/features/auth/session';
import { PartForm } from '@/features/parts/components/PartForm';
import { PartSheet } from '@/features/quotations/components/PartSheet';
import { formatMoney } from '@/lib/format';
import { useHide } from '@/lib/privacy';
import { spacing, type, useColors, useThemed, type Colors } from '@/theme';
import { conversionRemark, isConversionRemark, lineAmount, newLine, totalQty, withPart, type DcLine } from '../form';

/** Digits and one point only, as typed ("12.5"). */
const decimal = (text: string) => text.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');

/**
 * The Outward DC's Items, as the web's table turned into one card per line: the part (from the Part Master), the
 * quantity in the part's unit, the rate before GST, remarks and the line's value. A line made from a Sales Order shows
 * what was ordered and the drafts already holding some of it. A DC has no GST, discount or free quantity of its own.
 */
export function DcItemsSection({ lines, onChange, problem }: {
  lines: DcLine[]; onChange: (lines: DcLine[]) => void; problem: { key: string; message: string } | null;
}) {
  const styles = useThemed(makeStyles);
  const colors = useColors();
  const hide = useHide();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const [pickingKey, setPickingKey] = useState<string | null>(null);
  // A part made or edited from this line (the web's "New part" / "Edit part"); `id` set = an existing part.
  const [quick, setQuick] = useState<{ key: string; id?: string } | null>(null);
  const canCreatePart = can(PERMISSIONS.PARTS.CREATE);
  const canUpdatePart = can(PERMISSIONS.PARTS.UPDATE);

  const update = (key: string, change: (line: DcLine) => DcLine) => onChange(lines.map((l) => (l.key === key ? change(l) : l)));
  const money = (value: number) => (hide.hidden ? hide.rupees(0) : formatMoney(value));

  return (
    <View>
      <View style={{ gap: spacing.md }}>
        {lines.map((line, index) => {
          const failed = problem?.key === line.key ? problem.message : null;
          return (
            <ScrollAnchor key={line.key} name={`line:${line.key}`}>
              <FormCard>
                <View style={styles.lineHead}>
                  <Text style={styles.lineTitle}>Item {index + 1}</Text>
                </View>

                <View style={{ gap: spacing.xs }}>
                  <View style={styles.labelRow}>
                    <Text style={styles.label}>
                      Item<Text style={{ color: colors.danger }}> *</Text>
                    </Text>
                    {line.partId && canUpdatePart ? <FieldLink label="Edit part" onPress={() => setQuick({ key: line.key, id: line.partId ?? undefined })} /> : null}
                  </View>
                  <Pressable
                    onPress={() => setPickingKey(line.key)}
                    accessibilityRole="button"
                    accessibilityLabel={`Item ${index + 1}: ${line.partName || 'not chosen'}`}
                    style={({ pressed }) => [styles.box, failed ? { borderColor: colors.danger } : null, pressed && { opacity: 0.7 }]}
                  >
                    <Text style={[styles.boxText, !line.partName && { color: colors.placeholder }]} numberOfLines={2}>{line.partName || 'Search part…'}</Text>
                    <Ionicons name="chevron-down" size={18} color={colors.muted} />
                  </Pressable>
                  {failed ? <Text style={[styles.error, { color: colors.danger }]}>{failed}</Text> : null}
                  {/* Its Sales Order and PO, while it still holds that order line's part. */}
                  {line.soRef && (!line.linkPartId || line.partId === line.linkPartId) ? (
                    <>
                      <Text style={styles.small}>{[`${DOCUMENT_NAMES.SALES_ORDER}: ${line.soRef.soNumber}`, line.soRef.po && referenceText(REFERENCE_LABEL.PO_NO, line.soRef.po)].filter(Boolean).join(' · ')}</Text>
                      {line.soRef.uom && line.uom && !sameUnit(line.soRef.uom, line.uom) ? (
                        <Text style={[styles.small, { color: colors.warnText }]}>{DC_SO_TEXT.unitDiffers(line.partName, line.soRef.uom, line.uom)}</Text>
                      ) : null}
                    </>
                  ) : null}
                </View>

                {/* The customer's material this line sends (Convert Inward DC to Outward DC). */}
                {line.idcUse && line.partId === line.linkPartId ? (
                  <View style={{ gap: spacing.xs }}>
                    <Text style={styles.small}>{`${IDC_CONVERT_TEXT.FROM_IDC}: ${line.idcUse.idcNumber} · Balance ${line.idcUse.left} ${line.idcUse.uom}`}</Text>
                    <Field
                      label="Using"
                      value={line.idcUse.using}
                      onChangeText={(v) => qtyTextAllowed(v) && update(line.key, (l) => ({ ...l, idcUse: l.idcUse ? { ...l.idcUse, using: v } : null }))}
                      placeholder="0"
                      keyboardType="decimal-pad"
                      suffix={line.idcUse.uom}
                    />
                    {!(Number(line.idcUse.using) > 0) ? <Text style={[styles.small, { color: colors.warnText }]}>{INWARD_USE_TEXT.TYPE_USING}</Text> : null}
                  </View>
                ) : null}

                <View style={styles.pair}>
                  <View style={{ flex: 1 }}>
                    <Field
                      label="Qty"
                      value={line.qty}
                      onChangeText={(v) => qtyTextAllowed(v) && update(line.key, (l) => ({ ...l, qty: v, ...(l.isConverted && { remarks: conversionRemark({ ...l, qty: v }) }) }))}
                      placeholder="0"
                      keyboardType="decimal-pad"
                      suffix={line.uom || 'UOM'}
                    />
                    {line.ordered !== undefined ? <Text style={styles.small}>{`Ordered ${line.ordered}`}</Text> : null}
                    {/* Drafts holding this order line: "1 on draft DC-14" */}
                    {line.heldBy?.map((h) => (
                      <Text key={h.number} style={[styles.small, { color: colors.warnText }]}>{QUANTITY_TEXT.heldBy(h.qty, h.number)}</Text>
                    ))}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Field label="Rate" prefix="₹" value={line.rate} onChangeText={(v) => update(line.key, (l) => ({ ...l, rate: decimal(v) }))} placeholder="0.00" keyboardType="decimal-pad" />
                  </View>
                </View>

                {/* Packs to pieces (e.g. 1 box = 10 pcs): the web's Convert column. */}
                {line.isConverted ? (
                  <View style={{ gap: spacing.xs }}>
                    <View style={styles.pair}>
                      <View style={{ flex: 1 }}>
                        <Field
                          label="How many in one"
                          prefix="×"
                          value={line.convertedUnit}
                          onChangeText={(v) => qtyTextAllowed(v) && update(line.key, (l) => ({ ...l, convertedUnit: v, remarks: conversionRemark({ ...l, convertedUnit: v }) }))}
                          placeholder="e.g. 10"
                          keyboardType="decimal-pad"
                        />
                      </View>
                      <View style={{ flex: 1, justifyContent: 'flex-end', paddingBottom: spacing.sm }}>
                        <Text style={styles.small}>Total qty</Text>
                        <Text style={styles.amountTotal}>{totalQty(line)}</Text>
                      </View>
                    </View>
                    <Pressable
                      onPress={() => update(line.key, (l) => ({ ...l, isConverted: false, convertedUnit: '', remarks: isConversionRemark(l.remarks) ? '' : l.remarks }))}
                      accessibilityRole="button"
                      accessibilityLabel="Remove the conversion"
                      style={styles.textButton}
                    >
                      <Text style={[styles.textButtonText, { color: colors.danger }]}>Remove the conversion</Text>
                    </Pressable>
                  </View>
                ) : (
                  <Pressable
                    onPress={() => update(line.key, (l) => {
                      const convertedUnit = Number(l.convertedUnit) > 0 ? l.convertedUnit : '1';
                      return { ...l, isConverted: true, convertedUnit, remarks: conversionRemark({ ...l, convertedUnit }) };
                    })}
                    accessibilityRole="button"
                    accessibilityHint="Packs to pieces, e.g. 1 box = 10 pcs"
                    style={styles.textButton}
                  >
                    <Text style={[styles.textButtonText, { color: colors.brandText }]}>Convert (packs to pieces)</Text>
                  </Pressable>
                )}

                <Field label="Remarks" value={line.remarks} onChangeText={(remarks) => update(line.key, (l) => ({ ...l, remarks }))} placeholder="Anything to note for this item" multiline autoCapitalize="sentences" />

                <View style={styles.amount}>
                  <Text style={styles.amountLabel}>Value</Text>
                  <Text style={styles.amountTotal}>{money(lineAmount(line))}</Text>
                </View>

                {/* Clear the item's fields, or delete the item: at the bottom of its card. */}
                <View style={styles.cardFooter}>
                  {line.partName ? (
                    <Pressable onPress={() => update(line.key, (l) => ({ ...newLine(), key: line.key, lineId: l.lineId, soItemId: l.soItemId }))} accessibilityRole="button" accessibilityLabel={`Clear item ${index + 1}`} hitSlop={8} style={styles.textButton}>
                      <Text style={[styles.textButtonText, { color: colors.brandText }]}>Clear</Text>
                    </Pressable>
                  ) : (
                    <View />
                  )}
                  <Pressable
                    onPress={() => onChange(lines.filter((l) => l.key !== line.key))}
                    disabled={lines.length <= 1}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete item ${index + 1}`}
                    hitSlop={8}
                    style={[styles.iconButton, lines.length <= 1 && { opacity: 0.3 }]}
                  >
                    <Ionicons name="trash-outline" size={22} color={colors.danger} />
                  </Pressable>
                </View>
              </FormCard>
            </ScrollAnchor>
          );
        })}
        <Button title="Add item" tone="secondary" onPress={() => onChange([...lines, newLine()])} />
      </View>

      <PartSheet
        visible={pickingKey !== null}
        selectedId={lines.find((l) => l.key === pickingKey)?.partId}
        onPick={(part) => pickingKey && update(pickingKey, (l) => withPart(l, part))}
        onNew={
          canCreatePart
            ? () => {
                // The full-screen form opens once the sheet has closed (a phone can't show two at once).
                const key = pickingKey;
                setTimeout(() => key && setQuick({ key }), 400);
              }
            : undefined
        }
        onClose={() => setPickingKey(null)}
      />

      <FullScreenModal visible={quick !== null} onClose={() => setQuick(null)}>
        {quick ? (
          <PartForm
            key={quick.id ?? 'new'}
            id={quick.id}
            back="Outward DC"
            onCancel={() => setQuick(null)}
            onDone={(saved) => {
              // The line takes the part as saved (its name, unit, price), as on the web.
              update(quick.key, (l) => withPart(l, saved));
              void queryClient.invalidateQueries({ queryKey: ['quotation-parts'] });
              setQuick(null);
            }}
          />
        ) : null}
      </FullScreenModal>
    </View>
  );
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    lineHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 32 },
    lineTitle: { ...type.headline, color: c.ink },
    cardFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider, paddingTop: spacing.xs },
    textButton: { minHeight: 44, justifyContent: 'center' },
    textButtonText: { ...type.subhead, fontWeight: '600' },
    iconButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
    label: { ...type.subhead, fontWeight: '600', color: c.ink },
    labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
    box: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: 48, backgroundColor: c.surface, borderWidth: 1, borderColor: c.outline, borderRadius: 12, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
    boxText: { ...type.body, flex: 1, color: c.ink, fontWeight: '600' },
    error: { ...type.footnote },
    pair: { flexDirection: 'row', gap: spacing.md },
    amount: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', backgroundColor: c.background, borderRadius: 12, borderWidth: 1, borderColor: c.outline, padding: spacing.md },
    amountLabel: { ...type.subhead, fontWeight: '600', color: c.muted },
    amountTotal: { ...type.headline, fontWeight: '700', color: c.ink },
    small: { ...type.footnote, color: c.muted },
  });
