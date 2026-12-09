const chatForm = document.querySelector('#chat-form');
const questionInput = document.querySelector('#question');
const messagesElement = document.querySelector('#messages');
const emptyState = document.querySelector('#empty-state');
const statusElement = document.querySelector('#chat-status');
const sendButton = document.querySelector('#send-button');
let lastMessageId = 0;
let isSending = false;
let initialHistoryLoad;

// Пустое сообщение очищает подсказку; ошибки подсвечиваются отдельным классом.
function showStatus(text, error = false) {
  statusElement.textContent = text;
  statusElement.classList.toggle('error', error);
}

function appendMessage(sender, text, sources = []) {
  // Сообщение администратора выглядит как ответ, но имеет подпись «Специалист».
  emptyState.remove();
  const row = document.createElement('div');
  row.className = `message-row ${sender === 'user' ? 'user' : 'assistant'}`;

  if (sender === 'admin') {
    const label = document.createElement('span');
    label.className = 'message-sender';
    label.textContent = 'Специалист';
    row.append(label);
  }
  const bubble = document.createElement('div');
  bubble.className = 'message-bubble';
  bubble.textContent = text;
  row.append(bubble);

  if (sources.length) {
    const sourceLine = document.createElement('div');
    sourceLine.className = 'message-sources';
    sourceLine.textContent = `Источник: ${[...new Set(sources)].join(', ')}`;
    row.append(sourceLine);
  }
  messagesElement.append(row);
  messagesElement.scrollTop = messagesElement.scrollHeight;
  return row;
}

function applySnapshot(snapshot) {
  // Сервер присылает всю историю. lastMessageId отмечает уже показанную часть.
  if (!snapshot.messages.length && !emptyState.isConnected) messagesElement.append(emptyState);

  // Опрос истории может вернуть уже показанные сообщения. Добавляем только новые.
  for (const message of snapshot.messages) {
    if (message.id <= lastMessageId) continue;
    appendMessage(message.sender, message.text, message.sources || []);
    lastMessageId = message.id;
  }

  if (snapshot.state === 'pending') showStatus('Ожидаем ответа специалиста. Вы можете дополнить вопрос.');
  else if (snapshot.state === 'answered') showStatus('Специалист ответил. Новые вопросы снова обрабатывает помощник.');
  else showStatus('');
}

async function refreshHistory() {
  // Пока отправляем вопрос, ответ POST сам принесёт новую историю. Параллельный
  // опрос мог бы обновить экран в середине временного состояния «Пишу ответ…».
  if (isSending) return;
  try {
    const response = await fetch('/api/chat/history');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось обновить чат.');
    applySnapshot(data);
  } catch (error) { showStatus(error.message || 'Не удалось обновить чат.', true); }
}

questionInput.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    chatForm.requestSubmit();
  }
});

chatForm.addEventListener('submit', async event => {
  event.preventDefault();
  const question = questionInput.value.trim();
  if (!question || isSending) return;
  isSending = true;
  sendButton.disabled = true;
  // Дожидаемся первого чтения истории, чтобы сохранить порядок сообщений.
  await initialHistoryLoad;
  questionInput.value = '';
  showStatus('');

  // Показываем вопрос сразу, пока сервер готовит ответ.
  const optimisticMessage = appendMessage('user', question);
  const pendingMessage = appendMessage('assistant', 'Пишу ответ…');
  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: question })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось отправить вопрос.');
    optimisticMessage.remove();
    pendingMessage.remove();
    // Заменяем временные сообщения подтверждённой историей сервера.
    applySnapshot(data);
  } catch (error) {
    optimisticMessage.remove();
    pendingMessage.remove();
    isSending = false;
    // Вопрос мог сохраниться на сервере даже при ошибке ответа HTTP.
    await refreshHistory();
    showStatus(error.message || 'Не удалось отправить вопрос.', true);
  } finally {
    isSending = false;
    sendButton.disabled = false;
    questionInput.focus();
  }
});

initialHistoryLoad = refreshHistory();
setInterval(refreshHistory, 4000);
