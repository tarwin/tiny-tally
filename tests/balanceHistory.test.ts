// An account's balance over time, for the chart on its page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeBooks } from './support/books.ts';
import { getBooks, one, run } from '../backend/db.ts';
import { balanceHistory, cashHistory, saveEntry } from '../backend/entries.ts';

const cat = (name: string) => one<{ id: number }>(getBooks().db, 'SELECT id FROM categories WHERE name = ?', name)!.id;

test('balance history: carried balance, end-of-day steps, transfers, and the range ends', async () => {
  const b = await makeBooks({ country: 'NZ' });
  try {
    b.run(() => {
      const { db } = getBooks();
      const bankId = one<{ id: number }>(db, 'SELECT id FROM accounts ORDER BY id LIMIT 1')!.id;
      run(db, "UPDATE accounts SET opening_balance = 100000, opening_date = '2026-01-01' WHERE id = ?", bankId);
      run(db, "INSERT INTO accounts (name, kind, opening_balance, opening_date) VALUES ('Savings', 'bank', 0, '2026-01-01')");
      const savings = one<{ id: number }>(db, "SELECT id FROM accounts WHERE name = 'Savings'")!.id;

      saveEntry({ date: '2026-01-10', kind: 'income', amount: 50000, accountId: bankId, categoryId: cat('Sales') } as any);
      saveEntry({ date: '2026-02-05', kind: 'expense', amount: 20000, accountId: bankId, categoryId: cat('Rent') } as any);
      saveEntry({ date: '2026-02-05', kind: 'expense', amount: 5000, accountId: bankId, categoryId: cat('Rent') } as any);
      saveEntry({ date: '2026-03-01', kind: 'transfer', amount: 30000, accountId: bankId, toAccountId: savings } as any);

      // All dates: opening date to today, one point per day that moved.
      assert.deepEqual(balanceHistory({ accountId: bankId, today: '2026-03-15' }), [
        { date: '2026-01-01', balance: 100000 },
        { date: '2026-01-10', balance: 150000 },
        { date: '2026-02-05', balance: 125000 },
        { date: '2026-03-01', balance: 95000 },
        { date: '2026-03-15', balance: 95000 },
      ]);

      // February: January carried in, ends on the last day of the range.
      assert.deepEqual(balanceHistory({ accountId: bankId, from: '2026-02-01', to: '2026-02-28', today: '2026-03-15' }), [
        { date: '2026-02-01', balance: 150000 },
        { date: '2026-02-05', balance: 125000 },
        { date: '2026-02-28', balance: 125000 },
      ]);

      // A range running past today stops at today.
      assert.deepEqual(balanceHistory({ accountId: bankId, from: '2026-03-01', to: '2026-03-31', today: '2026-03-15' }), [
        { date: '2026-03-01', balance: 95000 },
        { date: '2026-03-15', balance: 95000 },
      ]);

      // The receiving side of a transfer goes up.
      assert.deepEqual(balanceHistory({ accountId: savings, today: '2026-03-01' }), [
        { date: '2026-01-01', balance: 0 },
        { date: '2026-03-01', balance: 30000 },
      ]);

      // A range wholly before the account existed has nothing to draw.
      assert.deepEqual(balanceHistory({ accountId: bankId, from: '2025-01-01', to: '2025-12-31', today: '2026-03-15' }), []);
    });
  } finally {
    b.close();
  }
});

test('cash history: cash less card debt, transfers between them cancel, archived accounts left out', async () => {
  const b = await makeBooks({ country: 'NZ' });
  try {
    b.run(() => {
      const { db } = getBooks();
      const bankId = one<{ id: number }>(db, 'SELECT id FROM accounts ORDER BY id LIMIT 1')!.id;
      // Only the bank, so the set is known whatever the seed adds.
      run(db, 'UPDATE accounts SET is_archived = 1 WHERE id != ?', bankId);
      run(db, "UPDATE accounts SET opening_balance = 100000, opening_date = '2026-01-01' WHERE id = ?", bankId);
      const add = (name: string, kind: string, opening: number, date: string) =>
        one<{ id: number }>(db,
          'INSERT INTO accounts (name, kind, opening_balance, opening_date) VALUES (?, ?, ?, ?) RETURNING id',
          name, kind, opening, date)!.id;
      const card = add('Visa', 'credit_card', -20000, '2026-01-01');
      const savings = add('Savings', 'bank', 50000, '2026-03-01'); // opened partway through
      const old = add('Old account', 'bank', 999900, '2026-01-01');

      saveEntry({ date: '2026-01-10', kind: 'expense', amount: 3000, accountId: card, categoryId: cat('Rent') } as any);
      saveEntry({ date: '2026-02-01', kind: 'transfer', amount: 23000, accountId: bankId, toAccountId: card } as any);
      saveEntry({ date: '2026-02-15', kind: 'income', amount: 40000, accountId: bankId, categoryId: cat('Sales') } as any);
      saveEntry({ date: '2026-03-10', kind: 'transfer', amount: 10000, accountId: bankId, toAccountId: savings } as any);
      saveEntry({ date: '2026-03-12', kind: 'income', amount: 777700, accountId: old, categoryId: cat('Sales') } as any);
      run(db, 'UPDATE accounts SET is_archived = 1 WHERE id = ?', old);

      assert.deepEqual(cashHistory({ today: '2026-03-31' }), [
        { date: '2026-01-01', balance: 80000 }, // 1,000 in the bank less 200 owed
        { date: '2026-01-10', balance: 77000 },
        // 1 Feb: paying off the card moves nothing.
        { date: '2026-02-15', balance: 117000 },
        { date: '2026-03-01', balance: 167000 }, // savings opens with 500
        // 10 Mar: bank to savings moves nothing; 12 Mar is in an archived account.
        { date: '2026-03-31', balance: 167000 },
      ]);

      assert.deepEqual(cashHistory({ from: '2026-02-01', to: '2026-02-28', today: '2026-03-31' }), [
        { date: '2026-02-01', balance: 77000 },
        { date: '2026-02-15', balance: 117000 },
        { date: '2026-02-28', balance: 117000 },
      ]);
    });
  } finally {
    b.close();
  }
});
