import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'tjs:sqlite';
import { backupDue, backupName, latestBackupStamp } from '../src/shared/backups.ts';
import { closeBooks, openBooks } from '../backend/db.ts';
import { migrations } from '../backend/schema.ts';

test('finds the newest backup of these books and nothing else', () => {
  const names = [
    backupName('Shop', '2026-01-02 09-00-00', 'tally'),
    backupName('Shop', '2026-03-01 09-00-00', 'tally'),
    backupName('Shop', '2026-02-01 09-00-00', 'tally'),
    backupName('Shop Two', '2026-12-01 09-00-00', 'tally'),
    'Shop 2026-12-01 09-00-00.txt',
    'Shop notes.tally',
    'Shop.tally',
  ];
  assert.equal(latestBackupStamp(names, 'Shop', 'tally'), '2026-03-01 09-00-00');
  assert.equal(latestBackupStamp(['Shop notes.tally'], 'Shop', 'tally'), null);
});

test('a backup falls due by calendar days', () => {
  const at = (d: string) => `${d} 23-59-00`;
  assert.equal(backupDue('off', null, at('2026-03-01')), false);
  assert.equal(backupDue('day', null, at('2026-03-01')), true);
  assert.equal(backupDue('day', '2026-03-01 08-00-00', at('2026-03-01')), false);
  assert.equal(backupDue('day', '2026-02-28 23-59-00', '2026-03-01 00-01-00'), true);
  assert.equal(backupDue('week', '2026-03-01 08-00-00', at('2026-03-07')), false);
  assert.equal(backupDue('week', '2026-03-01 08-00-00', at('2026-03-08')), true);
  assert.equal(backupDue('month', '2026-03-01 08-00-00', at('2026-03-30')), false);
  assert.equal(backupDue('month', '2026-03-01 08-00-00', at('2026-03-31')), true);
});

test('opening an older schema version takes a pre-migration backup before upgrading', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-migbak-'));
  const backupDir = join(dir, 'backups');
  const file = join(dir, 'OldBooks.tally');
  // Create a v28 database with a real UK VAT Payment category to test pre-migration backup & upgrade.
  const olderVersion = 28;
  const db = new Database(file);
  db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)');
  for (let i = 0; i < olderVersion; i++) db.exec(migrations[i]);
  db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(String(olderVersion));
  db.prepare("INSERT INTO meta (key, value) VALUES ('books_name', 'Old Books')").run();
  db.prepare("INSERT INTO categories (name, kind, class) VALUES ('VAT Payment', 'expense', 'tax')").run();
  db.close();

  await openBooks('migbak-test', { path: file, internal: false, migrationBackupDir: backupDir });
  closeBooks('migbak-test');

  const files = readdirSync(backupDir);
  assert.equal(files.length, 1);
  assert.match(files[0], new RegExp(`^OldBooks\\.v${olderVersion}-.*\\.tally\\.bak$`));
  // The backup preserves the pre-migration schema version, while the live file upgraded.
  const bak = new Database(join(backupDir, files[0]), { readOnly: true });
  assert.equal((bak.prepare("SELECT value FROM meta WHERE key = 'schema_version'").all() as any[])[0].value, String(olderVersion));
  bak.close();
  const upgraded = new Database(file, { readOnly: true });
  assert.equal((upgraded.prepare("SELECT value FROM meta WHERE key = 'schema_version'").all() as any[])[0].value, String(migrations.length));
  assert.equal((upgraded.prepare("SELECT report_line FROM categories WHERE name = 'VAT Payment'").all() as any[])[0].report_line, 'indirect-tax-settlement');
  upgraded.close();
});
