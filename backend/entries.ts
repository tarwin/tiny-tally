// Income, expenses, transfers and the contacts they name.
import { all, getBooks, one, run } from './db';
import { empty, insertValues, join, raw, set, sql, type Sql } from './sql';
import { assertUnlocked, booksProfile, getSettings } from './settings';
import { TAX_CODE_MAP, claimableTax, isTaxCode, lineRateOr, taxCodeOr, taxFromInclusive, type TaxCode } from '../src/shared/tax';
import { abnError, defaultLineRate, tinError } from '../src/shared/countries';
import { caProvTax, caTaxWord } from '../src/shared/canada';
import { resolveTaxRate } from './usTax';

type EntryKind = 'income' | 'expense' | 'transfer';

export interface EntryInput {
  id?: number;
  /** As loaded, when editing: refuses to save over a change made since (another tab or window). */
  updatedAt?: string;
  date: string;
  kind: EntryKind;
  /** cents, > 0 */
  amount: number;
  accountId: number;
  toAccountId?: number | null;
  categoryId?: number | null;
  /**
   * Money back on the other side: income with an expense category (a supplier
   * refunded you) or an expense with an income category (you refunded a
   * customer). It takes away from that category and its tax.
   */
  refund?: boolean;
  contactId?: number | null;
  memo?: string | null;
  /** Defaults to the category's code. */
  taxCode?: TaxCode | null;
  /** GST included in amount; computed from the code when omitted. */
  taxAmount?: number | null;
  /** US sales: the sales tax rate (null = the books' own). */
  taxRateId?: number | null;
  /** India: the GST rate. */
  taxRatePpm?: number | null;
  /**
   * Spread over several categories: two lines or more, adding up to amount.
   * When given, categoryId, taxCode, taxAmount and taxRatePpm are ignored
   * (taxRateId still applies to every line). Not with refund.
   */
  splits?: SplitInput[] | null;
}

/** One category's share of a split transaction. */
export interface SplitInput {
  categoryId: number;
  /** cents, > 0, tax included */
  amount: number;
  taxCode?: TaxCode | null;
  taxAmount?: number | null;
  taxRatePpm?: number | null;
  memo?: string | null;
}

export interface EntryQuery {
  /** Register mode: rows touching this account, with a running balance. */
  accountId?: number;
  kind?: EntryKind;
  categoryId?: number;
  contactId?: number;
  from?: string;
  to?: string;
  q?: string;
  /** cents: exactly this amount */
  amount?: number;
  limit?: number;
  offset?: number;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Category classes kept off Profit & Loss, and the ones also kept off the BAS. */
export const NOT_PNL = ['tax', 'owner', 'loan', 'asset'];
export const OFF_BAS = ['tax', 'owner', 'loan'];

const SELECT_COLUMNS = raw(`
  e.id, e.date, e.kind, e.amount, e.memo,
  e.account_id AS accountId, a.name AS accountName,
  e.to_account_id AS toAccountId, ta.name AS toAccountName,
  e.category_id AS categoryId,
  -- A split transaction's categories, in order: Telephone, Internet.
  COALESCE(c.name, (SELECT group_concat(name, ', ') FROM (SELECT sc.name FROM entry_splits s JOIN categories sc ON sc.id = s.category_id
     WHERE s.entry_id = e.id ORDER BY s.sort, s.id))) AS categoryName,
  e.contact_id AS contactId, ct.name AS contactName,
  e.tax_code AS taxCode, e.tax_amount AS taxAmount, e.tax_rate_id AS taxRateId, e.tax_rate_ppm AS taxRatePpm,
  e.invoice_id AS invoiceId, inv.number AS invoiceNumber, inv.doc_type AS invoiceType,
  c.class AS categoryClass, (c.kind IS NOT NULL AND c.kind <> e.kind) AS refund, e.rec_id AS recId, e.to_rec_id AS toRecId, e.schedule_id AS scheduleId,
  (SELECT COUNT(*) FROM attachments x WHERE x.entry_id = e.id) AS attachments, e.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM entry_splits s WHERE s.entry_id = e.id) AS splitCount`);

const JOINS = raw(`
  JOIN accounts a ON a.id = e.account_id
  LEFT JOIN accounts ta ON ta.id = e.to_account_id
  LEFT JOIN categories c ON c.id = e.category_id
  LEFT JOIN contacts ct ON ct.id = e.contact_id
  LEFT JOIN invoices inv ON inv.id = e.invoice_id`);

const TABLE_COLS = {
  id: raw('e.id'), kind: raw('e.kind'), category: raw('e.category_id'), contact: raw('e.contact_id'), date: raw('e.date'),
  memo: raw('e.memo'), contactName: raw('ct.name'), categoryName: raw('c.name'), amount: raw('e.amount'),
};
// The same filters, applied to the register CTE's output columns.
const REGISTER_COLS: typeof TABLE_COLS = {
  id: raw('bal.id'), kind: raw('kind'), category: raw('categoryId'), contact: raw('contactId'), date: raw('date'),
  memo: raw('memo'), contactName: raw('contactName'), categoryName: raw('categoryName'), amount: raw('amount'),
};

/** The query's filters as a WHERE clause (nothing when there are none). */
function filters(q: EntryQuery, col = TABLE_COLS): Sql {
  const where: Sql[] = [];
  if (q.kind) where.push(sql`${col.kind} = ${q.kind}`);
  // A split transaction is in each of its lines' categories.
  if (q.categoryId) {
    where.push(sql`(${col.category} = ${q.categoryId}
      OR EXISTS (SELECT 1 FROM entry_splits s WHERE s.entry_id = ${col.id} AND s.category_id = ${q.categoryId}))`);
  }
  if (q.contactId) where.push(sql`${col.contact} = ${q.contactId}`);
  if (q.from && DATE.test(q.from)) where.push(sql`${col.date} >= ${q.from}`);
  if (q.to && DATE.test(q.to)) where.push(sql`${col.date} <= ${q.to}`);
  if (Number.isInteger(q.amount) && q.amount! > 0) where.push(sql`${col.amount} = ${q.amount}`);
  const text = q.q?.trim();
  if (text) {
    const like = '%' + text.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
    const matches = (column: Sql) => sql`${column} LIKE ${like} ESCAPE '\\'`;
    where.push(sql`(${matches(col.memo)} OR ${matches(col.contactName)} OR ${matches(col.categoryName)}
      OR EXISTS (SELECT 1 FROM entry_splits s JOIN categories sc ON sc.id = s.category_id
                 WHERE s.entry_id = ${col.id} AND (${matches(raw('s.memo'))} OR ${matches(raw('sc.name'))})))`);
  }
  return where.length ? sql`WHERE ${join(where, ' AND ')}` : empty;
}

const withRefund = (r: any) => ({ ...r, refund: !!r.refund });

export function listEntries(q: EntryQuery) {
  const { db } = getBooks();
  const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 1000);
  const offset = Math.max(Number(q.offset) || 0, 0);
  const where = filters(q, q.accountId ? REGISTER_COLS : TABLE_COLS);
  const page = sql`LIMIT ${limit} OFFSET ${offset}`;

  if (q.accountId) {
    const acct = one<{ opening_balance: number }>(db, sql`SELECT opening_balance FROM accounts WHERE id = ${q.accountId}`);
    if (!acct) throw new Error('That account no longer exists.');
    // Running balance is computed over every row in the account, before the
    // filters, so a filtered register still shows true balances.
    const base = sql`
      WITH reg AS (
        SELECT ${SELECT_COLUMNS},
          CASE
            WHEN e.to_account_id = ${q.accountId} THEN e.amount
            WHEN e.kind = 'income' THEN e.amount
            ELSE -e.amount
          END AS signed
        FROM entries e ${JOINS}
        WHERE e.account_id = ${q.accountId} OR e.to_account_id = ${q.accountId}
      ),
      bal AS (
        SELECT reg.*, ${acct.opening_balance} + SUM(signed) OVER (ORDER BY date, id ROWS UNBOUNDED PRECEDING) AS balance
        FROM reg
      )`;
    const rows = all(db, sql`${base} SELECT * FROM bal ${where} ORDER BY date DESC, id DESC ${page}`);
    const agg = one<{ total: number; inflow: number; outflow: number }>(db, sql`
      ${base} SELECT COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN signed > 0 THEN signed END), 0) AS inflow,
        COALESCE(SUM(CASE WHEN signed < 0 THEN -signed END), 0) AS outflow
      FROM bal ${where}`)!;
    return { rows: rows.map(withRefund), total: agg.total, inflow: agg.inflow, outflow: agg.outflow };
  }

  const rows = all(db, sql`
    SELECT ${SELECT_COLUMNS},
      CASE e.kind WHEN 'income' THEN e.amount WHEN 'expense' THEN -e.amount ELSE 0 END AS signed
    FROM entries e ${JOINS} ${where}
    ORDER BY e.date DESC, e.id DESC ${page}`);
  const agg = one<{ total: number; inflow: number; outflow: number }>(db, sql`
    SELECT COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN e.kind = 'income' THEN e.amount END), 0) AS inflow,
      COALESCE(SUM(CASE WHEN e.kind = 'expense' THEN e.amount END), 0) AS outflow
    FROM entries e ${JOINS} ${where}`)!;
  return { rows: rows.map(withRefund), total: agg.total, inflow: agg.inflow, outflow: agg.outflow };
}

/**
 * An account's balance at the end of each day it moved, for a chart. The first
 * point is the balance carried into the range and the last is the balance at
 * its end (or today, when the range runs on past it), so the line spans the
 * whole range. With no range, it runs from the opening date (or the earliest
 * entry, if one is older) to today or the latest entry.
 */
export function balanceHistory(q: { accountId: number; from?: string; to?: string; today: string }) {
  if (!one(getBooks().db, 'SELECT 1 FROM accounts WHERE id = ?', q.accountId)) throw new Error('That account no longer exists.');
  return balancesOver([q.accountId], q);
}

/**
 * Cash less card debt across the money accounts in use (not archived, and not
 * the ones that hold tax rather than money), the same set the dashboard adds
 * up. Transfers between them, like paying off a card, cancel out.
 */
export function cashHistory(q: { from?: string; to?: string; today: string }) {
  const ids = all<{ id: number }>(getBooks().db, 'SELECT id FROM accounts WHERE is_archived = 0 AND holds IS NULL').map((r) => r.id);
  return balancesOver(ids, q);
}

/**
 * The combined balance of some accounts, as end-of-day points (see
 * balanceHistory). Each opening balance counts from the account's opening date,
 * or its first entry if that's older, as the register counts it, so an account
 * opened partway through only adds to the line from then on.
 */
function balancesOver(ids: number[], q: { from?: string; to?: string; today: string }) {
  if (!ids.length) return [];
  const { db } = getBooks();
  const list = ids.map(Number).join(', ');
  const changes = new Map<string, number>();
  const add = (date: string, n: number) => changes.set(date, (changes.get(date) ?? 0) + n);

  for (const a of all<{ opening_balance: number; opening_date: string; first: string | null }>(db,
    `SELECT a.opening_balance, a.opening_date,
       (SELECT MIN(e.date) FROM entries e WHERE e.account_id = a.id OR e.to_account_id = a.id) AS first
     FROM accounts a WHERE a.id IN (${list})`)) {
    add(a.first && a.first < a.opening_date ? a.first : a.opening_date, a.opening_balance);
  }
  // Money out of one of these accounts, and money into one: a transfer between two of them nets to nothing.
  for (const d of all<{ date: string; change: number }>(db,
    `SELECT e.date AS date,
       SUM(CASE WHEN e.account_id IN (${list}) THEN (CASE WHEN e.kind = 'income' THEN e.amount ELSE -e.amount END) ELSE 0 END
         + CASE WHEN e.to_account_id IN (${list}) THEN e.amount ELSE 0 END) AS change
     FROM entries e WHERE e.account_id IN (${list}) OR e.to_account_id IN (${list})
     GROUP BY e.date`)) {
    add(d.date, d.change);
  }

  const dates = [...changes.keys()].sort();
  const first = dates[0];
  const from = q.from && q.from > first ? q.from : first;
  const lastKnown = dates[dates.length - 1] > q.today ? dates[dates.length - 1] : q.today;
  const to = q.to && q.to < lastKnown ? q.to : lastKnown;
  if (to < from) return [];

  let balance = 0;
  for (const d of dates) if (d < from) balance += changes.get(d)!;
  const points: { date: string; balance: number }[] = [{ date: from, balance }];
  for (const d of dates) {
    if (d < from || d > to || !changes.get(d)) continue;
    balance += changes.get(d)!;
    if (d === from) points[0].balance = balance;
    else points.push({ date: d, balance });
  }
  if (points[points.length - 1].date < to) points.push({ date: to, balance });
  return points;
}

function requireRow(table: string, id: unknown, what: string) {
  // Check before binding: tjs:sqlite doesn't treat an undefined param as NULL.
  if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error(`Choose ${what}.`);
  const row = one(getBooks().db, sql`SELECT * FROM ${raw(table)} WHERE id = ${id}`);
  if (!row) throw new Error(`Choose ${what}.`);
  return row;
}

/** For a save over a change made since the editor opened. */
export const changedSince = (what: string) =>
  `This ${what} was changed in another tab or window after you opened it. Close it and open it again to see the latest, then make your change.`;

export function saveEntry(input: EntryInput) {
  const { db } = getBooks();
  const kind = input.kind;
  if (!['income', 'expense', 'transfer'].includes(kind)) throw new Error('Unknown transaction type.');
  if (!DATE.test(String(input.date))) throw new Error('Pick a date.');
  const amount = Math.round(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter an amount greater than zero.');

  const existing = input.id ? one<any>(db, sql`SELECT * FROM entries WHERE id = ${input.id}`) : null;
  if (input.id && !existing) throw new Error('That transaction no longer exists.');
  if (existing && input.updatedAt && input.updatedAt !== existing.updated_at) throw new Error(changedSince('transaction'));
  if (existing?.invoice_id) throw new Error('This is a payment on an invoice or bill. Change it from there.');
  if (existing && (existing.rec_id || existing.to_rec_id)) {
    const same = existing.date === input.date && existing.amount === Math.round(Number(input.amount))
      && existing.account_id === input.accountId && existing.kind === input.kind
      && (existing.to_account_id ?? null) === (input.toAccountId ?? null);
    if (!same) throw new Error('This transaction is reconciled, so its date, amount and accounts are fixed. Undo the reconciliation to change them.');
  }
  assertUnlocked(input.date, existing?.date);
  const settings = getSettings();

  const account = requireRow('accounts', input.accountId, kind === 'transfer' ? 'the account the money comes from' : 'an account');
  // Archived accounts/categories stay valid on rows that already use them.
  if (account.is_archived && existing?.account_id !== account.id && existing?.to_account_id !== account.id) {
    throw new Error(`${account.name} is archived. Restore it to record new transactions.`);
  }

  let toAccountId: number | null = null;
  let categoryId: number | null = null;
  let taxCode: TaxCode | null = null;
  let taxAmount = 0;
  let taxRateId: number | null = null;
  let taxRatePpm: number | null = null;
  let lines: CategoryShare[] | null = null;
  let lineMemo: string | null = null;
  let singleTaxes: LineTaxComp[] = [];
  if (kind === 'transfer') {
    const to = requireRow('accounts', input.toAccountId, 'the account the money goes to');
    if (to.id === account.id) throw new Error('Pick two different accounts for a transfer.');
    if (to.is_archived && existing?.to_account_id !== to.id && existing?.account_id !== to.id) {
      throw new Error(`${to.name} is archived. Restore it to record new transactions.`);
    }
    toAccountId = to.id;
  } else {
    const kept = existing ? keptCategories(existing) : new Set<number>();
    const share = (line: Omit<SplitInput, 'memo'>, refund: boolean): CategoryShare => categoryShare({
      kind, line, refund, kept, date: input.date, taxRateId: input.taxRateId ?? null, previousRatePpm: existing?.tax_rate_ppm ?? null,
    });
    // One line is just a transaction on that category.
    const given = Array.isArray(input.splits) && input.splits.length ? input.splits : null;
    if (given && given.length > 1) {
      if (input.refund) throw new Error("A split transaction can't be a refund. Enter the refund on its own.");
      lines = given.map((l) => ({ ...share(l, false), memo: typeof l.memo === 'string' && l.memo.trim() ? l.memo.trim() : null }));
      const total = lines.reduce((t, l) => t + l.amount, 0);
      if (total !== amount) throw new Error("The split lines don't add up to the amount. Change a line, or the amount, so they match.");
      taxAmount = lines.reduce((t, l) => t + l.taxAmount, 0);
      if (settings.country === 'US' && kind === 'income' && lines.some((l) => l.taxCode && TAX_CODE_MAP[l.taxCode].taxable)) {
        taxRateId = resolveTaxRate(input.taxRateId ?? null).id;
      }
    } else {
      const line = given?.[0];
      const single = share(line ?? { categoryId: input.categoryId as number, amount, taxCode: input.taxCode, taxAmount: input.taxAmount, taxRatePpm: input.taxRatePpm }, !line && !!input.refund);
      if (line && single.amount !== amount) throw new Error("The split lines don't add up to the amount. Change a line, or the amount, so they match.");
      ({ categoryId, taxCode, taxAmount, taxRateId, taxRatePpm } = single);
      singleTaxes = single.lineTaxes ?? [];
      lineMemo = typeof line?.memo === 'string' && line.memo.trim() ? line.memo.trim() : null;
    }
  }

  let contactId: number | null = null;
  if (input.contactId) contactId = requireRow('contacts', input.contactId, 'a contact').id;

  const memo = typeof input.memo === 'string' && input.memo.trim() ? input.memo.trim() : lineMemo;

  // The id is kept out here: tjs:sqlite's transaction() needn't pass back what its function returns.
  let id = 0;
  const row = {
    date: input.date, kind, amount, account_id: account.id, to_account_id: toAccountId, category_id: categoryId,
    contact_id: contactId, memo, tax_code: taxCode, tax_amount: taxAmount, tax_rate_id: taxRateId, tax_rate_ppm: taxRatePpm,
  };
  db.transaction(() => {
    if (existing) {
      run(db, sql`UPDATE entries SET ${set(row)}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ${existing.id}`);
      id = existing.id;
    } else {
      id = one<{ id: number }>(db, sql`INSERT INTO entries ${insertValues(row)} RETURNING id`)!.id;
    }
    const splitIds = writeSplits(id, lines ?? []);
    run(db, 'DELETE FROM entry_line_taxes WHERE entry_id = ?', id);
    if (lines && lines.length) {
      lines.forEach((l, i) => {
        for (const comp of l.lineTaxes ?? []) {
          run(db,
            'INSERT INTO entry_line_taxes (entry_id, split_id, agency, name, rate_ppm, tax_amount, claimable_amount) VALUES (?, ?, ?, ?, ?, ?, ?)',
            id, splitIds[i] ?? null, comp.agency, comp.name, comp.ratePpm, comp.taxAmount, comp.claimableAmount);
        }
      });
    } else {
      for (const comp of singleTaxes) {
        run(db,
          'INSERT INTO entry_line_taxes (entry_id, split_id, agency, name, rate_ppm, tax_amount, claimable_amount) VALUES (?, NULL, ?, ?, ?, ?, ?)',
          id, comp.agency, comp.name, comp.ratePpm, comp.taxAmount, comp.claimableAmount);
      }
    }
  })();
  return id;
}

interface LineTaxComp {
  agency: string;
  name: string;
  ratePpm: number;
  taxAmount: number;
  claimableAmount: number;
}

/** What one category's share works out to: checked, with its tax. */
interface CategoryShare {
  categoryId: number;
  amount: number;
  taxCode: TaxCode | null;
  taxAmount: number;
  taxRateId: number | null;
  taxRatePpm: number | null;
  lineTaxes?: LineTaxComp[];
  memo?: string | null;
}

/** Categories the entry already uses, which stay usable once archived. */
function keptCategories(existing: any) {
  const ids = all<{ id: number }>(getBooks().db, sql`SELECT category_id AS id FROM entry_splits WHERE entry_id = ${existing.id}`).map((r) => r.id);
  if (existing.category_id) ids.push(existing.category_id);
  return new Set(ids);
}

function categoryShare(p: {
  kind: 'income' | 'expense';
  line: Omit<SplitInput, 'memo'>;
  refund: boolean;
  kept: Set<number>;
  date: string;
  taxRateId: number | null;
  previousRatePpm: number | null;
}): CategoryShare {
  const { kind, line, refund } = p;
  const settings = getSettings();
  const amount = Math.round(Number(line.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Give each split line an amount greater than zero.');
  const cat = requireRow('categories', line.categoryId, 'a category');
  // The category's side, which sets its tax: a refund is on the other side to the money.
  const side: 'income' | 'expense' = cat.kind;
  if (!refund && side !== kind) throw new Error(`“${cat.name}” is an ${side} category.`);
  if (refund && side === kind) {
    throw new Error(kind === 'income' ? 'Money back from a supplier goes on an expense category.' : 'Money back to a customer goes on an income category.');
  }
  if (cat.is_archived && !p.kept.has(cat.id)) throw new Error(`“${cat.name}” is archived. Restore it or pick another category.`);
  const out: CategoryShare = { categoryId: cat.id, amount, taxCode: null, taxAmount: 0, taxRateId: null, taxRatePpm: null };
  if (!settings.taxEnabled) return out;
  // Tax payments, owner's money and loans are never on the BAS.
  if (OFF_BAS.includes(cat.class)) return { ...out, taxCode: 'NTR' };
  const taxRules = booksProfile().tax;
  const code = taxCodeOr(taxRules, side, isTaxCode(line.taxCode) ? line.taxCode : cat.tax_code) ?? 'NTR';
  out.taxCode = code;
  // India, Canada and the UK: each transaction has its own rate.
  if (taxRules?.lineRates && TAX_CODE_MAP[code].taxable) out.taxRatePpm = lineRateOr(taxRules, line.taxRatePpm ?? p.previousRatePpm, defaultLineRate(settings, null, p.date)!);
  const override = line.taxAmount;
  const caProv = settings.country === 'CA' && settings.provTaxEnabled ? caProvTax(settings.homeState) : null;
  if (!TAX_CODE_MAP[code].taxable) out.taxAmount = 0;
  else if (typeof override === 'number' && Number.isFinite(override)) {
    out.taxAmount = Math.round(override);
    if (out.taxAmount < 0 || out.taxAmount > amount) throw new Error("Tax can't be more than the amount.");
  } else if (caProv) {
    const fedPpm = out.taxRatePpm ?? settings.taxRatePpm;
    const provPpm = caProv.ratePpm;
    const baseNet = Math.round((amount * 1_000_000) / (1_000_000 + fedPpm + provPpm));
    const fedRaw = Math.round((baseNet * fedPpm) / 1_000_000);
    const provRaw = amount - baseNet - fedRaw;
    const pct = cat.itc_pct ?? 100;
    const fedClaim = side === 'expense' ? claimableTax(fedRaw, pct) : fedRaw;
    const provClaim = side === 'expense' ? (caProv.claimable ? claimableTax(provRaw, pct) : 0) : provRaw;
    out.taxAmount = fedClaim + provClaim;
    out.lineTaxes = [
      { agency: 'federal', name: caTaxWord(fedPpm), ratePpm: fedPpm, taxAmount: fedRaw, claimableAmount: fedClaim },
      { agency: 'provincial', name: caProv.name, ratePpm: provPpm, taxAmount: provRaw, claimableAmount: provClaim },
    ];
  } else {
    // US sales can be at one of several rates; everything else is at the books' rate.
    const rate = settings.country === 'US' && side === 'income' ? resolveTaxRate(p.taxRateId) : { id: null, ppm: settings.taxRatePpm };
    const rawTax = taxFromInclusive(amount, code, out.taxRatePpm ?? rate.ppm);
    out.taxAmount = side === 'expense' ? claimableTax(rawTax, cat.itc_pct ?? 100) : rawTax;
  }
  if (settings.country === 'US' && side === 'income' && TAX_CODE_MAP[code].taxable) out.taxRateId = resolveTaxRate(p.taxRateId).id;
  return out;
}

/** Replaces an entry's split lines (none: it isn't split), returning the split IDs in order. */
function writeSplits(entryId: number, lines: CategoryShare[]): number[] {
  const { db } = getBooks();
  const old = all<any>(db, sql`SELECT * FROM entry_splits WHERE entry_id = ${entryId} ORDER BY sort, id`);
  const ids: number[] = [];
  // Rewrite in place where a line is still there, so the change log shows what changed rather than all new lines.
  lines.forEach((l, i) => {
    const row = {
      sort: i, category_id: l.categoryId, amount: l.amount, tax_code: l.taxCode, tax_amount: l.taxAmount,
      tax_rate_ppm: l.taxRatePpm, memo: l.memo ?? null,
    };
    if (old[i]) {
      run(db, sql`UPDATE entry_splits SET ${set(row)} WHERE id = ${old[i].id}`);
      ids.push(old[i].id);
    } else {
      const ins = one<{ id: number }>(db, sql`INSERT INTO entry_splits ${insertValues({ entry_id: entryId, ...row })} RETURNING id`)!;
      ids.push(ins.id);
    }
  });
  for (const o of old.slice(lines.length)) run(db, sql`DELETE FROM entry_splits WHERE id = ${o.id}`);
  return ids;
}

/** A split transaction's lines, in order. */
export function listSplits(entryId: number) {
  return all(getBooks().db, sql`
    SELECT s.id, s.category_id AS categoryId, c.name AS categoryName, s.amount, s.tax_code AS taxCode,
           s.tax_amount AS taxAmount, s.tax_rate_ppm AS taxRatePpm, s.memo
    FROM entry_splits s JOIN categories c ON c.id = s.category_id
    WHERE s.entry_id = ${entryId} ORDER BY s.sort, s.id`);
}

export function deleteEntry(id: number) {
  const { db } = getBooks();
  const existing = one<any>(db, sql`SELECT * FROM entries WHERE id = ${id}`);
  if (!existing) return true;
  assertUnlocked(existing.date);
  if (existing.rec_id || existing.to_rec_id) throw new Error('This transaction is reconciled. Undo the reconciliation to delete it.');
  run(db, sql`DELETE FROM entries WHERE id = ${id}`);
  return true;
}

/**
 * Income and expense totals (transfers excluded) for a date range, GST
 * exclusive. Invoice payments are spread over their invoice's categories.
 */
export function summarise({ from, to, basis }: { from: string; to: string; basis?: 'cash' | 'accrual' }) {
  const { db } = getBooks();
  if (!DATE.test(from) || !DATE.test(to)) throw new Error('Pick a date range.');
  const view = raw(basis === 'accrual' ? 'ledger_accrual' : 'ledger_cash');
  const byCategory = all(db, sql`
    SELECT COALESCE(c.id, 0) AS id, COALESCE(c.name, 'Uncategorised') AS name, l.kind,
           SUM(l.gross - l.tax) AS total, SUM(l.tax) AS tax, COUNT(*) AS count
    FROM ${view} l LEFT JOIN categories c ON c.id = l.category_id
    WHERE l.date BETWEEN ${from} AND ${to} AND COALESCE(c.class, 'pnl') = 'pnl'
    GROUP BY l.kind, c.id ORDER BY total DESC`);
  const income = byCategory.filter((r: any) => r.kind === 'income').reduce((s: number, r: any) => s + r.total, 0);
  const expense = byCategory.filter((r: any) => r.kind === 'expense').reduce((s: number, r: any) => s + r.total, 0);
  // Money in and out that isn't profit or loss: GST paid, drawings, loans, assets.
  const other = all(db, sql`
    SELECT c.id, c.name, c.class, l.kind, SUM(l.gross) AS total, COUNT(*) AS count
    FROM ${view} l JOIN categories c ON c.id = l.category_id
    WHERE l.date BETWEEN ${from} AND ${to} AND c.class <> 'pnl'
    GROUP BY c.id ORDER BY c.class, l.kind, total DESC`);
  return { income, expense, byCategory, other };
}

// ---- contacts --------------------------------------------------------------

export interface ContactInput {
  id?: number;
  kind: 'customer' | 'vendor';
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
  /** Customers: the trading name to invoice them as (null = the default). */
  tradingNameId?: number | null;
  /** US: the state they're in, for sales tax nexus ('NY'). India: the GST state code ('27'). */
  state?: string | null;
  /** ISO code when they're abroad ('US'); null is the books' own country. */
  country?: string | null;
  /** US customers: the sales tax rate their invoices start with (null = the books' own). */
  taxRateId?: number | null;
  /** US customers: why they don't pay sales tax (resale or exemption certificate number); null when they do. */
  taxExempt?: string | null;
  /** Vendors whose payments are reported: Form 1099-NEC (US, with the W-9 details) or the TPAR (Australia, with their ABN). */
  is1099?: boolean;
  legalName?: string | null;
  /** US: SSN or EIN. Australia: ABN. */
  tin?: string | null;
  /** New Zealand customers who withhold tax from what they pay you (schedular payments): the rate, ppm. */
  whtRatePpm?: number | null;
}

export { abnError, tinError };

export function listContacts() {
  return all(getBooks().db, sql`
    SELECT ct.id, ct.kind, ct.name, ct.email, ct.phone, ct.address, ct.notes, ct.is_archived AS archived,
       ct.trading_name_id AS tradingNameId, ct.state, ct.tax_rate_id AS taxRateId, ct.tax_exempt AS taxExempt,
       ct.is_1099 AS is1099, ct.legal_name AS legalName, ct.tin, ct.wht_rate_ppm AS whtRatePpm, ct.country,
       COUNT(e.id) AS uses,
       COALESCE(SUM(CASE WHEN e.kind = 'income' THEN e.amount END), 0) AS received,
       COALESCE(SUM(CASE WHEN e.kind = 'expense' THEN e.amount END), 0) AS paid,
       MAX(e.date) AS lastDate
     FROM contacts ct LEFT JOIN entries e ON e.contact_id = ct.id
     GROUP BY ct.id
     ORDER BY ct.is_archived, ct.name COLLATE NOCASE`).map((r: any) => ({ ...r, archived: !!r.archived, is1099: !!r.is1099 }));
}

const clean = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function saveContact(input: ContactInput) {
  const { db } = getBooks();
  const name = clean(input.name);
  if (!name) throw new Error('Give the contact a name.');
  if (input.kind !== 'customer' && input.kind !== 'vendor') throw new Error('Choose customer or vendor.');
  const tradingNameId = input.kind === 'customer' && typeof input.tradingNameId === 'number'
    && one(db, sql`SELECT id FROM trading_names WHERE id = ${input.tradingNameId}`) ? input.tradingNameId : null;
  const profile = booksProfile();
  const country = profile.code;
  const us = country === 'US';
  const customer = input.kind === 'customer';
  const abroadRaw = clean(input.country)?.toUpperCase() ?? null;
  if (abroadRaw && !/^[A-Z]{2}$/.test(abroadRaw)) throw new Error('Pick a country.');
  const abroad = country !== 'OTHER' && abroadRaw === country ? null : abroadRaw;
  const sub = profile.subdivisions;
  const state = sub ? clean(input.state)?.toUpperCase() ?? null : null;
  if (state && sub && !sub.check(state)) throw new Error(`Pick a ${sub.label.toLowerCase()}.`);
  const taxRateId = us && customer && typeof input.taxRateId === 'number'
    && one(db, sql`SELECT id FROM tax_rates WHERE id = ${input.taxRateId}`) ? input.taxRateId : null;
  const reports = profile.features.contractorReport !== null && !customer;
  const taxIdRule = profile.contactTaxId;
  const allowTin = !!taxIdRule && (customer ? taxIdRule.customers : taxIdRule.vendors) && !(taxIdRule.domesticOnly && abroad);
  const rawTin = allowTin ? clean(input.tin) : null;
  // Domestic contacts are validated against the country's tax ID format; foreign B2B contacts may carry any VAT/tax ID.
  if (rawTin && !abroad) {
    const problem = taxIdRule!.check(rawTin);
    if (problem) throw new Error(problem);
  }
  const formattedTin = rawTin
    ? (taxIdRule?.format && !abroad ? taxIdRule.format(rawTin) : country === 'IN' ? rawTin.replace(/\s/g, '').toUpperCase() : rawTin)
    : null;
  let wht: number | null = null;
  if (profile.features.withholding === 'client' && customer && input.whtRatePpm != null && (input.whtRatePpm as unknown) !== '') {
    wht = Math.round(Number(input.whtRatePpm));
    if (!Number.isFinite(wht) || wht < 0 || wht > 1_000_000) throw new Error('Enter the withholding rate as a percent.');
  }
  const row = {
    kind: input.kind, name, email: clean(input.email), phone: clean(input.phone), address: clean(input.address), notes: clean(input.notes),
    trading_name_id: tradingNameId, state, tax_rate_id: taxRateId, tax_exempt: us && customer ? clean(input.taxExempt) : null,
    is_1099: reports && input.is1099 ? 1 : 0, legal_name: reports ? clean(input.legalName) : null,
    tin: formattedTin, wht_rate_ppm: wht || null,
    country: abroad,
  };
  if (input.id) {
    run(db, sql`UPDATE contacts SET ${set(row)} WHERE id = ${input.id}`);
    return input.id;
  }
  return one<{ id: number }>(db, sql`INSERT INTO contacts ${insertValues(row)} RETURNING id`)!.id;
}

export function archiveContact(id: number, archived: boolean) {
  run(getBooks().db, sql`UPDATE contacts SET is_archived = ${archived ? 1 : 0} WHERE id = ${id}`);
  return true;
}
