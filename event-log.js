import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const dataDirectory = process.env.DATA_DIR || join(import.meta.dirname, '.data');
const logFile = join(dataDirectory, 'event-log.csv');
const hashChainScript = join(import.meta.dirname, 'hash-chain.py');
const hashCheckScript = join(import.meta.dirname, 'hash-check.py');
const pythonEnvironment = { ...process.env, DATA_DIR: resolve(dataDirectory) };
const csvHeader = 'case_id,timestamp,activity,category,action\r\n';
const categories = ['Быт', 'Льготы', 'Поступление', 'Обучение'];

function ensureLogFile() {
  // BOM помогает табличным редакторам открыть CSV в UTF-8; права 0600
  // ограничивают доступ к журналу на локальном компьютере.
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  if (!existsSync(logFile)) {
    try {
      writeFileSync(logFile, `\uFEFF${csvHeader}`, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  chmodSync(logFile, 0o600);
}

function csvCell(value) {
  const text = String(value);
  // Кавычки и переносы строк экранируем по правилам CSV.
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function parseCsvRow(line) {
  // Поля могут содержать запятые и удвоенные кавычки. Читаем их посимвольно,
  // чтобы вернуть те же пять столбцов, которые записал recordEvent.
  const cells = [];
  let currentCell = '';
  let insideQuotes = false;

  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (character === '"' && insideQuotes && line[index + 1] === '"') {
      currentCell += '"';
      index++;
    } else if (character === '"') {
      insideQuotes = !insideQuotes;
    } else if (character === ',' && !insideQuotes) {
      cells.push(currentCell);
      currentCell = '';
    } else {
      currentCell += character;
    }
  }
  cells.push(currentCell);
  return cells;
}

export function categoryForQuestion(question) {
  // Категорию вычисляем по тексту вопроса, чтобы каждый event одного обращения
  // имел одинаковую категорию. Если ключевых слов нет, это «Поступление».
  const text = question.toLocaleLowerCase('ru');
  if (/льгот|олимпиад|квот|инвалид|сирот|целев|бви|особ[а-яё]* прав|ветеран/u.test(text)) return 'Льготы';
  if (/общежит|жиль|прожив|столов|питани|кампус|проезд|быт/u.test(text)) return 'Быт';
  if (/обуч|учеб|заняти|расписан|сессия|практик|семестр|кафедр|преподават/u.test(text)) return 'Обучение';
  return 'Поступление';
}

export function caseIdForMessage(chatId, messageId) {
  // ID сообщения отличает несколько обращений внутри одного чата.
  return `CHAT-${chatId}-MSG-${messageId}`;
}

export function recordEvent(caseId, activity, category, action) {
  if (!categories.includes(category)) throw new Error('Неизвестная категория обращения.');
  ensureLogFile();
  const row = [caseId, new Date().toISOString(), activity, category, action].map(csvCell).join(',');
  const previousContents = readFileSync(logFile);
  appendFileSync(logFile, `${row}\r\n`, { encoding: 'utf8' });
  try {
    // Скрипт хэширует последнюю строку. Синхронный запуск не даёт следующему
    // событию записаться раньше, чем завершится обновление цепочки.
    execFileSync('python3', [hashChainScript], {
      cwd: import.meta.dirname,
      env: pythonEnvironment,
      timeout: 10_000
    });
  } catch (error) {
    // Если Python не запустился или не смог обновить файл, сохраняем прежний
    // журнал без добавленной строки, чтобы не оставить его наполовину записанным.
    writeFileSync(logFile, previousContents);
    throw error;
  }
}

export function checkEventLogIntegrity() {
  ensureLogFile();
  const result = execFileSync('python3', [hashCheckScript], {
    cwd: import.meta.dirname,
    env: pythonEnvironment,
    timeout: 10_000,
    encoding: 'utf8'
  }).trim();

  if (result === 'True') return true;
  if (result === 'False') return false;
  throw new Error('Скрипт проверки вернул неизвестный результат.');
}

export function readEvents() {
  // Первая строка — заголовок, последняя пустая строка после CRLF не событие.
  ensureLogFile();
  const content = readFileSync(logFile, 'utf8').replace(/^\uFEFF/, '');
  return content.split(/\r?\n/).slice(1).filter(Boolean).map(line => {
    const [caseId, timestamp, activity, category, action] = parseCsvRow(line);
    // Скрипт добавляет два столбца после action; для интерфейса они не нужны.
    return { caseId, timestamp, activity, category, action };
  });
}

export function eventPage(offset = 0, limit = 100) {
  // В интерфейсе новые события показываются первыми и подгружаются порциями.
  const events = readEvents();
  return { total: events.length, events: events.reverse().slice(offset, offset + limit) };
}

export function eventSummary() {
  // Считаем обращения по событию «Принят», а не по числу всех событий:
  // на один вопрос могут приходиться ответ, передача и ручной ответ.
  const events = readEvents();
  const firstEventsByCase = new Map();
  const transferredCases = new Set();
  for (const event of events) {
    if (event.action === 'Принят' && !firstEventsByCase.has(event.caseId)) {
      firstEventsByCase.set(event.caseId, event);
    }
    if (event.action === 'Передано поддержке') transferredCases.add(event.caseId);
  }

  const weekStart = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const byCategory = Object.fromEntries(categories.map(category => [category, 0]));
  let lastWeek = 0;
  for (const event of firstEventsByCase.values()) {
    if (event.category in byCategory) byCategory[event.category]++;
    if (Date.parse(event.timestamp) >= weekStart) lastWeek++;
  }
  return { total: firstEventsByCase.size, byCategory, lastWeek, transferred: transferredCases.size };
}

export function csvContents() {
  ensureLogFile();
  return readFileSync(logFile);
}
