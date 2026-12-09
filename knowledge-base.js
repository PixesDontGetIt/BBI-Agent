import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

const knowledgeDirectory = join(process.env.DATA_DIR || join(import.meta.dirname, '.data'), 'documents', 'Темы');
const indexFile = join(knowledgeDirectory, 'index.json');
const indexVersion = 10;
const maxChunkChars = 1700;

const topics = [
  { name: 'Поступление', words: /заявлен|подач|прием|приём|зачисл|конкурс|срок|документ/u },
  { name: 'Экзамены и баллы', words: /егэ|экзамен|испытан|балл|проходн|предмет/u },
  { name: 'Олимпиады и льготы', words: /олимпиад|бви|без вступительных|особ.{0,12}прав|льгот|квот/u },
  { name: 'Иностранные абитуриенты', words: /иностран|гражданств|соотечествен|виз[аыу]|нострификац/u },
  { name: 'Индивидуальные достижения', words: /индивидуальн.{0,15}достижен|портфолио|публикаци|диплом с отличием/u },
  { name: 'Обучение', words: /отчисл|перевод|восстанов|академическ.{0,12}отпуск|сесси|учебн.{0,8}процесс/u },
  { name: 'Общежития и быт', words: /общежит|проживан|заселен|переселен|жил[ьия]|столов/u },
  { name: 'Прочее', words: /$^/u }
];

const ignoredWords = new Set([
  'какие', 'какой', 'какая', 'можно', 'нужно', 'если', 'когда', 'сколько', 'чтобы',
  'этого', 'после', 'перед', 'есть', 'будет', 'могу', 'мне', 'вам', 'для', 'что',
  'как', 'где', 'это', 'при', 'или', 'про', 'один', 'данный', 'также', 'котор'
]);

function searchTerms(text) {
  return [...new Set((text.toLocaleLowerCase('ru').match(/[\p{L}\p{N}]{3,}/gu) || [])
    .filter(word => !ignoredWords.has(word))
    .map(word => word.length > 5 ? word.slice(0, 5) : word))];
}

function sourceDescription(name) {
  if (/общежити/iu.test(name)) return { title: 'Положение об общежитиях', topic: 'Общежития и быт' };
  if (/отчислен|восстанов|перевод/iu.test(name)) return { title: 'Академический отпуск, отчисление и восстановление', topic: 'Обучение' };
  if (/passing_scores|проходн/iu.test(name)) return {
    title: 'Проходные баллы 2026',
    topic: 'Экзамены и баллы',
    notice: 'Неофициальный агрегатор; сведения сверены с первоисточником не полностью. Исторический балл не гарантирует поступления.'
  };
  if (/Приложение 5\.1/iu.test(name)) return { title: 'Олимпиады школьников: право БВИ', topic: 'Олимпиады и льготы', table: true };
  if (/Приложение 5\.3/iu.test(name)) return { title: 'Олимпиады школьников: право на 100 баллов', topic: 'Олимпиады и льготы', table: true };
  if (/Приложение 5\.4/iu.test(name)) return { title: 'Профили ВОШ и вступительные испытания', topic: 'Олимпиады и льготы' };
  if (/Приложение 5(?:\.|\b)/iu.test(name)) return { title: 'Порядок предоставления особых прав', topic: 'Олимпиады и льготы' };
  if (/Приложение 7/iu.test(name)) return { title: 'Индивидуальные достижения в магистратуре', topic: 'Индивидуальные достижения' };
  if (/Приложение 4/iu.test(name)) return { title: 'Приём иностранных граждан', topic: 'Иностранные абитуриенты' };
  if (/Приложение 3/iu.test(name)) return { title: 'Поступление на второе высшее', topic: 'Поступление' };
  if (/Приложение 2/iu.test(name)) return { title: 'Поступление после колледжа', topic: 'Поступление' };
  if (/Приложение 1/iu.test(name)) return { title: 'Минимальные баллы вступительных испытаний', topic: 'Экзамены и баллы', table: true };
  if (/Правила приема|Правила приёма/iu.test(name)) return { title: 'Правила приёма 2026', topic: null, fallbackTopic: 'Поступление' };
  return { title: basename(name).replace(/\.[^.]+$/, ''), topic: null };
}

function topicForChunk(text, preferredTopic, fallbackTopic = 'Прочее') {
  if (preferredTopic) return preferredTopic;
  if (/бви|олимпиад|право на прием без вступительных|право на приём без вступительных/iu.test(text)) return 'Олимпиады и льготы';
  if (/общежит|заселен|проживан/iu.test(text)) return 'Общежития и быт';
  if (/отчисл|восстанов|академическ.{0,12}отпуск/iu.test(text)) return 'Обучение';
  const scores = topics.slice(0, -1).map(topic => {
    const matches = text.toLocaleLowerCase('ru').match(new RegExp(topic.words.source, 'gu')) || [];
    return { name: topic.name, score: matches.length };
  });
  scores.sort((first, second) => second.score - first.score);
  return scores[0].score ? scores[0].name : fallbackTopic;
}

function splitLongLine(line) {
  if (line.length <= maxChunkChars) return [line];
  const pieces = [];
  let rest = line;
  while (rest.length > maxChunkChars) {
    const space = rest.lastIndexOf(' ', maxChunkChars);
    const cut = space > maxChunkChars / 2 ? space : maxChunkChars;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

function meaningfulHeading(line, isTable) {
  if (isTable || line.length > 110 || /\.{4,}/u.test(line)) return null;
  const heading = line.trim();
  if (/^#{1,4}\s+\S/u.test(heading)) return heading.replace(/^#{1,4}\s+/u, '');
  if (/^[IVX]+\.\s*[А-ЯЁ]/u.test(heading)) return heading;
  if (/^\d{1,2}(?:\.\d{1,2}){0,2}\.\s+[А-ЯЁ]/u.test(heading)) return heading;
  if (/^\d{1,2}\s+[А-ЯЁ][а-яё]/u.test(heading) && heading.length >= 15) return heading;
  return null;
}

function cleanPageHeaders(text, sourceName) {
  if (!/Положение об общежитиях|Положение об отчислении/iu.test(sourceName)) return text;
  return text.split('\n').filter(line => {
    const trimmed = line.trim();
    return !/^Страница\s+\d+\s+из\s+\d+/iu.test(trimmed)
      && !/^Версия документа:/iu.test(trimmed)
      && !/^Утверждено приказом/iu.test(trimmed)
      && !/^Введено в действие с/iu.test(trimmed)
      && !/^Положение об общежитиях МГТУ/iu.test(trimmed)
      && !/^Положение о предоставлении академического отпуска, отчислении, переводе и восстановлении$/iu.test(trimmed);
  }).join('\n');
}

function splitDocument(text, isTable, sourceName) {
  // Держим строки таблиц и абзацы целыми, насколько позволяет лимит.
  // Оригинал остаётся в JSON и PDF; здесь меняем только разбиение для поиска.
  const lines = cleanPageHeaders(text, sourceName).replace(/\f/g, '\n').split(/\r?\n/).flatMap(splitLongLine);
  const chunks = [];
  let current = [];
  let length = 0;
  let section = '';
  function flush() {
    const text = current.join('\n').trim();
    if (text) chunks.push({ text, section });
    current = [];
    length = 0;
  }
  for (const line of lines) {
    const heading = meaningfulHeading(line, isTable);
    if (heading && current.length) flush();
    const nextLength = length + line.length + 1;
    if (current.length && nextLength > maxChunkChars) flush();
    if (heading) section = heading;
    current.push(line);
    length += line.length + 1;
  }
  flush();
  // Заголовок без текста и короткий хвост раздела объединяем с соседней
  // частью того же раздела, чтобы не создавать бесполезные файлы.
  const merged = [];
  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index];
    if (chunk.text.length < 300 && chunks[index + 1]?.section === chunk.section) {
      const next = chunks[index + 1];
      if (chunk.text.length + next.text.length + 1 <= maxChunkChars) {
        chunks[index + 1] = { ...next, text: `${chunk.text}\n${next.text}` };
        continue;
      }
    }
    const previous = merged.at(-1);
    if (chunk.text.length < 300 && previous?.section === chunk.section
      && previous.text.length + chunk.text.length + 1 <= maxChunkChars) {
      previous.text += `\n${chunk.text}`;
      continue;
    }
    merged.push(chunk);
  }
  return merged;
}

function sectionTitle(chunk, description) {
  if (chunk.section) return chunk.section.replace(/\s+/gu, ' ').slice(0, 75);
  if (description.table) {
    const namedOlympiad = chunk.text.match(/(?:Олимпиада|Всероссийская олимпиада|Московская олимпиада)[^\n]{8,65}/iu)?.[0];
    if (namedOlympiad) return namedOlympiad.replace(/\s+/gu, ' ').slice(0, 60);
    const subjects = [
      'математика', 'информатика', 'физика', 'химия', 'биология',
      'русский язык', 'обществознание', 'история', 'английский язык'
    ].filter(subject => chunk.text.toLocaleLowerCase('ru').includes(subject));
    return subjects.length
      ? `Таблица: ${subjects.slice(0, 3).join(', ')}`
      : 'Табличные сведения';
  }
  return 'Общие сведения';
}

function safeFilename(text) {
  return text.replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/gu, '-').replace(/-+/gu, '-').replace(/^-|-$/gu, '').slice(0, 105);
}

function documentHash(document) {
  return createHash('sha256').update(document.name).update('\0').update(document.text).digest('hex');
}

function chunkEntries(document) {
  const description = sourceDescription(document.name);
  const chunks = splitDocument(document.text, description.table, document.name);
  const sectionNames = chunks.map(chunk => sectionTitle(chunk, description));
  const sectionCounts = new Map();
  for (const section of sectionNames) sectionCounts.set(section, (sectionCounts.get(section) || 0) + 1);
  const sectionPositions = new Map();

  return chunks.map((chunk, index) => {
    const { text } = chunk;
    const topic = topicForChunk(text, description.topic, description.fallbackTopic);
    const section = sectionNames[index];
    const part = (sectionPositions.get(section) || 0) + 1;
    sectionPositions.set(section, part);
    const suffix = sectionCounts.get(section) > 1 ? ` (часть ${part} из ${sectionCounts.get(section)})` : '';
    const title = `${description.title} — ${section}${suffix}`;
    const filename = `${safeFilename(title)}--${document.id.slice(0, 8)}-${String(index + 1).padStart(3, '0')}.md`;
    const path = `${topic}/${filename}`;
    return {
      id: `${document.id}:${index + 1}`,
      sourceId: document.id,
      sourceName: document.name,
      notice: description.notice || '',
      topic,
      title,
      section,
      path,
      chars: text.length,
      terms: searchTerms(text),
      navigationOnly: (text.match(/\.{8,}/gu) || []).length >= 2,
      text
    };
  });
}

async function readIndex() {
  try {
    const index = JSON.parse(await readFile(indexFile, 'utf8'));
    if (Array.isArray(index.files) && index.sources) {
      if (index.version === indexVersion) return index;
      // При изменении формата пересоздаём файлы и удаляем старые пути.
      return { version: indexVersion, sources: {}, files: index.files };
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { version: indexVersion, sources: {}, files: [] };
}

async function writeIndex(index) {
  await mkdir(knowledgeDirectory, { recursive: true, mode: 0o700 });
  const temporary = `${indexFile}.tmp`;
  await writeFile(temporary, JSON.stringify(index), { mode: 0o600 });
  await rename(temporary, indexFile);
}

let updateQueue = Promise.resolve();

export function syncKnowledgeBase(documents) {
  // Последовательная запись защищает индекс при одновременных загрузках.
  const update = updateQueue.then(async () => {
    const previous = await readIndex();
    const currentIds = new Set(documents.map(document => document.id));
    const changed = documents.filter(document => previous.sources[document.id] !== documentHash(document));
    const changedIds = new Set(changed.map(document => document.id));
    const removedFiles = previous.files.filter(file => !currentIds.has(file.sourceId) || changedIds.has(file.sourceId));
    const files = previous.files.filter(file => currentIds.has(file.sourceId) && !changedIds.has(file.sourceId));
    const sources = Object.fromEntries(documents.map(document => [document.id, documentHash(document)]));

    for (const document of changed) {
      for (const entry of chunkEntries(document)) {
        const { text, ...metadata } = entry;
        await mkdir(join(knowledgeDirectory, entry.topic), { recursive: true, mode: 0o700 });
        const notice = entry.notice ? `\nПримечание: ${entry.notice}` : '';
        const markdown = `# ${entry.title}\n\nИсточник: ${entry.sourceName}\nТема: ${entry.topic}${notice}\n\n<!-- исходный текст -->\n\n${text}\n`;
        await writeFile(join(knowledgeDirectory, entry.path), markdown, { mode: 0o600 });
        files.push(metadata);
      }
    }

    const index = { version: indexVersion, sources, files };
    await writeIndex(index);
    const livePaths = new Set(files.map(file => file.path));
    for (const file of removedFiles) {
      if (!livePaths.has(file.path)) await rm(join(knowledgeDirectory, file.path), { force: true });
    }
    for (const topic of topics) {
      if (files.some(file => file.topic === topic.name)) continue;
      try {
        await rmdir(join(knowledgeDirectory, topic.name));
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY') throw error;
      }
    }
    return { documents: documents.length, files: files.length, rebuilt: changed.length };
  });
  updateQueue = update.catch(() => {});
  return update;
}

function queryTerms(question) {
  const expanded = [question];
  if (searchTerms(question).length <= 2) {
    if (/бви/iu.test(question)) expanded.push('без вступительных испытаний олимпиада');
    if (/общежити|заселен/iu.test(question)) expanded.push('проживание место в общежитии');
    if (/егэ/iu.test(question)) expanded.push('экзамен вступительное испытание');
  }
  return searchTerms(expanded.join(' '));
}

export async function findKnowledgePassages(question, maxFiles = 4) {
  await updateQueue;
  const index = await readIndex();
  const terms = queryTerms(question);
  const preferredTopics = topics.filter(topic => topic.words.test(question.toLocaleLowerCase('ru'))).map(topic => topic.name);
  const frequencies = new Map();
  for (const file of index.files) {
    for (const term of file.terms) frequencies.set(term, (frequencies.get(term) || 0) + 1);
  }

  function rankFiles(files) {
    return files.map(file => {
      const fileTerms = new Set(file.terms);
      const sectionTerms = new Set(searchTerms(file.section));
      const matches = terms.filter(term => fileTerms.has(term));
      // Редкие слова вопроса важнее повторяющихся слов вроде «приём» и «балл».
      // Общий заголовок большого приложения не повышает рейтинг всех его частей.
      const score = matches.reduce((sum, term) =>
        sum + 1 + Math.log(1 + index.files.length / (1 + frequencies.get(term))), 0)
        + matches.filter(term => sectionTerms.has(term)).length
        + (preferredTopics.includes(file.topic) && matches.length ? 1 : 0);
      return { file, score };
    }).filter(item => item.score > 0)
      .sort((first, second) => second.score - first.score || first.file.chars - second.file.chars)
      .slice(0, maxFiles);
  }
  const searchableFiles = index.files.filter(file => !file.navigationOnly);
  const relevantFolders = preferredTopics.length
    ? searchableFiles.filter(file => preferredTopics.includes(file.topic))
    : searchableFiles;
  const ranked = rankFiles(relevantFolders);
  if (!ranked.length && relevantFolders !== searchableFiles) ranked.push(...rankFiles(searchableFiles));

  return Promise.all(ranked.map(async ({ file }) => {
    const markdown = await readFile(join(knowledgeDirectory, file.path), 'utf8');
    const text = markdown.split('<!-- исходный текст -->\n\n')[1]?.trim() || '';
    return {
      id: file.id,
      name: `${file.path} (источник: ${file.sourceName})`,
      notice: file.notice,
      topic: file.topic,
      path: file.path,
      text
    };
  }));
}

export async function knowledgeOverview() {
  await updateQueue;
  const index = await readIndex();
  return {
    documents: Object.keys(index.sources).length,
    files: index.files.length,
    topics: topics.map(topic => ({
      name: topic.name,
      files: index.files.filter(file => file.topic === topic.name).map(file => ({
        title: file.title,
        path: file.path,
        sourceName: file.sourceName,
        chars: file.chars
      }))
    })).filter(topic => topic.files.length)
  };
}

export async function readKnowledgeFile(path) {
  await updateQueue;
  const index = await readIndex();
  const file = index.files.find(item => item.path === path);
  if (!file) return null;
  return {
    title: file.title,
    path: file.path,
    sourceName: file.sourceName,
    markdown: await readFile(join(knowledgeDirectory, file.path), 'utf8')
  };
}
