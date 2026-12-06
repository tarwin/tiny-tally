// The search box in the top bar: a few of each kind of thing that matches.
// Pages and actions are matched in the page; this covers what's in the books.
import { all, getBooks } from './db';
import { listEntries } from './entries';
import { getSettings } from './settings';
import { currencyDigits } from '../src/shared/currency';

const EACH = 6;

/** '1,234.50', '$1234.5', '¥1500', '1234' → minor units of the books' currency, or null if it isn't an amount. */
export function amountOf(text: string, digits: number) {
  const s = text.replace(/^[A-Z]{0,3}[$€£¥₹]|[\s,]/giu, '');
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const frac = m[2] ?? '';
  // Finer than the currency allows ('1500.5' in yen) isn't an amount in these books.
  if (/[1-9]/.test(frac.slice(digits))) return null;
  const minor = Number(m[1]) * 10 ** digits + Number(frac.slice(0, digits).padEnd(digits, '0') || 0);
  return minor > 0 ? minor : null;
}

export function search(query: string) {
  const text = String(query ?? '').trim();
  if (!text) return { entries: [], documents: [], contacts: [], accounts: [], categories: [] };
  const { db } = getBooks();
  const like = '%' + text.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
  const amount = amountOf(text, currencyDigits(getSettings().currency));

  // Typing an amount finds that amount; anything else searches the words.
  const byAmount = amount ? listEntries({ amount, limit: EACH }).rows : [];
  const byText = listEntries({ q: text, limit: EACH }).rows;
  const seen = new Set<number>();
  const entries = [...byAmount, ...byText].filter((e: any) => !seen.has(e.id) && seen.add(e.id)).slice(0, EACH);

  const documents = all(db,
    `SELECT i.id, i.number, i.doc_type AS docType, i.issue_date AS date, i.status, i.total, ct.name AS contactName
     FROM invoices i JOIN contacts ct ON ct.id = i.contact_id
     WHERE i.number LIKE ?1 ESCAPE '\\' OR ct.name LIKE ?1 ESCAPE '\\' OR i.reference LIKE ?1 ESCAPE '\\' OR i.total = ?2
     ORDER BY i.issue_date DESC, i.id DESC LIMIT ${EACH}`, like, amount ?? -1);

  const contacts = all(db,
    `SELECT id, kind, name, email FROM contacts
     WHERE is_archived = 0 AND (name LIKE ?1 ESCAPE '\\' OR email LIKE ?1 ESCAPE '\\')
     ORDER BY name COLLATE NOCASE LIMIT ${EACH}`, like);

  const accounts = all(db,
    `SELECT id, name, kind FROM accounts WHERE is_archived = 0 AND name LIKE ? ESCAPE '\\'
     ORDER BY sort, name COLLATE NOCASE LIMIT ${EACH}`, like);

  const categories = all(db,
    `SELECT id, name, kind FROM categories WHERE is_archived = 0 AND name LIKE ? ESCAPE '\\'
     ORDER BY name COLLATE NOCASE LIMIT ${EACH}`, like);

  return { entries, documents, contacts, accounts, categories };
}
