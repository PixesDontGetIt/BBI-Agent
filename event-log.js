import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dataDir = process.env.DATA_DIR || join(import.meta.dirname, '.data');
const file = join(dataDir, 'event-log.csv');
const header = 'case_id,timestamp,activity,category,action\r\n';
const categories = ['Быт', 'Льготы', 'Поступление', 'Обучение'];

function ensureFile() {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (!existsSync(file)) {
    try { writeFileSync(file, `\uFEFF${header}`, { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  chmodSync(file, 0o600);
}

function csvCell(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function parseRow(line) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '"' && quoted && line[index + 1] === '"') { cell += '"'; index++; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { cells.push(cell); cell = ''; }
    else cell += char;
  }
  cells.push(cell);
  return cells;
}

export function categoryForQuestion(question) {
  const text = question.toLocaleLowerCase('ru');
  if (/льгот|олимпиад|квот|инвалид|сирот|целев|бви|особ[а-яё]* прав|ветеран/u.test(text)) return 'Льготы';
  if (/общежит|жиль|прожив|столов|питани|кампус|проезд|быт/u.test(text)) return 'Быт';
  if (/обуч|учеб|заняти|расписан|сессия|практик|семестр|кафедр|преподават/u.test(text)) return 'Обучение';
  return 'Поступление';
}

export function caseIdForMessage(chatId, messageId) {
  return `CHAT-${chatId}-MSG-${messageId}`;
}

export function recordEvent(caseId, activity, category, action) {
  if (!categories.includes(category)) throw new Error('Неизвестная категория обращения.');
  ensureFile();
  const row = [caseId, new Date().toISOString(), activity, category, action].map(csvCell).join(',');
  appendFileSync(file, `${row}\r\n`, { encoding: 'utf8' });
}

export function readEvents() {
  ensureFile();
  const content = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return content.split(/\r?\n/).slice(1).filter(Boolean).map(line => {
    const [caseId, timestamp, activity, category, action] = parseRow(line);
    return { caseId, timestamp, activity, category, action };
  });
}

export function eventPage(offset = 0, limit = 100) {
  const events = readEvents();
  return { total: events.length, events: events.reverse().slice(offset, offset + limit) };
}

export function eventSummary() {
  const events = readEvents();
  const firstEvents = new Map();
  const transferred = new Set();
  for (const event of events) {
    if (event.action === 'Принят' && !firstEvents.has(event.caseId)) firstEvents.set(event.caseId, event);
    if (event.action === 'Передано поддержке') transferred.add(event.caseId);
  }
  const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const byCategory = Object.fromEntries(categories.map(category => [category, 0]));
  let lastWeek = 0;
  for (const event of firstEvents.values()) {
    if (event.category in byCategory) byCategory[event.category]++;
    if (Date.parse(event.timestamp) >= since) lastWeek++;
  }
  return { total: firstEvents.size, byCategory, lastWeek, transferred: transferred.size };
}

export function csvContents() {
  ensureFile();
  return readFileSync(file);
}
