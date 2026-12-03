import { router } from 'expo-router';
import { Alert, Linking } from 'react-native';
import { DOCUMENT_EDIT_TEXT, MENU_REASON, TODAY_GROUP } from 'floman-shared/constants';
import { DOCUMENT_NAMES, DOCUMENT_TYPE, type DocumentType } from 'floman-shared/documentTypes';
import { PERMISSIONS } from 'floman-shared/permissions';
import { EMAIL_APP, SHARE_CHANNEL, SHARE_TEXT, emailBody, emailComposeUrl } from 'floman-shared/share';
import { api } from '@/api/client';
import type { SheetAction } from '@/components/ActionSheet';

/**
 * The pieces of every document's ⋯ menu, as on the web (2026-12-03): the same items on every document of a kind, one
 * that doesn't apply now greyed with the reason, only a missing permission hides an item, Cancel last.
 */

type Why = string | false | null | undefined;

/** An entry, greyed with the reason when there is one. */
export const menuItem = (action: SheetAction, why?: Why): SheetAction => (why ? { ...action, disabled: true, hint: why } : action);

const nothing = () => undefined;

// ── Convert ▸ ────────────────────────────────────────────────────────────────

/** Each side's documents in the web's sidebar order. */
const SALES: DocumentType[] = [DOCUMENT_TYPE.QUOTATION, DOCUMENT_TYPE.SALES_ORDER, DOCUMENT_TYPE.PROFORMA_INVOICE, DOCUMENT_TYPE.INVOICE, DOCUMENT_TYPE.CREDIT_NOTE, DOCUMENT_TYPE.INWARD_DC, DOCUMENT_TYPE.DELIVERY_CHALLAN];
const PURCHASE: DocumentType[] = [DOCUMENT_TYPE.INDENT, DOCUMENT_TYPE.PURCHASE_INDENT, DOCUMENT_TYPE.PURCHASE_ORDER, DOCUMENT_TYPE.PURCHASE, DOCUMENT_TYPE.GRN, DOCUMENT_TYPE.DEBIT_NOTE];

/** The permission to make each kind (a target the user can't create is left out). */
const CREATE: Partial<Record<DocumentType, string>> = {
  QUOTATION: PERMISSIONS.QUOTATIONS.CREATE,
  SALES_ORDER: PERMISSIONS.SALES_ORDERS.CREATE,
  PROFORMA_INVOICE: PERMISSIONS.PROFORMA_INVOICES.CREATE,
  INVOICE: PERMISSIONS.INVOICES.CREATE,
  CREDIT_NOTE: PERMISSIONS.CREDIT_NOTES.CREATE,
  INWARD_DC: PERMISSIONS.INWARD_DCS.CREATE,
  DELIVERY_CHALLAN: PERMISSIONS.DELIVERY_CHALLANS.CREATE,
  INDENT: PERMISSIONS.INDENTS.CREATE,
  PURCHASE_INDENT: PERMISSIONS.PURCHASE_INDENTS.CREATE,
  PURCHASE_ORDER: PERMISSIONS.PURCHASE_ORDERS.CREATE,
  PURCHASE: PERMISSIONS.PURCHASES.CREATE,
  GRN: PERMISSIONS.GRNS.CREATE,
  DEBIT_NOTE: PERMISSIONS.DEBIT_NOTES.CREATE,
};

/** A kind this document can become: what to do, and why not now (greyed) when set. */
export type ConvertTarget = { onPress: () => void; why?: Why };

/**
 * "Convert ▸", as the web's: every kind of the document's side. Its own kind greyed (use Duplicate), a kind it can
 * never become greyed with "… can't be made from …", one it can greyed with the reason when not now.
 */
export function convertEntry(from: DocumentType, targets: Partial<Record<DocumentType, ConvertTarget>>, can: (permission: string) => boolean, ownWhy: string = MENU_REASON.USE_DUPLICATE): SheetAction[] {
  const side = SALES.includes(from) ? SALES : PURCHASE;
  const children = side
    .filter((kind) => !CREATE[kind] || can(CREATE[kind] as string))
    .map((kind) => {
      const label = MENU_REASON.convertTo(DOCUMENT_NAMES[kind]);
      if (kind === from) return menuItem({ label, onPress: nothing }, ownWhy);
      const target = targets[kind];
      if (!target) return menuItem({ label, onPress: nothing }, MENU_REASON.cantBeMadeFrom(DOCUMENT_NAMES[kind], DOCUMENT_NAMES[from]));
      return menuItem({ label, onPress: target.onPress }, target.why);
    });
  return children.length ? [{ label: MENU_REASON.CONVERT, onPress: nothing, children }] : [];
}

// ── The items most documents share ───────────────────────────────────────────

/** "Review" for those who can approve: the same Approve / Return screen as Today. */
export const reviewEntry = (canApprove: boolean, open: () => void, why?: Why): SheetAction[] => (canApprove ? [menuItem({ label: MENU_REASON.REVIEW, onPress: open }, why)] : []);

export const openReview = (kind: DocumentType, doc: { id: string; number: string; party?: string | null; date?: string | null }) =>
  router.push({
    pathname: '/document/[kind]/[id]',
    params: { kind, id: doc.id, group: TODAY_GROUP.APPROVE, number: doc.number, party: doc.party ?? '', date: doc.date ?? '' },
  });

/** One "Edit": a direct one, or an approved one's (its server check, greyed while the company's lock is on). */
export function editEntry(options: {
  canUpdate: boolean;
  /** Set when it is cancelled: the document's name for "A cancelled … can't be edited". */
  cancelled?: string | false;
  direct: boolean;
  onEdit: () => void;
  /** Editable after approval: ask the server first. */
  approved: boolean;
  locked: boolean;
  /** For the lock's words: "quotations", "Outward DCs". */
  docs: string;
  onEditApproved: () => void;
  /** Why not, when it is neither. */
  otherwise?: string;
}): SheetAction[] {
  if (!options.canUpdate) return [];
  const { cancelled, direct, approved, locked, docs } = options;
  const label = 'Edit';
  if (cancelled) return [menuItem({ label, onPress: nothing }, MENU_REASON.editCancelled(cancelled))];
  if (direct) return [{ label, onPress: options.onEdit }];
  if (approved) return [menuItem({ label, onPress: options.onEditApproved }, locked && DOCUMENT_EDIT_TEXT.lockedHint(docs))];
  return [menuItem({ label, onPress: nothing }, options.otherwise ?? MENU_REASON.EDIT_WAITING)];
}

export const duplicateEntry = (canCreate: boolean, onPress: () => void, why?: Why): SheetAction[] => (canCreate ? [menuItem({ label: 'Duplicate', onPress }, why)] : []);

/** Cancelled: back as a Draft; greyed while the lock is on, or when it isn't cancelled. */
export function restoreEntry(canUpdate: boolean, cancelled: boolean, doc: string, locked: boolean, onPress: () => void): SheetAction[] {
  if (!canUpdate) return [];
  const why = !cancelled ? MENU_REASON.restoreOnlyCancelled(doc) : locked && DOCUMENT_EDIT_TEXT.RESTORE_LOCKED_HINT;
  return [menuItem({ label: DOCUMENT_EDIT_TEXT.RESTORE, onPress }, why)];
}

/** `why`: what else stops it (documents made from it, money received). Already cancelled is covered. */
export const cancelEntry = (canCancel: boolean, cancelled: boolean, onPress: () => void, why?: Why): SheetAction[] =>
  canCancel ? [menuItem({ label: 'Cancel', destructive: true, onPress }, cancelled ? MENU_REASON.ALREADY_CANCELLED : why)] : [];

// ── Share PDF · Send Email · Send WhatsApp ───────────────────────────────────

type ShareLink = { id: string; whatsappUrl: string; email: { to: string; subject: string; body: string; footer: string } };

const makeLink = (documentType: DocumentType, documentId: string, channel?: string) =>
  api<ShareLink>('/share-links', { method: 'POST', body: { documentType, documentId, ...(channel && { channel }) } });

/** WhatsApp opens with the web's message and link typed in. */
export async function sendWhatsApp(documentType: DocumentType, documentId: string) {
  try {
    const link = await makeLink(documentType, documentId);
    await Linking.openURL(link.whatsappUrl);
  } catch (e) {
    Alert.alert(SHARE_TEXT.NOT_OPENED, e instanceof Error ? e.message : String(e));
  }
}

/** The phone's mail app, filled in. Kept in the document's history when the party has an email. */
async function openEmail(documentType: DocumentType, documentId: string) {
  try {
    const link = await makeLink(documentType, documentId, SHARE_CHANNEL.EMAIL);
    const to = link.email.to.split(',').map((e) => e.trim()).filter(Boolean);
    await Linking.openURL(emailComposeUrl(EMAIL_APP.MAIL_APP, { to, cc: [], subject: link.email.subject, body: emailBody(link.email.body) }));
    if (to.length) await api(`/share-links/${link.id}/emailed`, { method: 'POST', body: { to, cc: [] } }).catch(() => undefined);
  } catch (e) {
    Alert.alert(SHARE_TEXT.EMAIL_FAILED, e instanceof Error ? e.message : String(e));
  }
}

/** As the web: a document that asks for money with no bank account or UPI ID is asked about first. */
export async function sendEmail(documentType: DocumentType, documentId: string) {
  let ready: { noBank: boolean; noun: string } | null = null;
  try {
    ready = await api<{ noBank: boolean; noun: string }>(`/share-links/ready?documentType=${documentType}&documentId=${documentId}`);
  } catch {
    ready = null; // The check is only a warning: sending goes on.
  }
  if (!ready?.noBank) return openEmail(documentType, documentId);
  Alert.alert(SHARE_TEXT.NO_BANK_TITLE, SHARE_TEXT.noBank(ready.noun), [
    { text: 'Cancel', style: 'cancel' },
    { text: SHARE_TEXT.ADD_BANK, onPress: () => router.push('/more/company') },
    { text: SHARE_TEXT.SEND_ANYWAY, onPress: () => void openEmail(documentType, documentId) },
  ]);
}

/** "Send Email" and "Send WhatsApp", greyed with the reason until it can be shared. */
export const sendEntries = (documentType: DocumentType, documentId: string, why?: Why): SheetAction[] => [
  menuItem({ label: 'Send Email', onPress: () => void sendEmail(documentType, documentId) }, why),
  menuItem({ label: 'Send WhatsApp', onPress: () => void sendWhatsApp(documentType, documentId) }, why),
];

/** Documents that don't go outside the company (GRN, Purchase, Indent, Purchase Indent). */
export const notSentEntries = (): SheetAction[] => ['Send Email', 'Send WhatsApp'].map((label) => menuItem({ label, onPress: nothing }, MENU_REASON.NOT_SENT_OUTSIDE));
