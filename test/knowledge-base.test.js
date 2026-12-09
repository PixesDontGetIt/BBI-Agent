import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('загрузка создаёт тематические файлы, а удаление убирает их из поиска', async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'bbi-knowledge-test-'));
  const previousDataDirectory = process.env.DATA_DIR;
  process.env.DATA_DIR = dataDirectory;

  try {
    // Импортируем после установки DATA_DIR: путь к базе вычисляется при импорте.
    const { addDocument, deleteDocument, validEvidence } = await import('../documents.js');
    const { findKnowledgePassages, knowledgeOverview, readKnowledgeFile } = await import('../knowledge-base.js');
    const quote = 'Если абитуриент не воспользовался правом БВИ, он продолжает участвовать в общем конкурсе.';
    const text = `${quote}\n${'Дополнительные сведения об олимпиадах и конкурсе.\n'.repeat(50)}`;

    const document = await addDocument(encodeURIComponent('Правила БВИ.md'), Buffer.from(text));
    const overview = await knowledgeOverview();
    assert.equal(overview.documents, 1);
    assert.ok(overview.files >= 2);
    assert.ok(overview.topics.some(topic => topic.name === 'Олимпиады и льготы'));

    const passages = await findKnowledgePassages('Можно ли участвовать в конкурсе, если не воспользовался БВИ?');
    const relevant = passages.find(passage => passage.text.includes(quote));
    assert.ok(relevant);
    assert.deepEqual(validEvidence([{ id: relevant.id, quote }], passages).map(item => item.id), [relevant.id]);
    assert.ok((await readKnowledgeFile(relevant.path)).markdown.includes(quote));

    await deleteDocument(document.id);
    assert.equal((await knowledgeOverview()).files, 0);
    assert.deepEqual(await findKnowledgePassages('БВИ и конкурс'), []);
  } finally {
    if (previousDataDirectory === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = previousDataDirectory;
    await rm(dataDirectory, { recursive: true, force: true });
  }
});
