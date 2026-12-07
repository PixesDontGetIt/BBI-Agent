import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as sqlite from 'node:sqlite';

const dataDirectory = process.env.DATA_DIR || join(import.meta.dirname, '.data');
let database;

export class HandoffError extends Error {}

function getDatabase() {
  // Соединение открывается при первом обращении к чату и затем переиспользуется.
  // Состояние bot означает автоответ, pending — ожидание человека, answered — его ответ.
  if (database) return database;
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const databaseFile = join(dataDirectory, 'handoffs.sqlite');
  database = new (sqlite.Database || sqlite.DatabaseSync)(databaseFile);
  chmodSync(databaseFile, 0o600);
  database.exec(`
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
  return database;
}

export function findChatBySession(token) {
  // Токен cookie нужен только для поиска своего чата; наружу его не возвращаем.
  return getDatabase().prepare('SELECT id, state, reason FROM chats WHERE session_token = ?').get(token);
}

export function createChat(token) {
  const result = getDatabase().prepare('INSERT INTO chats (session_token) VALUES (?)').run(token);
  return { id: Number(result.lastInsertRowid), state: 'bot', reason: null };
}

export function addChatMessage(chatId, sender, text, sources = []) {
  // Источники сохраняются вместе с сообщением ИИ; у посетителя и администратора это [].
  const result = getDatabase().prepare('INSERT INTO chat_messages (chat_id, sender, text, sources) VALUES (?, ?, ?, ?)')
    .run(chatId, sender, text, JSON.stringify(sources));
  getDatabase().prepare("UPDATE chats SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
    .run(chatId);
  return Number(result.lastInsertRowid);
}

export function chatMessages(chatId) {
  return getDatabase().prepare('SELECT id, sender, text, sources, created_at AS createdAt FROM chat_messages WHERE chat_id = ? ORDER BY id')
    .all(chatId)
    .map(message => ({ ...message, sources: JSON.parse(message.sources) }));
}

export function chatSnapshot(chatId) {
  // Полная история удобна для первого открытия чата и периодического обновления.
  const chat = getDatabase().prepare('SELECT id, state, reason FROM chats WHERE id = ?').get(chatId);
  if (!chat) throw new HandoffError('Чат не найден.');
  return { ...chat, messages: chatMessages(chatId) };
}

export function transferChat(chatId, reason) {
  // Первую передачу сопровождаем служебным сообщением для посетителя.
  getDatabase().prepare("UPDATE chats SET state = 'pending', reason = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
    .run(reason, chatId);
  addChatMessage(chatId, 'assistant', 'Передали ваш вопрос специалисту. Ответ появится в этом чате.');
}

export function awaitSpecialist(chatId) {
  // Повторный вопрос в переданном чате снова требует ответа, но не дублирует
  // сообщение «Передали ваш вопрос специалисту».
  getDatabase().prepare("UPDATE chats SET state = 'pending', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
    .run(chatId);
}

export function listHandoffs() {
  // Список похож на мессенджер: последнее сообщение для превью берём только
  // от посетителя или администратора; служебные сообщения ИИ пропускаем.
  // Сначала показываем чаты, ожидающие ручного ответа.
  return getDatabase().prepare(`
    SELECT c.id, c.state, c.reason, c.updated_at AS updatedAt,
      (SELECT m.text FROM chat_messages m WHERE m.chat_id = c.id AND m.sender IN ('user', 'admin') ORDER BY m.id DESC LIMIT 1) AS lastMessage,
      (SELECT m.sender FROM chat_messages m WHERE m.chat_id = c.id AND m.sender IN ('user', 'admin') ORDER BY m.id DESC LIMIT 1) AS lastSender
    FROM chats c WHERE c.state != 'bot'
    ORDER BY CASE c.state WHEN 'pending' THEN 0 ELSE 1 END, c.updated_at DESC, c.id DESC
  `).all();
}

export function handoffDetail(id) {
  // Администратор видит здесь только чаты, уже переданные специалисту.
  if (!/^\d+$/.test(String(id))) throw new HandoffError('Чат не найден.');
  const chat = getDatabase().prepare("SELECT id, state, reason FROM chats WHERE id = ? AND state != 'bot'")
    .get(Number(id));
  if (!chat) throw new HandoffError('Чат не найден.');
  return { ...chat, messages: chatMessages(chat.id) };
}

export function replyToHandoff(id, text) {
  // После отправки ответа чат остаётся в списке, но меняет состояние на answered.
  if (typeof text !== 'string' || !text.trim() || text.length > 4000) throw new HandoffError('Введите ответ длиной до 4000 символов.');
  const chat = handoffDetail(id);
  addChatMessage(chat.id, 'admin', text.trim());
  getDatabase().prepare("UPDATE chats SET state = 'answered', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
    .run(chat.id);
  return handoffDetail(id);
}
