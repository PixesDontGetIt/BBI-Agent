import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as sqlite from 'node:sqlite';

const dataDir = process.env.DATA_DIR || join(import.meta.dirname, '.data');
let connection;

export class RuleError extends Error {}

function db() {
  if (connection) return connection;
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, 'rules.sqlite');
  connection = new (sqlite.Database || sqlite.DatabaseSync)(file);
  chmodSync(file, 0o600);
  connection.exec(`
    CREATE TABLE IF NOT EXISTS agent_rules (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      prohibitions TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);
  return connection;
}

export function getRules() {
  return db().prepare('SELECT prohibitions, instructions, updated_at AS updatedAt FROM agent_rules WHERE id = 1').get() || {
    prohibitions: '', instructions: '', updatedAt: null
  };
}

export function saveRules(prohibitions, instructions) {
  if (typeof prohibitions !== 'string' || typeof instructions !== 'string' || prohibitions.length > 10000 || instructions.length > 10000) {
    throw new RuleError('Каждое поле должно содержать не более 10 000 символов.');
  }
  db().prepare(`
    INSERT INTO agent_rules (id, prohibitions, instructions) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET prohibitions = excluded.prohibitions,
      instructions = excluded.instructions,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `).run(prohibitions.trim(), instructions.trim());
  return getRules();
}
