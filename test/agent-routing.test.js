import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('модель выбирает ответ, поиск и передачу специалисту', async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'bbi-agent-routing-'));
  process.env.DATA_DIR = dataDirectory;
  process.env.BBI_NO_LISTEN = '1';
  const originalFetch = globalThis.fetch;
  const providerRequests = [];
  let nextResponse;

  try {
    const { saveRules } = await import('../rules.js');
    saveRules('На бессмысленный набор букв ответь: Не смог понять ваш запрос, попробуйте переформулировать.', '');
    const { addDocument } = await import('../documents.js');
    await addDocument(encodeURIComponent('Правила приёма.md'), Buffer.from('Приём документов начинается 20 июня 2026 года.\nПодать заявление можно через личный кабинет.'));
    const { answerWithProvider, server } = await import('../server.js');
    const settings = { provider: 'gemini', apiKeys: { gemini: 'test-key', groq: 'test-key' } };

    globalThis.fetch = async (url, options) => {
      assert.match(String(url), /^https:\/\//);
      const request = JSON.parse(options.body);
      providerRequests.push(request);
      const answer = nextResponse(request);
      return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const geminiText = value => ({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(value) }] } }] });
    const geminiCall = (name, args) => ({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args } }] } }] });
    const ask = text => answerWithProvider([{ role: 'user', text }], settings);

    nextResponse = () => geminiText({ kind: 'clarification', answer: 'Не смог понять ваш запрос, попробуйте переформулировать.', evidence: [] });
    const nonsense = await ask('орафорводроварф');
    assert.equal(nonsense.answer, 'Не смог понять ваш запрос, попробуйте переформулировать.');
    assert.equal(providerRequests.length, 1, 'до решения модели поиск не запускается');
    assert.match(providerRequests[0].systemInstruction.parts[0].text, /бессмысленный набор букв/);

    nextResponse = () => ({ candidates: [{ content: { role: 'model', parts: [{ text: '```json\n{"kind":"general","answer":"Простой ответ","evidence":[]}\n```' }] } }] });
    const fenced = await ask('Объясни простыми словами профессию');
    assert.equal(fenced.answer, 'Простой ответ');

    nextResponse = request => {
      const result = request.contents.at(-1).parts[0]?.functionResponse?.response;
      if (!result) return geminiCall('search_documents', { query: 'начало приема документов' });
      const id = result.passages[0].id;
      return geminiText({ kind: 'document', answer: 'Приём документов начинается 20 июня 2026 года.', evidence: [{ id, quote: 'Приём документов начинается 20 июня 2026 года.' }] });
    };
    const factual = await ask('Когда начинается приём документов?');
    assert.match(factual.answer, /20 июня/);
    assert.equal(factual.sources.length, 1);
    assert.equal(providerRequests.length, 4);

    nextResponse = request => {
      const toolResult = request.contents.find(item => item.parts?.[0]?.functionResponse)?.parts[0].functionResponse.response;
      if (!toolResult) return geminiCall('search_documents', { query: 'начало приема документов' });
      const id = toolResult.passages[0].id;
      return geminiText({ kind: 'document', answer: 'Приём начинается 20 июня.', evidence: [id] });
    };
    const paraphrased = await ask('С какого дня можно подавать документы?');
    assert.equal(paraphrased.sources.length, 1);
    assert.equal(providerRequests.length, 6);

    nextResponse = () => geminiText({ kind: 'document', answer: 'Неподтверждённый ответ', evidence: [{ id: 'unknown' }] });
    assert.equal((await ask('Когда приём?')).handoffReason, 'insufficient');

    nextResponse = () => geminiCall('transfer_to_specialist', { reason: 'request' });
    const transferred = await ask('Хочу поговорить со специалистом');
    assert.equal(transferred.handoffReason, 'request');
    assert.equal(providerRequests.length, 8);

    settings.provider = 'groq';
    nextResponse = () => ({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'transfer_to_specialist', arguments: JSON.stringify({ reason: 'insufficient' }) } }] } }] });
    const groqTransfer = await ask('Вопрос без подтверждённого ответа');
    assert.equal(groqTransfer.handoffReason, 'insufficient');
    assert.equal(providerRequests.at(-1).tools[1].function.name, 'transfer_to_specialist');

    nextResponse = () => ({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'call_2', type: 'function', function: { name: 'json', arguments: JSON.stringify({ kind: 'general', answer: 'Ответ через инструмент', evidence: [] }) } }] } }] });
    const groqAnswer = await ask('Что полезно взять на занятия?');
    assert.equal(groqAnswer.answer, 'Ответ через инструмент');

    // Проверяем настоящий маршрут чата без открытия сетевого порта.
    await writeFile(join(dataDirectory, 'settings.json'), JSON.stringify(settings));
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'Rate limit' } }), {
      status: 429, headers: { 'Content-Type': 'application/json' }
    });
    const snapshot = await new Promise(resolve => {
      const request = {
        url: '/api/chat', method: 'POST',
        headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' },
        async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ message: 'Что взять на занятия?' })); }
      };
      const response = {
        writeHead(status) { this.status = status; },
        end(body) { resolve({ status: this.status, body: JSON.parse(body) }); }
      };
      server.emit('request', request, response);
    });
    assert.equal(snapshot.status, 200);
    assert.equal(snapshot.body.state, 'bot');
    assert.match(snapshot.body.messages.at(-1).text, /Попробуйте повторить вопрос позже/);
    const { readEvents } = await import('../event-log.js');
    assert.ok(readEvents().some(event => event.action === 'Запасной ответ: Groq'));
  } finally {
    globalThis.fetch = originalFetch;
    await rm(dataDirectory, { recursive: true, force: true });
  }
});
