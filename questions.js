import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as sqlite from 'node:sqlite';

const dataDirectory = process.env.DATA_DIR || join(import.meta.dirname, '.data');
let database;

export class QuestionError extends Error {}

function getDatabase() {
  // База создаётся при первом обращении; отдельная таблица хранит примеры
  // желаемой формы ответа, которые не считаются источниками фактов.
  if (database) return database;
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const databaseFile = join(dataDirectory, 'questions.sqlite');
  database = new (sqlite.Database || sqlite.DatabaseSync)(databaseFile);
  chmodSync(databaseFile, 0o600);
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
  // Вопросы с разным регистром, пробелами и конечной пунктуацией считаются одинаковыми.
  return question.trim().toLocaleLowerCase('ru').replace(/[?!.…。？]+$/u, '').replace(/\s+/g, ' ');
}

export function listQuestions() {
  return getDatabase().prepare('SELECT id, question, answer, created_at AS createdAt FROM question_answers ORDER BY id DESC').all();
}

export function addQuestion(question, answer) {
  // Уникальность проверяем по нормализованному тексту вопроса.
  if (typeof question !== 'string' || typeof answer !== 'string' || !question.trim() || !answer.trim() || question.length > 500 || answer.length > 5000) {
    throw new QuestionError('Заполните вопрос (до 500 символов) и ответ (до 5000 символов).');
  }
  const trimmedQuestion = question.trim();
  const trimmedAnswer = answer.trim();
  const normalizedKey = questionKey(trimmedQuestion);
  if (getDatabase().prepare('SELECT id FROM question_answers WHERE question_key = ?').get(normalizedKey)) {
    throw new QuestionError('Такой вопрос уже есть в базе.');
  }

  const result = getDatabase().prepare('INSERT INTO question_answers (question, answer, question_key) VALUES (?, ?, ?)')
    .run(trimmedQuestion, trimmedAnswer, normalizedKey);
  return getDatabase().prepare('SELECT id, question, answer, created_at AS createdAt FROM question_answers WHERE id = ?')
    .get(result.lastInsertRowid);
}

export function deleteQuestion(id) {
  if (!/^\d+$/.test(id)) throw new QuestionError('Запись не найдена.');
  const result = getDatabase().prepare('DELETE FROM question_answers WHERE id = ?').run(Number(id));
  if (!result.changes) throw new QuestionError('Запись не найдена.');
}

export function styleExamples(question) {
  // Сравниваем основы слов текущего вопроса с сохранёнными примерами.
  // При одинаковом балле сохраняется порядок базы: сначала новые записи.
  const questionStems = new Set(
    (question.toLocaleLowerCase('ru').match(/[\p{L}\p{N}]{4,}/gu) || []).map(word => word.slice(0, 5))
  );

  // Примеры влияют только на форму ответа; факты берутся из документов.
  return listQuestions()
    .map(example => ({
      question: example.question,
      answer: example.answer,
      score: [...questionStems].filter(stem => example.question.toLocaleLowerCase('ru').includes(stem)).length
    }))
    .sort((first, second) => second.score - first.score)
    .slice(0, 3)
    .map(({ question, answer }) => ({ question, answer }));
}
