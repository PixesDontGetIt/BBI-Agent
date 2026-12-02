import { mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import * as sqlite from 'node:sqlite';

const dataDir = process.env.DATA_DIR || join(import.meta.dirname, '.data');
let database;

export class QuestionError extends Error {}

function db() {
  if (database) return database;
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const path = join(dataDir, 'questions.sqlite');
  database = new (sqlite.Database || sqlite.DatabaseSync)(path);
  chmodSync(path, 0o600);
  database.exec(`
    CREATE TABLE IF NOT EXISTS question_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      question_key TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);
  return database;
}

function questionKey(question) {
  return question.trim().toLocaleLowerCase('ru').replace(/[?!.…。？]+$/u, '').replace(/\s+/g, ' ');
}

export function listQuestions() {
  return db().prepare('SELECT id, question, answer, created_at AS createdAt FROM question_answers ORDER BY id DESC').all();
}

export function addQuestion(question, answer) {
  if (typeof question !== 'string' || typeof answer !== 'string' || !question.trim() || !answer.trim() || question.length > 500 || answer.length > 5000) {
    throw new QuestionError('Заполните вопрос (до 500 символов) и ответ (до 5000 символов).');
  }
  const cleanQuestion = question.trim();
  const cleanAnswer = answer.trim();
  const key = questionKey(cleanQuestion);
  if (db().prepare('SELECT id FROM question_answers WHERE question_key = ?').get(key)) throw new QuestionError('Такой вопрос уже есть в базе.');
  const result = db().prepare('INSERT INTO question_answers (question, answer, question_key) VALUES (?, ?, ?)').run(cleanQuestion, cleanAnswer, key);
  return db().prepare('SELECT id, question, answer, created_at AS createdAt FROM question_answers WHERE id = ?').get(result.lastInsertRowid);
}

export function deleteQuestion(id) {
  if (!/^\d+$/.test(id)) throw new QuestionError('Запись не найдена.');
  const result = db().prepare('DELETE FROM question_answers WHERE id = ?').run(Number(id));
  if (!result.changes) throw new QuestionError('Запись не найдена.');
}

export function styleExamples(question) {
  const words = new Set((question.toLocaleLowerCase('ru').match(/[\p{L}\p{N}]{4,}/gu) || []).map(word => word.slice(0, 5)));
  return listQuestions().map(item => ({
    question: item.question,
    answer: item.answer,
    score: [...words].filter(word => item.question.toLocaleLowerCase('ru').includes(word)).length
  })).sort((a, b) => b.score - a.score).slice(0, 3).map(({ question, answer }) => ({ question, answer }));
}
