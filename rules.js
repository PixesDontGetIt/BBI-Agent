import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as sqlite from 'node:sqlite';

const dataDirectory = process.env.DATA_DIR || join(import.meta.dirname, '.data');
let database;

export class RuleError extends Error {}

function getDatabase() {
  // Правила представлены одной строкой с id=1: вкладка редактирует общие
  // указания агента, а не создаёт отдельный набор для каждого чата.
  if (database) return database;
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const databaseFile = join(dataDirectory, 'rules.sqlite');
  database = new (sqlite.Database || sqlite.DatabaseSync)(databaseFile);
  chmodSync(databaseFile, 0o600);
  database.exec(`
    CREATE TABLE IF NOT EXISTS agent_rules (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      prohibitions TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);
  return database;
}

export function getRules() {
  // До первого сохранения показываем пустые поля в админ-панели.
  return getDatabase().prepare('SELECT prohibitions, instructions, updated_at AS updatedAt FROM agent_rules WHERE id = 1').get() || {
    prohibitions: '', instructions: '', updatedAt: null
  };
}

export function saveRules(prohibitions, instructions) {
  // UPSERT создаёт строку один раз и обновляет её при следующих сохранениях.
  if (typeof prohibitions !== 'string' || typeof instructions !== 'string' || prohibitions.length > 10000 || instructions.length > 10000) {
    throw new RuleError('Каждое поле должно содержать не более 10 000 символов.');
  }
  getDatabase().prepare(`
    INSERT INTO agent_rules (id, prohibitions, instructions) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET prohibitions = excluded.prohibitions,
      instructions = excluded.instructions,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `).run(prohibitions.trim(), instructions.trim());
  return getRules();
}
