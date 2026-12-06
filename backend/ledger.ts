// Double-entry view of the books, derived on demand (nothing extra is stored).
//
// Tiny Tally records single entries, but every one names both sides, so a
// journal falls out of them. This is the accrual view an accountant expects:
// approved invoices and bills go through receivables/payables and payments
// clear them; GST sits in one liability account.
//
//   income entry      Dr money        Cr category (net), Cr GST
//   expense entry     Dr category, Dr GST                 Cr money
//   transfer          Dr to-account                       Cr from-account
//   invoice           Dr receivables  Cr lines (net), Cr GST
//   credit note       Dr lines, Dr GST                    Cr receivables
//   bill              Dr lines, Dr GST                    Cr payables
//   invoice payment   Dr money        Cr receivables
//   bill payment      Dr payables     Cr money
//   credit refund     Dr receivables  Cr money
//   opening balance   Dr money        Cr opening balance equity
//   manual journal    whatever its lines say (journals.ts)
import { all, getBooks } from './db';
import { SYSTEM_ACCOUNTS, journalLinesTo } from './journals';
import { booksProfile, getSettings } from './settings';
import { caProvTax } from '../src/shared/canada';
import { INDIRECT_TAX_KEY, PROVINCIAL_TAX_KEY } from '../src/shared/tax';

export type LedgerType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export interface LedgerAccount {
  key: string;
  name: string;
  type: LedgerType;
  group: string;
}

export interface JournalLine {
  date: string;
  ref: string;
  memo: string;
  account: string;
  /** cents; debit positive, credit negative */
  amount: number;
}

const AR: LedgerAccount = { key: 'ar', name: 'Accounts receivable', type: 'asset', group: 'Money owed to you' };
const AP: LedgerAccount = { key: 'ap', name: 'Accounts payable', type: 'liability', group: 'Money you owe' };
/** GST, or US sales tax collected: named for the books' country. */
const taxAccount = (): LedgerAccount => ({ key: 'gst', name: booksProfile().tax?.account ?? 'GST', type: 'liability', group: 'Tax' });
const provTaxAccount = (): LedgerAccount => {
  const prov = caProvTax(getSettings().homeState);
  return { key: 'tax:provincial', name: prov?.name ?? 'Provincial tax', type: 'liability', group: 'Tax' };
};
const OPENING: LedgerAccount = { key: 'opening', name: 'Opening balance equity', type: 'equity', group: 'Equity' };

function chart() {
  const { db } = getBooks();
  const accounts = new Map<string, LedgerAccount>();
  const GST = taxAccount();
  const PROV = provTaxAccount();
  for (const a of [AR, AP, GST, PROV, OPENING]) accounts.set(a.key, a);
  // Only manual journals post to these; they show once they have a balance.
  for (const key of ['accruals', 'prepayments', 'accumdep'] as const) accounts.set(key, { key, ...SYSTEM_ACCOUNTS[key] });
  const money = all<any>(db, 'SELECT id, name, kind, holds, opening_balance, opening_date FROM accounts');
  for (const a of money) {
    accounts.set(`acct:${a.id}`, {
      key: `acct:${a.id}`,
      name: a.name,
      type: a.holds === 'no-abn' || a.kind === 'credit_card' ? 'liability' : 'asset',
      group: a.holds === 'no-abn' ? 'Tax' : a.holds === 'client-wht' ? 'Tax paid in advance' : a.kind === 'credit_card' ? 'Credit cards' : 'Bank and cash',
    });
  }
  const cats = all<any>(db, 'SELECT id, name, kind, class, report_line AS reportLine FROM categories');
  const catKey = new Map<number, string>();
  for (const c of cats) {
    let acct: LedgerAccount;
    if (c.class === 'pnl') acct = { key: `cat:${c.id}`, name: c.name, type: c.kind, group: c.kind === 'income' ? 'Income' : 'Expenses' };
    // Settlements are marked on the category (v29, v33), not guessed from its name.
    else if (c.class === 'tax' && c.reportLine === PROVINCIAL_TAX_KEY) acct = PROV;
    else if (c.class === 'tax' && c.reportLine === INDIRECT_TAX_KEY) acct = GST;
    else if (c.class === 'tax') acct = { key: `cat:${c.id}`, name: c.name, type: 'asset', group: 'Tax paid in advance' };
    else if (c.class === 'loan') acct = { key: 'loans', name: 'Loans', type: 'liability', group: 'Loans' };
    else if (c.class === 'owner') acct = { key: `cat:${c.id}`, name: c.name, type: 'equity', group: 'Equity' };
    else acct = { key: `cat:${c.id}`, name: c.name, type: 'asset', group: 'Assets' };
    accounts.set(acct.key, acct);
    catKey.set(c.id, acct.key);
  }
  accounts.set('uncat', { key: 'uncat', name: 'Uncategorised', type: 'expense', group: 'Expenses' });
  return { accounts, catKey, money };
}

/** Every journal line up to `to` (and from `from`, when given), in date order. */
export function journal(p: { from?: string; to: string }) {
  const { db } = getBooks();
  const { accounts, catKey, money } = chart();
  const lines: JournalLine[] = [];
  const cat = (id: number | null) => (id !== null && catKey.has(id) ? catKey.get(id)! : 'uncat');
  const push = (date: string, ref: string, memo: string, account: string, amount: number) => {
    if (amount !== 0) lines.push({ date, ref, memo, account, amount });
  };

  for (const a of money) {
    if (a.opening_balance) {
      push(a.opening_date, 'Opening', `Opening balance · ${a.name}`, `acct:${a.id}`, a.opening_balance);
      push(a.opening_date, 'Opening', `Opening balance · ${a.name}`, 'opening', -a.opening_balance);
    }
  }

  const entries = all<any>(db,
    `SELECT e.id, e.date, e.kind, e.amount, e.tax_amount AS tax, e.account_id, e.to_account_id, e.category_id, e.memo,
            ct.name AS contact, i.doc_type AS docType, i.number
     FROM entries e LEFT JOIN contacts ct ON ct.id = e.contact_id LEFT JOIN invoices i ON i.id = e.invoice_id
     WHERE e.date <= ? ORDER BY e.date, e.id`, p.to);
  // Split transactions: each line goes to its own category.
  const splits = new Map<number, { category_id: number; amount: number; tax_amount: number; memo: string | null }[]>();
  for (const l of all<any>(db,
    `SELECT s.entry_id, s.category_id, s.amount, s.tax_amount, s.memo FROM entry_splits s JOIN entries e ON e.id = s.entry_id
     WHERE e.date <= ? ORDER BY s.entry_id, s.sort, s.id`, p.to)) {
    (splits.get(l.entry_id) ?? splits.set(l.entry_id, []).get(l.entry_id)!).push(l);
  }
  // Multi-component provincial tax amounts stored on entries (empty for single-tax countries).
  const entryProv = new Map<number, number>();
  for (const t of all<{ entry_id: number; amt: number }>(db,
    `SELECT t.entry_id, SUM(t.claimable_amount) AS amt
     FROM entry_line_taxes t JOIN entries e ON e.id = t.entry_id
     WHERE t.agency = 'provincial' AND e.date <= ?
     GROUP BY t.entry_id`, p.to)) {
    entryProv.set(t.entry_id, t.amt);
  }
  for (const e of entries) {
    const ref = e.number ?? `T${e.id}`;
    const memo = [e.contact, e.memo].filter(Boolean).join(': ') || (e.kind === 'transfer' ? 'Transfer' : '');
    const bank = `acct:${e.account_id}`;
    if (e.kind === 'transfer') {
      push(e.date, ref, memo, `acct:${e.to_account_id}`, e.amount);
      push(e.date, ref, memo, bank, -e.amount);
    } else if (e.docType) {
      const other = e.docType === 'bill' ? 'ap' : 'ar';
      const sign = e.kind === 'income' ? 1 : -1;
      push(e.date, ref, memo || `Payment ${e.number}`, bank, sign * e.amount);
      push(e.date, ref, memo || `Payment ${e.number}`, other, -sign * e.amount);
    } else {
      // Debits positive: income credits its categories, an expense debits them.
      const sign = e.kind === 'income' ? -1 : 1;
      const lines = splits.get(e.id) ?? [{ category_id: e.category_id, amount: e.amount, tax_amount: e.tax, memo: null }];
      if (e.kind === 'income') push(e.date, ref, memo, bank, e.amount);
      for (const l of lines) {
        const m = l.memo ? [memo, l.memo].filter(Boolean).join(' · ') : memo;
        push(e.date, ref, m, cat(l.category_id), sign * (l.amount - l.tax_amount));
      }
      const provAmt = entryProv.get(e.id) ?? 0;
      push(e.date, ref, memo, 'gst', sign * (e.tax - provAmt));
      if (provAmt) push(e.date, ref, memo, 'tax:provincial', sign * provAmt);
      if (e.kind === 'expense') push(e.date, ref, memo, bank, -e.amount);
    }
  }

  const docs = all<any>(db,
    `SELECT i.id, i.doc_type AS docType, i.number, i.issue_date AS date, i.total, ct.name AS contact
     FROM invoices i JOIN contacts ct ON ct.id = i.contact_id
     WHERE i.status = 'sent' AND i.doc_type IN ('invoice', 'bill', 'credit') AND i.issue_date <= ?
     ORDER BY i.issue_date, i.id`, p.to);
  const docLines = all<any>(db,
    `SELECT l.id, l.invoice_id, l.category_id, l.net, l.tax FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
     WHERE i.status = 'sent' AND i.doc_type IN ('invoice', 'bill', 'credit') ORDER BY l.sort, l.id`);
  const docLineProv = new Map<number, number>();
  for (const t of all<{ line_id: number; amt: number }>(db,
    `SELECT t.line_id, SUM(t.claimable_amount) AS amt
     FROM doc_line_taxes t JOIN invoice_lines l ON l.id = t.line_id JOIN invoices i ON i.id = l.invoice_id
     WHERE t.agency = 'provincial' AND i.status = 'sent' AND i.doc_type IN ('invoice', 'bill', 'credit') AND i.issue_date <= ?
     GROUP BY t.line_id`, p.to)) {
    docLineProv.set(t.line_id, t.amt);
  }
  const byDoc = new Map<number, any[]>();
  for (const l of docLines) (byDoc.get(l.invoice_id) ?? byDoc.set(l.invoice_id, []).get(l.invoice_id)!).push(l);
  for (const d of docs) {
    // Invoices credit income; credit notes and bills debit it (or the expense).
    const sign = d.docType === 'invoice' ? -1 : 1;
    const control = d.docType === 'bill' ? 'ap' : 'ar';
    push(d.date, d.number, d.contact, control, -sign * d.total);
    for (const l of byDoc.get(d.id) ?? []) {
      const provAmt = docLineProv.get(l.id) ?? 0;
      push(d.date, d.number, d.contact, cat(l.category_id), sign * l.net);
      push(d.date, d.number, d.contact, 'gst', sign * (l.tax - provAmt));
      if (provAmt) push(d.date, d.number, d.contact, 'tax:provincial', sign * provAmt);
    }
  }

  for (const l of journalLinesTo(p.to)) {
    const account = l.category_id !== null ? cat(l.category_id) : l.system;
    push(l.date, l.reference || `J${l.id}`, l.memo || l.journalMemo || 'Journal entry', account, l.amount);
  }

  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { accounts: [...accounts.values()], lines: p.from ? lines.filter((l) => l.date >= p.from!) : lines };
}

const ORDER: LedgerType[] = ['asset', 'liability', 'equity', 'income', 'expense'];

/**
 * What a manual journal line can post to: every category (by its ledger
 * account) and the ledger's own accounts, but not money accounts,
 * receivables or payables (see schema v7).
 */
export function journalAccounts() {
  const { db } = getBooks();
  const { accounts, catKey } = chart();
  const cats = all<any>(db, 'SELECT id, name, kind, class, is_archived FROM categories ORDER BY name COLLATE NOCASE');
  const out: { key: string; name: string; type: LedgerType; group: string; archived: boolean }[] = [];
  for (const c of cats) {
    const a = accounts.get(catKey.get(c.id)!)!;
    // Several categories share GST and Loans; offer the shared account under each name.
    out.push({ key: `cat:${c.id}`, name: c.name, type: a.type, group: a.group, archived: !!c.is_archived });
  }
  for (const key of Object.keys(SYSTEM_ACCOUNTS) as (keyof typeof SYSTEM_ACCOUNTS)[]) {
    out.push({ key, ...SYSTEM_ACCOUNTS[key], ...(key === 'gst' ? { name: taxAccount().name } : {}), archived: false });
  }
  return out.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || a.name.localeCompare(b.name));
}

/** Balance of every account as at `asOf`. Debits and credits always total the same. */
export function trialBalance(asOf: string) {
  const { accounts, lines } = journal({ to: asOf });
  const totals = new Map<string, number>();
  for (const l of lines) totals.set(l.account, (totals.get(l.account) ?? 0) + l.amount);
  const map = new Map(accounts.map((a) => [a.key, a]));
  const rows = [...totals.entries()]
    .filter(([, v]) => v !== 0)
    .map(([key, v]) => ({ ...map.get(key)!, debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0 }))
    .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || a.name.localeCompare(b.name));
  return {
    rows,
    debit: rows.reduce((s, r) => s + r.debit, 0),
    credit: rows.reduce((s, r) => s + r.credit, 0),
  };
}

/**
 * Assets, liabilities and equity at `asOf`. Profit is split into earlier
 * years (retained) and this financial year so far.
 */
export function balanceSheet(p: { asOf: string; yearStart: string }) {
  const { accounts, lines } = journal({ to: p.asOf });
  const map = new Map(accounts.map((a) => [a.key, a]));
  const bal = new Map<string, number>();
  let retained = 0;
  let current = 0;
  for (const l of lines) {
    const a = map.get(l.account)!;
    if (a.type === 'income' || a.type === 'expense') {
      // Profit is a credit; flip so profit is positive.
      if (l.date < p.yearStart) retained -= l.amount;
      else current -= l.amount;
    } else bal.set(l.account, (bal.get(l.account) ?? 0) + l.amount);
  }
  const section = (type: LedgerType) => {
    // Assets show debit balances as positive; liabilities and equity show credits as positive.
    const sign = type === 'asset' ? 1 : -1;
    const groups = new Map<string, { name: string; key: string; amount: number }[]>();
    for (const [key, v] of bal) {
      const a = map.get(key)!;
      if (a.type !== type || v === 0) continue;
      const g = groups.get(a.group) ?? groups.set(a.group, []).get(a.group)!;
      g.push({ name: a.name, key, amount: sign * v });
    }
    return [...groups.entries()].map(([group, items]) => ({
      group,
      items: items.sort((a, b) => a.name.localeCompare(b.name)),
      total: items.reduce((s, i) => s + i.amount, 0),
    }));
  };
  const assets = section('asset');
  const liabilities = section('liability');
  const equity = section('equity');
  equity.push({
    group: 'Profit',
    items: [
      { name: 'Earlier years', key: 'retained', amount: retained },
      { name: 'This financial year', key: 'current', amount: current },
    ].filter((i) => i.amount !== 0),
    total: retained + current,
  });
  const sum = (s: { total: number }[]) => s.reduce((t, g) => t + g.total, 0);
  return {
    assets,
    liabilities,
    equity,
    totals: { assets: sum(assets), liabilities: sum(liabilities), equity: sum(equity) },
  };
}
