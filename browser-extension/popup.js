const statusLine = document.getElementById('status');
const form = document.getElementById('connect');
const disconnect = document.getElementById('disconnect');
const submit = document.getElementById('submit');

function render(state) {
  if (state.error) {
    statusLine.textContent = state.error;
    return;
  }
  form.hidden = state.paired;
  disconnect.hidden = !state.paired;
  if (!state.paired) {
    statusLine.textContent = '在 Sigma Desk 浏览器设置中生成连接码。';
    return;
  }
  if (state.online) {
    statusLine.textContent = '已连接 · ' + state.profile;
  } else if (state.statusError && /解除配对|撤销|未通过验证/.test(state.statusError)) {
    statusLine.textContent = state.statusError;
  } else {
    statusLine.textContent = '已配对。打开 Sigma Desk 后会自动重连。';
  }
}

async function send(message) {
  try {
    render(await chrome.runtime.sendMessage(message));
  } catch {
    statusLine.textContent = '无法连接。请检查 Sigma Desk 是否已打开。';
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  submit.disabled = true;
  await send({ action: 'pair', code: document.getElementById('code').value, profile: document.getElementById('profile').value });
  submit.disabled = false;
});
disconnect.addEventListener('click', () => void send({ action: 'disconnect' }));
void send({ action: 'status' });
