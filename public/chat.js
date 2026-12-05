const form = document.querySelector('#chat-form');
const input = document.querySelector('#question');
const messagesElement = document.querySelector('#messages');
const emptyState = document.querySelector('#empty-state');
const status = document.querySelector('#chat-status');
const sendButton = document.querySelector('#send-button');
let lastMessageId = 0;
let sending = false;
let firstLoad;

function showStatus(text, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function appendMessage(sender, text, sources = []) {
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
  if (!snapshot.messages.length && !emptyState.isConnected) messagesElement.append(emptyState);
  for (const message of snapshot.messages) {
    if (message.id <= lastMessageId) continue;
    appendMessage(message.sender, message.text, message.sources || []);
    lastMessageId = message.id;
  }
  if (snapshot.state === 'pending') showStatus('Ожидаем ответа специалиста. Вы можете дополнить вопрос.');
  else if (snapshot.state === 'answered') showStatus('Специалист ответил. Вы можете написать ещё одно сообщение.');
  else showStatus('');
}

async function refreshHistory() {
  if (sending) return;
  try {
    const response = await fetch('/api/chat/history');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось обновить чат.');
    applySnapshot(data);
  } catch (error) { showStatus(error.message || 'Не удалось обновить чат.', true); }
}

input.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const question = input.value.trim();
  if (!question || sending) return;
  sending = true;
  sendButton.disabled = true;
  await firstLoad;
  input.value = '';
  showStatus('');
  const optimistic = appendMessage('user', question);
  const pending = appendMessage('assistant', 'Пишу ответ…');
  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: question })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось отправить вопрос.');
    optimistic.remove();
    pending.remove();
    applySnapshot(data);
  } catch (error) {
    optimistic.remove();
    pending.remove();
    sending = false;
    await refreshHistory();
    showStatus(error.message || 'Не удалось отправить вопрос.', true);
  } finally {
    sending = false;
    sendButton.disabled = false;
    input.focus();
  }
});

firstLoad = refreshHistory();
setInterval(refreshHistory, 4000);
