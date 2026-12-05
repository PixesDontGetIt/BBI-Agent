import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as sqlite from 'node:sqlite';

const dataDir = process.env.DATA_DIR || join(import.meta.dirname, '.data');
let connection;

export class HandoffError extends Error {}

function db() {
  if (connection) return connection;
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, 'handoffs.sqlite');
  connection = new (sqlite.Database || sqlite.DatabaseSync)(file);
  chmodSync(file, 0o600);
  connection.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS chats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_token TEXT NOT NULL UNIQUE,
      state TEXT NOT NULL DEFAULT 'bot' CHECK (state IN ('bot', 'pending', 'answered')),
      reason TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id INTEGER NOT NULL REFERENCES chats(id),
      sender TEXT NOT NULL CHECK (sender IN ('user', 'assistant', 'admin')),
      text TEXT NOT NULL,
      sources TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX IF NOT EXISTS chat_messages_chat_id ON chat_messages(chat_id, id);
  `);
  return connection;
}

export function findChatBySession(token) {
  return db().prepare('SELECT id, state, reason FROM chats WHERE session_token = ?').get(token);
}

export function createChat(token) {
  const result = db().prepare('INSERT INTO chats (session_token) VALUES (?)').run(token);
  return { id: Number(result.lastInsertRowid), state: 'bot', reason: null };
}

export function addChatMessage(chatId, sender, text, sources = []) {
  const result = db().prepare('INSERT INTO chat_messages (chat_id, sender, text, sources) VALUES (?, ?, ?, ?)').run(chatId, sender, text, JSON.stringify(sources));
  db().prepare("UPDATE chats SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(chatId);
  return Number(result.lastInsertRowid);
}

export function chatMessages(chatId) {
  return db().prepare('SELECT id, sender, text, sources, created_at AS createdAt FROM chat_messages WHERE chat_id = ? ORDER BY id').all(chatId)
    .map(message => ({ ...message, sources: JSON.parse(message.sources) }));
}

export function chatSnapshot(chatId) {
  const chat = db().prepare('SELECT id, state, reason FROM chats WHERE id = ?').get(chatId);
  if (!chat) throw new HandoffError('Чат не найден.');
  return { ...chat, messages: chatMessages(chatId) };
}

export function transferChat(chatId, reason) {
  db().prepare("UPDATE chats SET state = 'pending', reason = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(reason, chatId);
  addChatMessage(chatId, 'assistant', 'Передали ваш вопрос специалисту. Ответ появится в этом чате.');
}

export function awaitSpecialist(chatId) {
  db().prepare("UPDATE chats SET state = 'pending', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(chatId);
}

export function listHandoffs() {
  return db().prepare(`
    SELECT c.id, c.state, c.reason, c.updated_at AS updatedAt,
      (SELECT m.text FROM chat_messages m WHERE m.chat_id = c.id AND m.sender IN ('user', 'admin') ORDER BY m.id DESC LIMIT 1) AS lastMessage,
      (SELECT m.sender FROM chat_messages m WHERE m.chat_id = c.id AND m.sender IN ('user', 'admin') ORDER BY m.id DESC LIMIT 1) AS lastSender
    FROM chats c WHERE c.state != 'bot'
    ORDER BY CASE c.state WHEN 'pending' THEN 0 ELSE 1 END, c.updated_at DESC, c.id DESC
  `).all();
}

export function handoffDetail(id) {
  if (!/^\d+$/.test(String(id))) throw new HandoffError('Чат не найден.');
  const chat = db().prepare("SELECT id, state, reason FROM chats WHERE id = ? AND state != 'bot'").get(Number(id));
  if (!chat) throw new HandoffError('Чат не найден.');
  return { ...chat, messages: chatMessages(chat.id) };
}

export function replyToHandoff(id, text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 4000) throw new HandoffError('Введите ответ длиной до 4000 символов.');
  const chat = handoffDetail(id);
  addChatMessage(chat.id, 'admin', text.trim());
  db().prepare("UPDATE chats SET state = 'answered', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").run(chat.id);
  return handoffDetail(id);
}
