import { listDocuments } from '../documents.js';
import { syncKnowledgeBase } from '../knowledge-base.js';

const result = await syncKnowledgeBase(await listDocuments(true));
console.log(`Исходных документов: ${result.documents}. Тематических Markdown-файлов: ${result.files}. Обновлено документов: ${result.rebuilt}.`);
