const loginPanel = document.querySelector('#login-panel');
const settingsPanel = document.querySelector('#settings-panel');
const loginStatus = document.querySelector('#login-status');
const settingsStatus = document.querySelector('#settings-status');
const keyStatus = document.querySelector('#key-status');
const providerSelect = document.querySelector('#ai-provider');
const apiKeyInput = document.querySelector('#api-key');
const documentsStatus = document.querySelector('#documents-status');
const documentsList = document.querySelector('#documents-list');
const knowledgeOverviewElement = document.querySelector('#knowledge-overview');
const questionsStatus = document.querySelector('#questions-status');
const questionsList = document.querySelector('#questions-list');
const rulesStatus = document.querySelector('#rules-status');
const handoffList = document.querySelector('#handoff-list');
const handoffStatus = document.querySelector('#handoff-status');
const eventRows = document.querySelector('#event-rows');
const eventStatus = document.querySelector('#event-status');
const eventIntegrityStatus = document.querySelector('#event-integrity-status');

// Состояние страницы хранится только в браузере. Сами документы, чаты и
// настройки загружаются заново из API при открытии соответствующей вкладки.
let nextEventOffset = 0;
let activeTab = 'settings';
let selectedChatId = null;
let displayedChatId = null;
let isLoadingHandoffs = false;
const reasonLabels = {
  insufficient: 'Не хватило информации для ответа',
  request: 'Посетитель попросил специалиста',
  abuse: 'Нецензурное оскорбление вуза'
};
const tabTitles = {
  settings: 'Настройки',
  documents: 'База документов',
  questions: 'База вопросов',
  rules: 'Правила',
  handoffs: 'Переданные вопросы',
  events: 'Журнал событий'
};
const providerLabels = { gemini: 'Gemini', groq: 'Groq' };
let configuredKeys = { gemini: false, groq: false };
let invalidKeys = { gemini: false, groq: false };
let savedProvider = 'gemini';

function showProviderSettings() {
  const provider = providerSelect.value;
  const providerName = providerLabels[provider];
  apiKeyInput.placeholder = `Вставьте ключ ${providerName}`;

  const keyMessage = invalidKeys[provider]
    ? `Сохранённый ключ ${providerName} содержит недопустимые символы. Вставьте действительный ключ заново.`
    : configuredKeys[provider]
      ? `Ключ ${providerName} сохранён. Для замены вставьте новый.`
      : `Ключ ${providerName} пока не добавлен.`;
  keyStatus.textContent = provider === savedProvider
    ? `Сейчас используется ${providerName}. ${keyMessage}`
    : `${keyMessage} Сохраните настройки, чтобы выбрать ${providerName}.`;
}

function switchTab(tab) {
  // Показываем одну секцию и подсвечиваем соответствующую кнопку навигации.
  activeTab = tab;
  document.querySelector('#admin-title').textContent = tabTitles[tab];
  document.querySelector('.admin-main').classList.toggle('handoff-wide', tab === 'handoffs' || tab === 'events');

  for (const section of Object.keys(tabTitles)) {
    document.querySelector(`#${section}-content`).hidden = tab !== section;
  }

  for (const button of document.querySelectorAll('[data-tab]')) {
    const active = button.dataset.tab === tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }

  // Данные вкладки запрашиваем при открытии, чтобы список был актуальным.
  if (tab === 'documents') loadDocuments().catch(() => { documentsStatus.textContent = 'Не удалось загрузить список документов.'; });
  if (tab === 'questions') loadQuestions().catch(() => { questionsStatus.textContent = 'Не удалось загрузить базу вопросов.'; });
  if (tab === 'rules') loadRules().catch(() => { rulesStatus.textContent = 'Не удалось загрузить правила.'; });
  if (tab === 'handoffs') refreshHandoffs();
  if (tab === 'events') loadEvents(true).catch(error => { eventStatus.textContent = error.message; });
}

// Журнал событий и сводка
async function loadEvents(reset = false) {
  // reset нужен при повторном входе во вкладку; «Показать ещё» продолжает
  // загрузку с nextEventOffset, не удаляя уже видимые строки.
  if (reset) {
    nextEventOffset = 0;
    eventRows.replaceChildren();
    eventStatus.textContent = '';
  }
  const response = await fetch(`/api/admin/events?offset=${nextEventOffset}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить журнал.');

  if (reset && !data.events.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5;
    cell.textContent = 'Событий пока нет.';
    row.append(cell);
    eventRows.append(row);
  }

  for (const eventEntry of data.events) {
    const row = document.createElement('tr');
    const values = [
      eventEntry.caseId,
      new Date(eventEntry.timestamp).toLocaleString('ru-RU'),
      eventEntry.activity,
      eventEntry.category,
      eventEntry.action
    ];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    eventRows.append(row);
  }

  nextEventOffset += data.events.length;
  document.querySelector('#event-more').hidden = nextEventOffset >= data.total;
}

async function loadEventSummary() {
  // Сводку запрашиваем только после нажатия кнопки, а не при каждом открытии журнала.
  const response = await fetch('/api/admin/events/summary');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить сводку.');
  const grid = document.querySelector('#event-summary-grid');
  grid.replaceChildren();
  const items = [
    ['Всего обращений', data.total],
    ...['Быт', 'Льготы', 'Поступление', 'Обучение'].map(category => [category, data.byCategory[category]]),
    ['За последнюю неделю', data.lastWeek],
    ['Передано поддержке', data.transferred]
  ];
  for (const [label, count] of items) {
    const summaryItem = document.createElement('div');
    summaryItem.className = 'event-summary-item';
    const number = document.createElement('span');
    number.className = 'event-summary-number';
    number.textContent = String(count);
    const caption = document.createElement('span');
    caption.className = 'event-summary-label';
    caption.textContent = label;
    summaryItem.append(number, caption);
    grid.append(summaryItem);
  }
}

document.querySelector('#event-summary-button').addEventListener('click', async () => {
  const panel = document.querySelector('#event-summary');
  if (!panel.hidden) {
    panel.hidden = true;
    return;
  }
  eventStatus.textContent = '';
  try {
    await loadEventSummary();
    panel.hidden = false;
  } catch (error) {
    eventStatus.textContent = error.message;
  }
});

document.querySelector('#event-more').addEventListener('click', () => {
  loadEvents().catch(error => { eventStatus.textContent = error.message; });
});

document.querySelector('#event-integrity-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  eventIntegrityStatus.className = 'event-integrity-status';
  eventIntegrityStatus.textContent = 'Проверяем целостность…';

  try {
    const response = await fetch('/api/admin/events/integrity');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось проверить журнал.');
    eventIntegrityStatus.textContent = `Результат isOk(): ${data.ok ? 'True' : 'False'}`;
    eventIntegrityStatus.classList.add(data.ok ? 'ok' : 'error');
  } catch (error) {
    eventIntegrityStatus.textContent = error.message || 'Не удалось проверить журнал.';
    eventIntegrityStatus.classList.add('error');
  } finally {
    button.disabled = false;
  }
});

// Правила агента
async function loadRules() {
  const response = await fetch('/api/admin/rules');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить правила.');
  document.querySelector('#rule-prohibitions').value = data.prohibitions;
  document.querySelector('#rule-instructions').value = data.instructions;
}

// Переданные специалисту чаты
function renderHandoffChat(chat) {
  document.querySelector('#handoff-empty').hidden = true;
  document.querySelector('#handoff-detail').hidden = false;
  document.querySelector('#handoff-name').textContent = `Посетитель #${chat.id}`;
  const reason = reasonLabels[chat.reason] || 'Передано специалисту';
  const state = chat.state === 'pending' ? 'Ожидает ответа' : 'Ответ отправлен';
  document.querySelector('#handoff-reason').textContent = `${reason} · ${state}`;
  const messagesElement = document.querySelector('#handoff-messages');
  // Новый чат открываем на последних сообщениях. При обновлении текущего чата
  // сохраняем позицию, если администратор читает старую часть переписки.
  const previousScrollTop = messagesElement.scrollTop;
  const nearBottom = displayedChatId !== chat.id
    || messagesElement.scrollHeight - previousScrollTop - messagesElement.clientHeight < 70;
  messagesElement.replaceChildren();

  for (const message of chat.messages) {
    const bubble = document.createElement('div');
    bubble.className = `handoff-message ${message.sender}`;
    const metadata = document.createElement('span');
    metadata.className = 'handoff-message-meta';
    const senderName = { user: 'Посетитель', assistant: 'Помощник', admin: 'Вы' }[message.sender];
    metadata.textContent = `${senderName} · ${new Date(message.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
    const messageText = document.createElement('span');
    messageText.textContent = message.text;
    bubble.append(metadata, messageText);
    messagesElement.append(bubble);
  }
  messagesElement.scrollTop = nearBottom ? messagesElement.scrollHeight : previousScrollTop;
  displayedChatId = chat.id;
}

async function loadSelectedHandoff() {
  if (!selectedChatId) {
    displayedChatId = null;
    document.querySelector('#handoff-empty').hidden = false;
    document.querySelector('#handoff-detail').hidden = true;
    return;
  }
  const chatId = selectedChatId;
  const response = await fetch(`/api/admin/handoffs/${chatId}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось открыть чат.');
  if (chatId !== selectedChatId) return;
  renderHandoffChat(data.chat);
}

async function loadHandoffs() {
  const response = await fetch('/api/admin/handoffs');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить чаты.');

  const listPanel = handoffList.closest('.handoff-list-panel');
  const previousListScrollTop = listPanel.scrollTop;
  handoffList.replaceChildren();
  document.querySelector('#handoff-count').textContent = String(data.chats.length);
  // Если выбранный чат исчез из ответа API, открываем первый доступный.
  if (!data.chats.some(chat => chat.id === selectedChatId)) selectedChatId = data.chats[0]?.id || null;
  if (!data.chats.length) {
    const empty = document.createElement('li');
    empty.className = 'handoff-list-empty';
    empty.textContent = 'Переданных вопросов пока нет.';
    handoffList.append(empty);
  }

  for (const chat of data.chats) {
    // Превью и статус собираем из данных API. Текст показываем через
    // textContent, чтобы содержимое сообщений не интерпретировалось как HTML.
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `handoff-list-button${chat.id === selectedChatId ? ' active' : ''}`;
    const topLine = document.createElement('span');
    topLine.className = 'handoff-list-top';
    const name = document.createElement('span');
    name.className = 'handoff-list-name';
    name.textContent = `Посетитель #${chat.id}`;
    const time = document.createElement('span');
    time.className = 'handoff-list-time';
    time.textContent = new Date(chat.updatedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    topLine.append(name, time);
    const preview = document.createElement('span');
    preview.className = 'handoff-list-preview';
    preview.textContent = `${chat.lastSender === 'admin' ? 'Вы: ' : ''}${chat.lastMessage || ''}`;
    const badge = document.createElement('span');
    badge.className = `handoff-badge ${chat.state}`;
    badge.textContent = chat.state === 'pending' ? 'Ожидает ответа' : 'Ответ отправлен';
    button.append(topLine, preview, badge);
    button.addEventListener('click', async () => {
      selectedChatId = chat.id;
      for (const otherButton of handoffList.querySelectorAll('button')) otherButton.classList.remove('active');
      button.classList.add('active');
      handoffStatus.textContent = '';
      try { await loadSelectedHandoff(); }
      catch (error) { handoffStatus.textContent = error.message; }
    });
    item.append(button);
    handoffList.append(item);
  }
  listPanel.scrollTop = previousListScrollTop;

  await loadSelectedHandoff();
}

async function refreshHandoffs() {
  // Чаты обновляются по таймеру только на открытой вкладке. Флаг не даёт
  // наложиться двум запросам, если предыдущий ещё не завершился.
  if (isLoadingHandoffs || activeTab !== 'handoffs' || settingsPanel.hidden) return;
  isLoadingHandoffs = true;
  try {
    await loadHandoffs();
  } catch (error) {
    handoffStatus.textContent = error.message || 'Не удалось обновить чаты.';
  } finally {
    isLoadingHandoffs = false;
  }
}

setInterval(refreshHandoffs, 4000);

// База примеров ответов
async function loadQuestions() {
  // После добавления и удаления перечитываем список, чтобы видеть порядок базы.
  const response = await fetch('/api/admin/questions');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить базу вопросов.');
  questionsList.replaceChildren();
  if (!data.questions.length) {
    const empty = document.createElement('li');
    empty.className = 'empty-documents';
    empty.textContent = 'Записей пока нет.';
    questionsList.append(empty);
    return;
  }
  for (const example of data.questions) {
    const item = document.createElement('li');
    item.className = 'document-item question-item';
    const details = document.createElement('div');
    const question = document.createElement('span');
    question.className = 'document-name';
    question.textContent = example.question;
    const answer = document.createElement('span');
    answer.className = 'question-answer';
    answer.textContent = example.answer;
    details.append(question, answer);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'delete-button';
    remove.textContent = 'Удалить';
    remove.addEventListener('click', () => removeQuestion(example));
    item.append(details, remove);
    questionsList.append(item);
  }
}

async function removeQuestion(example) {
  if (!confirm(`Удалить вопрос «${example.question}»?`)) return;
  questionsStatus.textContent = '';
  try {
    const response = await fetch(`/api/admin/questions/${example.id}`, { method: 'DELETE' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось удалить запись.');
    await loadQuestions();
    questionsStatus.textContent = 'Запись удалена.';
  } catch (error) { questionsStatus.textContent = error.message; }
}

// База документов
async function loadKnowledgeOverview() {
  const response = await fetch('/api/admin/knowledge');
  const overview = await response.json();
  if (!response.ok) throw new Error(overview.error || 'Не удалось загрузить тематические папки.');
  document.querySelector('#knowledge-count').textContent = `${overview.documents} исходных документов · ${overview.files} коротких файлов`;
  knowledgeOverviewElement.replaceChildren();

  for (const topic of overview.topics) {
    const folder = document.createElement('details');
    folder.className = 'knowledge-folder';
    const summary = document.createElement('summary');
    summary.textContent = `${topic.name} · ${topic.files.length} файлов`;
    const files = document.createElement('ul');
    files.className = 'knowledge-files';
    folder.append(summary, files);
    // Список внутри папки создаём только при открытии: большие приложения
    // содержат сотни частей, которые не нужны сразу на экране.
    folder.addEventListener('toggle', () => {
      if (!folder.open || files.childElementCount) return;
      for (const file of topic.files) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'knowledge-file-button';
        button.textContent = file.title;
        const source = document.createElement('small');
        source.textContent = `${file.sourceName} · ${file.chars} символов`;
        const preview = document.createElement('pre');
        preview.className = 'knowledge-preview';
        preview.hidden = true;
        button.addEventListener('click', async () => {
          if (preview.textContent) {
            preview.hidden = !preview.hidden;
            return;
          }
          try {
            const response = await fetch(`/api/admin/knowledge/file?path=${encodeURIComponent(file.path)}`);
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || 'Не удалось открыть файл.');
            preview.textContent = result.markdown;
            preview.hidden = false;
          } catch (error) {
            preview.textContent = error.message || 'Не удалось открыть файл.';
            preview.hidden = false;
          }
        });
        item.append(button, source, preview);
        files.append(item);
      }
    });
    knowledgeOverviewElement.append(folder);
  }
}

async function loadDocuments() {
  // Метаданные показываем без извлечённого текста: он нужен только серверу чата.
  const response = await fetch('/api/admin/documents');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить документы.');
  documentsList.replaceChildren();
  if (!data.documents.length) {
    const empty = document.createElement('li');
    empty.className = 'empty-documents';
    empty.textContent = 'Документов пока нет.';
    documentsList.append(empty);
  } else {
    for (const documentData of data.documents) {
      const item = document.createElement('li');
      item.className = 'document-item';
      const details = document.createElement('div');
      const name = document.createElement('span');
      name.className = 'document-name';
      name.textContent = documentData.name;
      const meta = document.createElement('span');
      meta.className = 'document-meta';
      meta.textContent = `${new Date(documentData.addedAt).toLocaleDateString('ru-RU')} · ${(documentData.size / 1024).toFixed(0)} КБ`;
      details.append(name, meta);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'delete-button';
      remove.textContent = 'Удалить';
      remove.addEventListener('click', () => removeDocument(documentData));
      item.append(details, remove);
      documentsList.append(item);
    }
  }
  await loadKnowledgeOverview();
}

async function removeDocument(documentData) {
  if (!confirm(`Удалить «${documentData.name}» из базы документов?`)) return;
  documentsStatus.textContent = '';
  try {
    const response = await fetch(`/api/admin/documents/${documentData.id}`, { method: 'DELETE' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось удалить документ.');
    await loadDocuments();
    documentsStatus.textContent = 'Документ удалён.';
  } catch (error) { documentsStatus.textContent = error.message; }
}

async function loadSettings() {
  // Ключи с сервера не возвращаются: API сообщает только, какие сохранены.
  const response = await fetch('/api/admin/settings');
  if (!response.ok) {
    loginPanel.hidden = false;
    settingsPanel.hidden = true;
    return;
  }
  const data = await response.json();
  loginPanel.hidden = true;
  settingsPanel.hidden = false;
  if (!data.keysConfigured || !Object.hasOwn(providerLabels, data.provider)) {
    document.querySelector('#settings-form button').disabled = true;
    keyStatus.textContent = 'Обновите сервер, чтобы настроить Groq.';
    throw new Error('Сервер работает со старой версией. Перезапустите npm start и обновите страницу.');
  }
  document.querySelector('#settings-form button').disabled = false;
  configuredKeys = data.keysConfigured;
  invalidKeys = data.invalidKeys || { gemini: false, groq: false };
  savedProvider = data.provider;
  providerSelect.value = savedProvider;
  apiKeyInput.value = '';
  showProviderSettings();
}

// Обработчики форм и кнопок администратора
for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click', () => switchTab(button.dataset.tab));
}

providerSelect.addEventListener('change', () => {
  apiKeyInput.value = '';
  settingsStatus.textContent = '';
  showProviderSettings();
});

document.querySelector('#login-form').addEventListener('submit', async event => {
  event.preventDefault();
  loginStatus.textContent = '';
  const form = event.currentTarget;
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const response = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: form.querySelector('#username').value, password: form.querySelector('#password').value })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    form.reset();
    await loadSettings();
    switchTab('settings');
  } catch (error) {
    loginStatus.textContent = error.message || 'Не удалось войти.';
  } finally { button.disabled = false; }
});

document.querySelector('#documents-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const fileInput = document.querySelector('#document-files');
  const files = [...fileInput.files];
  if (!files.length) return;
  const button = form.querySelector('button');
  button.disabled = true;
  documentsStatus.textContent = 'Загружаем документы…';
  const errors = [];
  let addedCount = 0;
  try {
    // Файлы отправляются по одному, чтобы ошибка одного документа не мешала
    // загрузить остальные. В конце показываем число успехов и список ошибок.
    for (const file of files) {
      try {
        const response = await fetch('/api/admin/documents', {
          method: 'POST',
          headers: { 'X-File-Name': encodeURIComponent(file.name) },
          body: file
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Не удалось загрузить файл.');
        addedCount += 1;
      } catch (error) { errors.push(`${file.name}: ${error.message}`); }
    }
    fileInput.value = '';
    await loadDocuments();
    documentsStatus.textContent = [addedCount ? `Добавлено документов: ${addedCount}.` : '', ...errors].filter(Boolean).join(' ');
  } catch (error) {
    documentsStatus.textContent = error.message || 'Не удалось обновить список документов.';
  } finally { button.disabled = false; }
});

document.querySelector('#questions-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  button.disabled = true;
  questionsStatus.textContent = '';
  try {
    const response = await fetch('/api/admin/questions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: document.querySelector('#example-question').value,
        answer: document.querySelector('#example-answer').value
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось добавить запись.');
    form.reset();
    await loadQuestions();
    questionsStatus.textContent = 'Запись добавлена.';
  } catch (error) {
    questionsStatus.textContent = error.message || 'Не удалось добавить запись.';
  } finally { button.disabled = false; }
});

document.querySelector('#rules-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  rulesStatus.textContent = '';
  try {
    const response = await fetch('/api/admin/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prohibitions: document.querySelector('#rule-prohibitions').value,
        instructions: document.querySelector('#rule-instructions').value
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось сохранить правила.');
    rulesStatus.textContent = 'Правила сохранены.';
  } catch (error) { rulesStatus.textContent = error.message || 'Не удалось сохранить правила.'; }
  finally { button.disabled = false; }
});

document.querySelector('#handoff-reply-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!selectedChatId) return;
  const chatId = selectedChatId;
  const form = event.currentTarget;
  const input = document.querySelector('#handoff-reply');
  const text = input.value.trim();
  if (!text) return;
  const button = form.querySelector('button');
  button.disabled = true;
  handoffStatus.textContent = '';
  try {
    const response = await fetch(`/api/admin/handoffs/${chatId}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось отправить ответ.');
    // После ответа обновляем открытую переписку и список со статусом чата.
    if (selectedChatId === chatId) {
      input.value = '';
      renderHandoffChat(data.chat);
    }
    await loadHandoffs();
    handoffStatus.textContent = `Ответ отправлен посетителю #${chatId}.`;
  } catch (error) { handoffStatus.textContent = error.message; }
  finally { button.disabled = false; }
});

document.querySelector('#settings-form').addEventListener('submit', async event => {
  event.preventDefault();
  settingsStatus.textContent = '';
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const response = await fetch('/api/admin/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: providerSelect.value, apiKey: apiKeyInput.value })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    await loadSettings();
    settingsStatus.textContent = 'Настройки сохранены.';
  } catch (error) {
    settingsStatus.textContent = error.message || 'Не удалось сохранить ключ.';
  } finally { button.disabled = false; }
});

document.querySelector('#logout-button').addEventListener('click', async () => {
  await fetch('/api/admin/logout', { method: 'POST' });
  settingsStatus.textContent = '';
  await loadSettings();
});

loadSettings().catch(error => {
  if (settingsPanel.hidden) loginStatus.textContent = 'Не удалось подключиться к серверу.';
  else settingsStatus.textContent = error.message;
});
