import { execFile as execFileCallback } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const directory = join(process.env.DATA_DIR || join(import.meta.dirname, '.data'), 'documents');
const plainText = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.xml', '.log']);
const officeText = new Set(['.doc', '.docx', '.odt', '.rtf', '.html', '.htm']);
const allowed = new Set([...plainText, ...officeText, '.pdf']);
const maxFileSize = 10 * 1024 * 1024;
const maxTextLength = 1_500_000;
const noAnswer = 'В загруженных документах нет достаточной информации для ответа на этот вопрос.';

export { noAnswer };

export class DocumentError extends Error {}

function normalizeText(text) {
  return text.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
}

async function extractText(buffer, extension) {
  if (plainText.has(extension)) {
    if (buffer.includes(0)) throw new DocumentError('Файл не похож на текстовый документ.');
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch { return new TextDecoder('windows-1251').decode(buffer); }
  }
  const temporary = await mkdtemp(join(tmpdir(), 'admissions-doc-'));
  try {
    const source = join(temporary, `source${extension}`);
    await writeFile(source, buffer, { mode: 0o600 });
    if (extension === '.pdf') {
      const { stdout } = await execFile('pdftotext', ['-layout', '-enc', 'UTF-8', source, '-'], { timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
      return stdout;
    }
    await execFile('libreoffice', [
      `-env:UserInstallation=${pathToFileURL(join(temporary, 'profile')).href}`,
      '--headless', '--convert-to', 'txt:Text (encoded):UTF8', '--outdir', temporary, source
    ], { timeout: 45000, maxBuffer: 1024 * 1024 });
    return await readFile(join(temporary, 'source.txt'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' && error.path === 'pdftotext') throw new DocumentError('Для PDF требуется установить pdftotext.');
    if (error.code === 'ENOENT' && error.path === 'libreoffice') throw new DocumentError('Для DOC, DOCX, ODT, RTF и HTML требуется LibreOffice.');
    throw new DocumentError('Не удалось прочитать документ. Проверьте, что файл содержит текст и не повреждён.');
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function readUpload(req) {
  const length = Number(req.headers['content-length']);
  if (Number.isFinite(length) && length > maxFileSize) throw new DocumentError('Размер файла не должен превышать 10 МБ.');
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > maxFileSize) throw new DocumentError('Размер файла не должен превышать 10 МБ.');
    parts.push(part);
  }
  if (!size) throw new DocumentError('Выберите непустой файл.');
  return Buffer.concat(parts);
}

export async function addDocument(encodedName, buffer) {
  let name;
  try { name = decodeURIComponent(encodedName || ''); }
  catch { throw new DocumentError('Некорректное имя файла.'); }
  name = basename(name.replaceAll('\\', '/')).trim();
  if (!name || name.length > 180 || /[\u0000-\u001f]/.test(name)) throw new DocumentError('Некорректное имя файла.');
  const extension = extname(name).toLowerCase();
  if (!allowed.has(extension)) throw new DocumentError('Поддерживаются PDF, DOC, DOCX, TXT, MD, RTF, ODT, HTML, CSV, JSON, XML и LOG.');
  if (buffer.length > maxFileSize) throw new DocumentError('Размер файла не должен превышать 10 МБ.');
  const text = normalizeText(await extractText(buffer, extension));
  if (!text) throw new DocumentError('В документе не найден текст. Для сканированного PDF сначала выполните распознавание текста.');
  if (text.length > maxTextLength) throw new DocumentError('В документе слишком много текста. Разделите его на несколько файлов.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const metadata = { id, name, extension, size: buffer.length, addedAt: new Date().toISOString(), text };
  const original = join(directory, `${id}${extension}`);
  try {
    await writeFile(original, buffer, { mode: 0o600 });
    await writeFile(join(directory, `${id}.json`), JSON.stringify(metadata), { mode: 0o600 });
  } catch (error) {
    await rm(original, { force: true });
    throw error;
  }
  return { id, name, extension, size: buffer.length, addedAt: metadata.addedAt };
}

export async function listDocuments(includeText = false) {
  let names;
  try { names = await readdir(directory); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const entries = await Promise.all(names.filter(name => /^[a-f0-9-]{36}\.json$/.test(name)).map(async name => JSON.parse(await readFile(join(directory, name), 'utf8'))));
  entries.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  return includeText ? entries : entries.map(({ text, ...rest }) => rest);
}

export async function deleteDocument(id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new DocumentError('Документ не найден.');
  let document;
  try { document = JSON.parse(await readFile(join(directory, `${id}.json`), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') throw new DocumentError('Документ не найден.');
    throw error;
  }
  await rm(join(directory, `${id}.json`));
  await rm(join(directory, `${id}${document.extension}`), { force: true });
}

function chunks(text) {
  const result = [];
  for (let start = 0; start < text.length; start += 1300) result.push(text.slice(start, start + 1500));
  return result;
}

const ignoredWords = new Set(['какие', 'какой', 'какая', 'можно', 'нужно', 'если', 'когда', 'сколько', 'чтобы', 'этого', 'после', 'перед', 'есть', 'будет', 'могу', 'мне', 'вам', 'для', 'что', 'как', 'где', 'это', 'при', 'или', 'про']);
function terms(text) {
  return [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])
    .filter(word => !ignoredWords.has(word))
    .map(word => word.length > 5 ? word.slice(0, 5) : word))];
}

export function selectPassages(documents, question) {
  const passages = documents.flatMap(document => chunks(document.text).map((text, index) => ({ id: document.id, name: document.name, text, index })));
  if (!passages.length) return [];
  const total = documents.reduce((sum, document) => sum + document.text.length, 0);
  if (total <= 80_000) return passages;
  const queryTerms = terms(question);
  return passages.map(passage => {
    const source = `${passage.name} ${passage.text}`.toLowerCase();
    const score = queryTerms.reduce((sum, term) => sum + (source.includes(term) ? 1 : 0), 0);
    return { ...passage, score };
  }).filter(passage => passage.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 24);
}

export function validEvidence(evidence, passages) {
  if (!Array.isArray(evidence)) return [];
  const byId = new Map();
  for (const passage of passages) byId.set(passage.id, `${byId.get(passage.id) || ''}\n${passage.text}`);
  const valid = [];
  for (const item of evidence) {
    if (!item || typeof item.id !== 'string' || typeof item.quote !== 'string') continue;
    const quote = item.quote.replace(/\s+/g, ' ').trim();
    const source = byId.get(item.id)?.replace(/\s+/g, ' ');
    if (quote.length >= 15 && source?.includes(quote)) {
      const passage = passages.find(passage => passage.id === item.id);
      if (passage && !valid.some(entry => entry.id === item.id)) valid.push({ id: item.id, name: passage.name });
    }
  }
  return valid;
}
