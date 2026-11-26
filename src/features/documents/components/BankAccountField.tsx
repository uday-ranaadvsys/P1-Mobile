import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Text } from '@/components/AppText';
import { ReadOnlyField } from '@/components/FormParts';
import { PickerField } from '@/components/PickerField';
import { getCompany } from '@/features/company/api';
import { type, useColors } from '@/theme';

/**
 * "Bank account (printed on the PDF)" on the Invoice / Proforma / Credit Note / Debit Note forms (the web's
 * BankAccountPicker): the company's active accounts, the default one pre-selected. Only an account the user made the
 * default is ever pre-selected: with no default, nothing is. None: a note. An account saved on the document that has
 * since been deactivated is replaced by the default (or nothing), with a message.
 */
export function BankAccountField({ value, onChange }: { value: string | null; onChange: (accountId: string | null) => void }) {
  const colors = useColors();
  const company = useQuery({ queryKey: ['company'], queryFn: getCompany });
  const accounts = company.data ? (company.data.bankAccounts ?? []).filter((b) => b.isActive) : null;
  const [notice, setNotice] = useState<string | null>(null);

  // Nothing picked yet: the default (if there is one). A saved account that is no longer active: the default instead (or nothing), and say so.
  useEffect(() => {
    if (!accounts) return;
    if (value && accounts.some((a) => a.id === value)) return;
    const fallback = accounts.find((a) => a.isDefault)?.id ?? null;
    if (value) setNotice(fallback ? 'The bank account saved here was deactivated. The default account is selected instead.' : 'The bank account saved here was deactivated. Choose another one.');
    if (fallback !== value) onChange(fallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.data, value]);

  if (accounts && accounts.length === 0) {
    return <ReadOnlyField label="Bank account (printed on the PDF)" text="No bank account yet: add one in Settings → Company." empty />;
  }
  // "HDFC Current · HDFC Bank · …4521", as the web's picker.
  const options = (accounts ?? []).map((a) => ({ value: a.id, label: `${a.label} · ${a.bankName} · …${a.accountNumber.slice(-4)}${a.isDefault ? ' (Default)' : ''}` }));
  return (
    <>
      <PickerField
        label="Bank account (printed on the PDF)"
        value={value ?? ''}
        placeholder="Pick the account to print"
        options={options}
        onChange={(id) => {
          setNotice(null);
          onChange(id);
        }}
      />
      {notice ? <Text style={[type.footnote, { color: colors.warnText }]}>{notice}</Text> : null}
    </>
  );
}
