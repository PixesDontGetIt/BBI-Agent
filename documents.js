import { execFile as execFileCallback } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

// Оригинал файла и извлечённый текст хранятся рядом: <id>.<ext> и <id>.json.
// В поиск и запрос к Gemini попадает текст из JSON, а не бинарный файл.
const execFile = promisify(execFileCallback);
const documentsDirectory = join(process.env.DATA_DIR || join(import.meta.dirname, '.data'), 'documents');
const plainTextExtensions = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.xml', '.log']);
const officeExtensions = new Set(['.doc', '.docx', '.odt', '.rtf', '.html', '.htm']);
const allowedExtensions = new Set([...plainTextExtensions, ...officeExtensions, '.pdf']);
const maxFileSize = 10 * 1024 * 1024;
const maxTextLength = 1_500_000;
const noAnswer = 'В загруженных документах нет достаточной информации для ответа на этот вопрос.';

export { noAnswer };

export class DocumentError extends Error {}

function normalizeText(text) {
  // Приводим переносы и пробелы к одному виду для поиска и проверки цитат.
  return text.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
}

async function extractText(buffer, extension) {
  // Обычные текстовые файлы читаем напрямую; старые файлы могут быть в Windows-1251.
  if (plainTextExtensions.has(extension)) {
    if (buffer.includes(0)) throw new DocumentError('Файл не похож на текстовый документ.');
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      return new TextDecoder('windows-1251').decode(buffer);
    }
  }

  // Конвертерам нужен файл на диске. Для каждого документа создаём отдельную
  // временную папку, чтобы параллельные загрузки не мешали друг другу.
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'admissions-doc-'));
  try {
    const sourceFile = join(temporaryDirectory, `source${extension}`);
    await writeFile(sourceFile, buffer, { mode: 0o600 });

    if (extension === '.pdf') {
      const { stdout } = await execFile('pdftotext', ['-layout', '-enc', 'UTF-8', sourceFile, '-'], {
        timeout: 30000,
        maxBuffer: 4 * 1024 * 1024
      });
      return stdout;
    }

    await execFile('libreoffice', [
      `-env:UserInstallation=${pathToFileURL(join(temporaryDirectory, 'profile')).href}`,
      '--headless', '--convert-to', 'txt:Text (encoded):UTF8', '--outdir', temporaryDirectory, sourceFile
    ], { timeout: 45000, maxBuffer: 1024 * 1024 });
    return await readFile(join(temporaryDirectory, 'source.txt'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' && error.path === 'pdftotext') throw new DocumentError('Для PDF требуется установить pdftotext.');
    if (error.code === 'ENOENT' && error.path === 'libreoffice') throw new DocumentError('Для DOC, DOCX, ODT, RTF и HTML требуется LibreOffice.');
    throw new DocumentError('Не удалось прочитать документ. Проверьте, что файл содержит текст и не повреждён.');
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

export async function readUpload(req) {
  // Проверяем размер по заголовку и во время чтения: заголовка может не быть.
  const contentLength = Number(req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > maxFileSize) throw new DocumentError('Размер файла не должен превышать 10 МБ.');

  const chunks = [];
  let uploadedSize = 0;
  for await (const chunk of req) {
    uploadedSize += chunk.length;
    if (uploadedSize > maxFileSize) throw new DocumentError('Размер файла не должен превышать 10 МБ.');
    chunks.push(chunk);
  }
  if (!uploadedSize) throw new DocumentError('Выберите непустой файл.');
  return Buffer.concat(chunks);
}

export async function addDocument(encodedName, buffer) {
  // Имя приходит в HTTP-заголовке в URL-кодировке. Убираем части пути,
  // чтобы сохранить файл только под созданным сервером идентификатором.
  let filename;
  try {
    filename = decodeURIComponent(encodedName || '');
  } catch {
    throw new DocumentError('Некорректное имя файла.');
  }
  filename = basename(filename.replaceAll('\\', '/')).trim();
  if (!filename || filename.length > 180 || /[\u0000-\u001f]/.test(filename)) throw new DocumentError('Некорректное имя файла.');

  const extension = extname(filename).toLowerCase();
  if (!allowedExtensions.has(extension)) throw new DocumentError('Поддерживаются PDF, DOC, DOCX, TXT, MD, RTF, ODT, HTML, CSV, JSON, XML и LOG.');
  if (buffer.length > maxFileSize) throw new DocumentError('Размер файла не должен превышать 10 МБ.');

  const extractedText = normalizeText(await extractText(buffer, extension));
  if (!extractedText) throw new DocumentError('В документе не найден текст. Для сканированного PDF сначала выполните распознавание текста.');
  if (extractedText.length > maxTextLength) throw new DocumentError('В документе слишком много текста. Разделите его на несколько файлов.');

  await mkdir(documentsDirectory, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const metadata = { id, name: filename, extension, size: buffer.length, addedAt: new Date().toISOString(), text: extractedText };
  const originalFile = join(documentsDirectory, `${id}${extension}`);

  // Если не удалось записать метаданные, удаляем уже созданный оригинал.
  try {
    await writeFile(originalFile, buffer, { mode: 0o600 });
    await writeFile(join(documentsDirectory, `${id}.json`), JSON.stringify(metadata), { mode: 0o600 });
  } catch (error) {
    await rm(originalFile, { force: true });
    throw error;
  }
  return { id, name: filename, extension, size: buffer.length, addedAt: metadata.addedAt };
}

export async function listDocuments(includeText = false) {
  let filenames;
  try {
    filenames = await readdir(documentsDirectory);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  // Список для админки не содержит текст документов; чат запрашивает его явно.
  const documents = await Promise.all(
    filenames.filter(filename => /^[a-f0-9-]{36}\.json$/.test(filename))
      .map(async filename => JSON.parse(await readFile(join(documentsDirectory, filename), 'utf8')))
  );
  documents.sort((first, second) => second.addedAt.localeCompare(first.addedAt));
  return includeText ? documents : documents.map(({ text, ...metadata }) => metadata);
}

export async function deleteDocument(id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new DocumentError('Документ не найден.');
  let document;
  try {
    document = JSON.parse(await readFile(join(documentsDirectory, `${id}.json`), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new DocumentError('Документ не найден.');
    throw error;
  }
  await rm(join(documentsDirectory, `${id}.json`));
  await rm(join(documentsDirectory, `${id}${document.extension}`), { force: true });
}

function splitIntoPassages(text) {
  const passages = [];
  // Небольшое перекрытие сохраняет контекст на границах фрагментов.
  for (let start = 0; start < text.length; start += 1300) {
    passages.push(text.slice(start, start + 1500));
  }
  return passages;
}

const ignoredWords = new Set([
  'какие', 'какой', 'какая', 'можно', 'нужно', 'если', 'когда', 'сколько', 'чтобы',
  'этого', 'после', 'перед', 'есть', 'будет', 'могу', 'мне', 'вам', 'для', 'что',
  'как', 'где', 'это', 'при', 'или', 'про'
]);

function searchTerms(text) {
  // Пять первых букв позволяют приблизительно сопоставлять формы русских слов.
  return [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])
    .filter(word => !ignoredWords.has(word))
    .map(word => word.length > 5 ? word.slice(0, 5) : word))];
}

export function selectPassages(documents, question) {
  const passages = documents.flatMap(document =>
    splitIntoPassages(document.text).map((text, index) => ({ id: document.id, name: document.name, text, index }))
  );
  if (!passages.length) return [];

  const totalTextLength = documents.reduce((sum, document) => sum + document.text.length, 0);
  // Небольшую базу передаём целиком. В большой выбираем фрагменты по словам вопроса,
  // чтобы не переполнить запрос к модели.
  if (totalTextLength <= 80_000) return passages;

  const queryTerms = searchTerms(question);
  return passages
    .map(passage => {
      const searchableText = `${passage.name} ${passage.text}`.toLowerCase();
      const score = queryTerms.reduce((sum, term) => sum + (searchableText.includes(term) ? 1 : 0), 0);
      return { ...passage, score };
    })
    .filter(passage => passage.score > 0)
    .sort((first, second) => second.score - first.score || first.index - second.index)
    .slice(0, 24);
}

export function validEvidence(evidence, passages) {
  if (!Array.isArray(evidence)) return [];

  // Gemini возвращает ID и цитату. Проверяем цитату на сервере по тем же
  // фрагментам, которые были переданы модели, и убираем повторения ID.
  const textByDocumentId = new Map();
  for (const passage of passages) {
    textByDocumentId.set(passage.id, `${textByDocumentId.get(passage.id) || ''}\n${passage.text}`);
  }

  const verifiedSources = [];
  for (const candidate of evidence) {
    if (!candidate || typeof candidate.id !== 'string' || typeof candidate.quote !== 'string') continue;

    const quote = candidate.quote.replace(/\s+/g, ' ').trim();
    const documentText = textByDocumentId.get(candidate.id)?.replace(/\s+/g, ' ');
    if (quote.length >= 15 && documentText?.includes(quote)) {
      const passage = passages.find(passage => passage.id === candidate.id);
      if (passage && !verifiedSources.some(source => source.id === candidate.id)) {
        verifiedSources.push({ id: candidate.id, name: passage.name });
      }
    }
  }
  return verifiedSources;
}
