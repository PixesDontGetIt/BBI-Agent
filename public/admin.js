const loginPanel = document.querySelector('#login-panel');
const settingsPanel = document.querySelector('#settings-panel');
const loginStatus = document.querySelector('#login-status');
const settingsStatus = document.querySelector('#settings-status');
const keyStatus = document.querySelector('#key-status');
const documentsStatus = document.querySelector('#documents-status');
const documentsList = document.querySelector('#documents-list');
const questionsStatus = document.querySelector('#questions-status');
const questionsList = document.querySelector('#questions-list');
const rulesStatus = document.querySelector('#rules-status');
const handoffList = document.querySelector('#handoff-list');
const handoffStatus = document.querySelector('#handoff-status');
const eventRows = document.querySelector('#event-rows');
const eventStatus = document.querySelector('#event-status');
let eventOffset = 0;
let activeTab = 'settings';
let selectedChatId = null;
let handoffLoading = false;
const reasonLabels = { insufficient: 'Не хватило информации для ответа', request: 'Посетитель попросил специалиста', abuse: 'Нецензурное оскорбление вуза' };

function switchTab(tab) {
  activeTab = tab;
  document.querySelector('#admin-title').textContent = { settings: 'Настройки', documents: 'База документов', questions: 'База вопросов', rules: 'Правила', handoffs: 'Переданные вопросы', events: 'Журнал событий' }[tab];
  document.querySelector('.admin-main').classList.toggle('handoff-wide', tab === 'handoffs' || tab === 'events');
  document.querySelector('#settings-content').hidden = tab !== 'settings';
  document.querySelector('#documents-content').hidden = tab !== 'documents';
  document.querySelector('#questions-content').hidden = tab !== 'questions';
  document.querySelector('#rules-content').hidden = tab !== 'rules';
  document.querySelector('#handoffs-content').hidden = tab !== 'handoffs';
  document.querySelector('#events-content').hidden = tab !== 'events';
  for (const button of document.querySelectorAll('[data-tab]')) {
    const active = button.dataset.tab === tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (tab === 'documents') loadDocuments().catch(() => { documentsStatus.textContent = 'Не удалось загрузить список документов.'; });
  if (tab === 'questions') loadQuestions().catch(() => { questionsStatus.textContent = 'Не удалось загрузить базу вопросов.'; });
  if (tab === 'rules') loadRules().catch(() => { rulesStatus.textContent = 'Не удалось загрузить правила.'; });
  if (tab === 'handoffs') refreshHandoffs();
  if (tab === 'events') loadEvents(true).catch(error => { eventStatus.textContent = error.message; });
}

async function loadEvents(reset = false) {
  if (reset) {
    eventOffset = 0;
    eventRows.replaceChildren();
    eventStatus.textContent = '';
  }
  const response = await fetch(`/api/admin/events?offset=${eventOffset}`);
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
  for (const entry of data.events) {
    const row = document.createElement('tr');
    const values = [entry.caseId, new Date(entry.timestamp).toLocaleString('ru-RU'), entry.activity, entry.category, entry.action];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    eventRows.append(row);
  }
  eventOffset += data.events.length;
  document.querySelector('#event-more').hidden = eventOffset >= data.total;
}

async function loadEventSummary() {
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
    const item = document.createElement('div');
    item.className = 'event-summary-item';
    const number = document.createElement('span');
    number.className = 'event-summary-number';
    number.textContent = String(count);
    const caption = document.createElement('span');
    caption.className = 'event-summary-label';
    caption.textContent = label;
    item.append(number, caption);
    grid.append(item);
  }
}

document.querySelector('#event-summary-button').addEventListener('click', async () => {
  const panel = document.querySelector('#event-summary');
  if (!panel.hidden) { panel.hidden = true; return; }
  eventStatus.textContent = '';
  try { await loadEventSummary(); panel.hidden = false; }
  catch (error) { eventStatus.textContent = error.message; }
});

document.querySelector('#event-more').addEventListener('click', () => {
  loadEvents().catch(error => { eventStatus.textContent = error.message; });
});

async function loadRules() {
  const response = await fetch('/api/admin/rules');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить правила.');
  document.querySelector('#rule-prohibitions').value = data.prohibitions;
  document.querySelector('#rule-instructions').value = data.instructions;
}

function renderHandoffChat(chat) {
  document.querySelector('#handoff-empty').hidden = true;
  document.querySelector('#handoff-detail').hidden = false;
  document.querySelector('#handoff-name').textContent = `Посетитель #${chat.id}`;
  document.querySelector('#handoff-reason').textContent = `${reasonLabels[chat.reason] || 'Передано специалисту'} · ${chat.state === 'pending' ? 'Ожидает ответа' : 'Ответ отправлен'}`;
  const messages = document.querySelector('#handoff-messages');
  const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 70;
  messages.replaceChildren();
  for (const entry of chat.messages) {
    const bubble = document.createElement('div');
    bubble.className = `handoff-message ${entry.sender}`;
    const meta = document.createElement('span');
    meta.className = 'handoff-message-meta';
    const who = { user: 'Посетитель', assistant: 'Помощник', admin: 'Вы' }[entry.sender];
    meta.textContent = `${who} · ${new Date(entry.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
    const text = document.createElement('span');
    text.textContent = entry.text;
    bubble.append(meta, text);
    messages.append(bubble);
  }
  if (nearBottom) messages.scrollTop = messages.scrollHeight;
}

async function loadSelectedHandoff() {
  if (!selectedChatId) {
    document.querySelector('#handoff-empty').hidden = false;
    document.querySelector('#handoff-detail').hidden = true;
    return;
  }
  const response = await fetch(`/api/admin/handoffs/${selectedChatId}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось открыть чат.');
  renderHandoffChat(data.chat);
}

async function loadHandoffs() {
  const response = await fetch('/api/admin/handoffs');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить чаты.');
  handoffList.replaceChildren();
  document.querySelector('#handoff-count').textContent = String(data.chats.length);
  if (!data.chats.some(chat => chat.id === selectedChatId)) selectedChatId = data.chats[0]?.id || null;
  if (!data.chats.length) {
    const empty = document.createElement('li');
    empty.className = 'handoff-list-empty';
    empty.textContent = 'Переданных вопросов пока нет.';
    handoffList.append(empty);
  }
  for (const chat of data.chats) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `handoff-list-button${chat.id === selectedChatId ? ' active' : ''}`;
    const top = document.createElement('span');
    top.className = 'handoff-list-top';
    const name = document.createElement('span');
    name.className = 'handoff-list-name';
    name.textContent = `Посетитель #${chat.id}`;
    const time = document.createElement('span');
    time.className = 'handoff-list-time';
    time.textContent = new Date(chat.updatedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    top.append(name, time);
    const preview = document.createElement('span');
    preview.className = 'handoff-list-preview';
    preview.textContent = `${chat.lastSender === 'admin' ? 'Вы: ' : ''}${chat.lastMessage || ''}`;
    const badge = document.createElement('span');
    badge.className = `handoff-badge ${chat.state}`;
    badge.textContent = chat.state === 'pending' ? 'Ожидает ответа' : 'Ответ отправлен';
    button.append(top, preview, badge);
    button.addEventListener('click', async () => {
      selectedChatId = chat.id;
      for (const other of handoffList.querySelectorAll('button')) other.classList.remove('active');
      button.classList.add('active');
      handoffStatus.textContent = '';
      try { await loadSelectedHandoff(); }
      catch (error) { handoffStatus.textContent = error.message; }
    });
    item.append(button);
    handoffList.append(item);
  }
  await loadSelectedHandoff();
}

async function refreshHandoffs() {
  if (handoffLoading || activeTab !== 'handoffs' || document.querySelector('#settings-panel').hidden) return;
  handoffLoading = true;
  try { await loadHandoffs(); }
  catch (error) { handoffStatus.textContent = error.message || 'Не удалось обновить чаты.'; }
  finally { handoffLoading = false; }
}

setInterval(refreshHandoffs, 4000);

async function loadQuestions() {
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
  for (const entry of data.questions) {
    const item = document.createElement('li');
    item.className = 'document-item question-item';
    const details = document.createElement('div');
    const question = document.createElement('span');
    question.className = 'document-name';
    question.textContent = entry.question;
    const answer = document.createElement('span');
    answer.className = 'question-answer';
    answer.textContent = entry.answer;
    details.append(question, answer);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'delete-button';
    remove.textContent = 'Удалить';
    remove.addEventListener('click', () => removeQuestion(entry));
    item.append(details, remove);
    questionsList.append(item);
  }
}

async function removeQuestion(entry) {
  if (!confirm(`Удалить вопрос «${entry.question}»?`)) return;
  questionsStatus.textContent = '';
  try {
    const response = await fetch(`/api/admin/questions/${entry.id}`, { method: 'DELETE' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось удалить запись.');
    await loadQuestions();
    questionsStatus.textContent = 'Запись удалена.';
  } catch (error) { questionsStatus.textContent = error.message; }
}

async function loadDocuments() {
  const response = await fetch('/api/admin/documents');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить документы.');
  documentsList.replaceChildren();
  if (!data.documents.length) {
    const empty = document.createElement('li');
    empty.className = 'empty-documents';
    empty.textContent = 'Документов пока нет.';
    documentsList.append(empty);
    return;
  }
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
  const response = await fetch('/api/admin/settings');
  if (!response.ok) {
    loginPanel.hidden = false;
    settingsPanel.hidden = true;
    return;
  }
  const data = await response.json();
  loginPanel.hidden = true;
  settingsPanel.hidden = false;
  keyStatus.textContent = data.configured ? 'Ключ сохранён. Чтобы заменить его, вставьте новый.' : 'Ключ пока не добавлен.';
}

for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click', () => switchTab(button.dataset.tab));
}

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
  const input = document.querySelector('#document-files');
  const files = [...input.files];
  if (!files.length) return;
  const button = form.querySelector('button');
  button.disabled = true;
  documentsStatus.textContent = 'Загружаем документы…';
  const errors = [];
  let added = 0;
  try {
    for (const file of files) {
      try {
        const response = await fetch('/api/admin/documents', {
          method: 'POST',
          headers: { 'X-File-Name': encodeURIComponent(file.name) },
          body: file
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Не удалось загрузить файл.');
        added += 1;
      } catch (error) { errors.push(`${file.name}: ${error.message}`); }
    }
    input.value = '';
    await loadDocuments();
    documentsStatus.textContent = [added ? `Добавлено документов: ${added}.` : '', ...errors].filter(Boolean).join(' ');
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
  const form = event.currentTarget;
  const input = document.querySelector('#handoff-reply');
  const text = input.value.trim();
  if (!text) return;
  const button = form.querySelector('button');
  button.disabled = true;
  handoffStatus.textContent = '';
  try {
    const response = await fetch(`/api/admin/handoffs/${selectedChatId}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось отправить ответ.');
    input.value = '';
    renderHandoffChat(data.chat);
    await loadHandoffs();
    handoffStatus.textContent = 'Ответ отправлен.';
  } catch (error) { handoffStatus.textContent = error.message; }
  finally { button.disabled = false; }
});

document.querySelector('#settings-form').addEventListener('submit', async event => {
  event.preventDefault();
  settingsStatus.textContent = '';
  const input = document.querySelector('#api-key');
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const response = await fetch('/api/admin/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: input.value })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    input.value = '';
    keyStatus.textContent = 'Ключ сохранён. Чтобы заменить его, вставьте новый.';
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

loadSettings().catch(() => { loginStatus.textContent = 'Не удалось подключиться к серверу.'; });
