const loginPanel = document.querySelector('#login-panel');
const settingsPanel = document.querySelector('#settings-panel');
const loginStatus = document.querySelector('#login-status');
const settingsStatus = document.querySelector('#settings-status');
const keyStatus = document.querySelector('#key-status');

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
  } catch (error) {
    loginStatus.textContent = error.message || 'Не удалось войти.';
  } finally { button.disabled = false; }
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
