import { createServer } from 'node:http';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { join, extname } from 'node:path';

const host = '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const adminUser = process.env.ADMIN_USER || 'admin';
const adminPassword = process.env.ADMIN_PASSWORD || 'admin';
const publicDir = join(import.meta.dirname, 'public');
const dataDir = join(import.meta.dirname, '.data');
const settingsFile = join(dataDir, 'settings.json');
const sessions = new Set();
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

function send(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

function sameText(a, b) {
  const first = Buffer.from(a);
  const second = Buffer.from(b);
  return first.length === second.length && timingSafeEqual(first, second);
}

function isAdmin(req) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)admin_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  return Boolean(token && sessions.has(token));
}

function sameOrigin(req) {
  return req.headers.origin === `http://${req.headers.host}`;
}

async function bodyJson(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 50000) throw new Error('Слишком большой запрос.');
  }
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch { throw new Error('Неверный формат запроса.'); }
}

async function getKey() {
  try { return JSON.parse(await readFile(settingsFile, 'utf8')).apiKey || ''; }
  catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

async function saveKey(apiKey) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const temporary = `${settingsFile}.${randomBytes(6).toString('hex')}`;
  await writeFile(temporary, JSON.stringify({ apiKey }), { mode: 0o600 });
  await rename(temporary, settingsFile);
}

async function answer(messages, apiKey) {
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: 'Ты помощник для абитуриентов. Отвечай по-русски, ясно и кратко. У тебя пока нет базы документов конкретного вуза. Не выдумывай сроки, проходные баллы, льготы и правила приёма; если для ответа нужны актуальные данные вуза, прямо предложи проверить их на официальном сайте приёмной комиссии.' }] },
      contents: messages.map(({ role, text }) => ({ role: role === 'assistant' ? 'model' : 'user', parts: [{ text }] }))
    }),
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    if ([400, 401, 403].includes(response.status)) throw new Error('Проверьте Gemini API-ключ в настройках.');
    if (response.status === 429) throw new Error('Лимит запросов Gemini исчерпан. Попробуйте позже.');
    throw new Error('Gemini сейчас недоступен. Попробуйте позже.');
  }
  const result = await response.json();
  const text = result.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim();
  if (!text) throw new Error('Gemini не вернул текстовый ответ. Попробуйте переформулировать вопрос.');
  return text;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const path = url.pathname;
    if (path.startsWith('/api/')) {
      if (req.method === 'POST' && !sameOrigin(req)) return send(res, 403, { error: 'Запрос отклонён.' });

      if (path === '/api/admin/login' && req.method === 'POST') {
        const { username, password } = await bodyJson(req);
        if (!sameText(String(username || ''), adminUser) || !sameText(String(password || ''), adminPassword)) return send(res, 401, { error: 'Неверный логин или пароль.' });
        const token = randomBytes(32).toString('hex');
        sessions.add(token);
        return send(res, 200, { ok: true }, { 'Set-Cookie': `admin_session=${token}; HttpOnly; SameSite=Strict; Path=/` });
      }
      if (path === '/api/admin/logout' && req.method === 'POST') {
        const token = req.headers.cookie?.match(/(?:^|;\s*)admin_session=([a-f0-9]{64})(?:;|$)/)?.[1];
        if (token) sessions.delete(token);
        return send(res, 200, { ok: true }, { 'Set-Cookie': 'admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
      }
      if (path === '/api/admin/settings') {
        if (!isAdmin(req)) return send(res, 401, { error: 'Требуется вход.' });
        if (req.method === 'GET') return send(res, 200, { configured: Boolean(await getKey()) });
        if (req.method === 'POST') {
          const { apiKey } = await bodyJson(req);
          if (typeof apiKey !== 'string' || !apiKey.trim() || apiKey.length > 500) return send(res, 400, { error: 'Введите API-ключ.' });
          await saveKey(apiKey.trim());
          return send(res, 200, { configured: true });
        }
      }
      if (path === '/api/chat' && req.method === 'POST') {
        const { messages } = await bodyJson(req);
        if (!Array.isArray(messages) || messages.length < 1 || messages.length > 20 ||
            messages.some(message => !message || !['user', 'assistant'].includes(message.role) || typeof message.text !== 'string' || !message.text.trim() || message.text.length > 4000) ||
            messages.at(-1).role !== 'user') return send(res, 400, { error: 'Введите вопрос длиной до 4000 символов.' });
        const apiKey = await getKey();
        if (!apiKey) return send(res, 503, { error: 'Чат пока не настроен. Администратору нужно добавить Gemini API-ключ.' });
        try { return send(res, 200, { answer: await answer(messages, apiKey) }); }
        catch (error) { return send(res, 502, { error: error.message }); }
      }
      return send(res, 404, { error: 'Не найдено.' });
    }

    const files = { '/': 'index.html', '/admin': 'admin.html', '/styles.css': 'styles.css', '/chat.js': 'chat.js', '/admin.js': 'admin.js' };
    const filename = files[path];
    if (!filename || req.method !== 'GET') return send(res, 404, { error: 'Не найдено.' });
    const content = await readFile(join(publicDir, filename));
    res.writeHead(200, { 'Content-Type': mimeTypes[extname(filename)], 'Cache-Control': 'no-store' });
    res.end(content);
  } catch (error) {
    if (error.message === 'Слишком большой запрос.' || error.message === 'Неверный формат запроса.') return send(res, 400, { error: error.message });
    console.error(error);
    send(res, 500, { error: 'Ошибка сервера.' });
  }
});

server.listen(port, host, () => console.log(`Локальный сайт: http://${host}:${port}`));
