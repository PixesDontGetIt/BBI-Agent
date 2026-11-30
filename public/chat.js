const form = document.querySelector('#chat-form');
const input = document.querySelector('#question');
const messagesElement = document.querySelector('#messages');
const emptyState = document.querySelector('#empty-state');
const status = document.querySelector('#chat-status');
const sendButton = document.querySelector('#send-button');
const messages = [];

function appendMessage(role, text) {
  emptyState.remove();
  const row = document.createElement('div');
  row.className = `message-row ${role}`;
  const bubble = document.createElement('div');
  bubble.className = 'message-bubble';
  bubble.textContent = text;
  row.append(bubble);
  messagesElement.append(row);
  messagesElement.scrollTop = messagesElement.scrollHeight;
  return row;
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
  if (!question || sendButton.disabled) return;
  messages.push({ role: 'user', text: question });
  appendMessage('user', question);
  input.value = '';
  status.textContent = '';
  sendButton.disabled = true;
  const pending = appendMessage('assistant', 'Пишу ответ…');
  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: messages.slice(-19) })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Не удалось получить ответ.');
    pending.querySelector('.message-bubble').textContent = data.answer;
    if (Array.isArray(data.sources) && data.sources.length) {
      const sources = document.createElement('div');
      sources.className = 'message-sources';
      sources.textContent = `Источник: ${[...new Set(data.sources)].join(', ')}`;
      pending.append(sources);
    }
    messages.push({ role: 'assistant', text: data.answer });
  } catch (error) {
    pending.remove();
    messages.pop();
    status.textContent = error.message;
  } finally {
    sendButton.disabled = false;
    input.focus();
  }
});
