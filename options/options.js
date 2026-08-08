/**
 * Options page — API configuration with validation.
 */
const elements = {
  apiKey: document.getElementById('apiKey'),
  endpoint: document.getElementById('endpoint'),
  model: document.getElementById('model'),
  temperature: document.getElementById('temperature'),
  maxTokens: document.getElementById('maxTokens'),
  saveBtn: document.getElementById('saveBtn'),
  testBtn: document.getElementById('testBtn'),
  toggleKeyBtn: document.getElementById('toggleKeyBtn'),
  statusMsg: document.getElementById('statusMsg'),
  form: document.getElementById('optionsForm')
};

/** Load config */
async function loadConfig() {
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_CONFIG' });
    const cfg = resp.config || {};
    elements.apiKey.value = cfg.apiKey || '';
    elements.endpoint.value = cfg.endpoint || 'https://api.openai.com/v1/chat/completions';
    elements.model.value = cfg.model || 'gpt-4o-mini';
    elements.temperature.value = cfg.temperature ?? 0.3;
    elements.maxTokens.value = cfg.maxTokens ?? 512;
  } catch (err) {
    showStatus('加载配置失败: ' + err.message, 'error');
  }
}

/** Clear all aria-invalid attributes and remove custom validity */
function clearValidation() {
  for (const el of [elements.apiKey, elements.endpoint, elements.model, elements.temperature, elements.maxTokens]) {
    el.removeAttribute('aria-invalid');
  }
}

/** Validate config before save. Returns { error, field } or null. */
function validateConfig(config, requireApiKey) {
  if (requireApiKey && !config.apiKey) {
    return { error: '请先填写 API Key', field: 'apiKey' };
  }

  // Endpoint must be valid http/https URL
  try {
    const u = new URL(config.endpoint);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { error: 'API 端点仅支持 http/https 协议', field: 'endpoint' };
    }
  } catch (_) {
    return { error: 'API 端点格式无效，请输入完整 URL', field: 'endpoint' };
  }

  // Temperature 0-2
  if (typeof config.temperature !== 'number' || isNaN(config.temperature) ||
      config.temperature < 0 || config.temperature > 2) {
    return { error: 'Temperature 必须在 0-2 之间', field: 'temperature' };
  }

  // MaxTokens 100-4096
  if (!Number.isInteger(config.maxTokens) || config.maxTokens < 100 || config.maxTokens > 4096) {
    return { error: 'Max Tokens 必须在 100-4096 之间', field: 'maxTokens' };
  }

  return null;
}

/** Set buttons disabled/enabled in tandem */
function setButtonsDisabled(disabled) {
  elements.saveBtn.disabled = disabled;
  elements.testBtn.disabled = disabled;
}

/** Save config */
async function saveConfig() {
  const config = {
    apiKey: elements.apiKey.value.trim(),
    endpoint: elements.endpoint.value.trim() || 'https://api.openai.com/v1/chat/completions',
    model: elements.model.value.trim() || 'gpt-4o-mini',
    temperature: parseFloat(elements.temperature.value),
    maxTokens: parseInt(elements.maxTokens.value, 10)
  };

  clearValidation();

  const result = validateConfig(config, false);
  if (result) {
    showStatus(result.error, 'error');
    const fieldEl = elements[result.field];
    if (fieldEl) {
      fieldEl.setAttribute('aria-invalid', 'true');
      fieldEl.focus();
    }
    return;
  }

  setButtonsDisabled(true);
  try {
    const resp = await chrome.runtime.sendMessage({
      type: 'SAVE_CONFIG',
      config
    });
    if (resp.success) {
      showStatus('配置已保存', 'success');
    } else {
      showStatus('保存失败: ' + (resp.error || '未知错误'), 'error');
    }
  } catch (e) {
    showStatus('保存失败: ' + e.message, 'error');
  } finally {
    setButtonsDisabled(false);
  }
}

/** Test API connection */
async function testConnection() {
  const config = {
    apiKey: elements.apiKey.value.trim(),
    endpoint: elements.endpoint.value.trim(),
    model: elements.model.value.trim(),
    temperature: parseFloat(elements.temperature.value),
    maxTokens: parseInt(elements.maxTokens.value, 10)
  };

  clearValidation();

  const result = validateConfig(config, true);
  if (result) {
    showStatus(result.error, 'error');
    const fieldEl = elements[result.field];
    if (fieldEl) {
      fieldEl.setAttribute('aria-invalid', 'true');
      fieldEl.focus();
    }
    return;
  }

  setButtonsDisabled(true);
  elements.testBtn.textContent = '测试中...';
  showStatus('', '');

  try {
    const resp = await chrome.runtime.sendMessage({ type: 'TEST_API', config });
    if (resp.success) {
      showStatus(`连接成功 — 模型: ${resp.data?.model || config.model}`, 'success');
    } else {
      showStatus('连接失败: ' + (resp.error || '未知错误'), 'error');
    }
  } catch (e) {
    showStatus('连接失败: ' + e.message, 'error');
  } finally {
    setButtonsDisabled(false);
    elements.testBtn.textContent = '测试连接';
  }
}

/** Show status message */
function showStatus(msg, type) {
  elements.statusMsg.textContent = msg;
  elements.statusMsg.className = `status-msg ${type}`;
  if (msg) {
    elements.statusMsg.classList.remove('hidden');
  } else {
    elements.statusMsg.classList.add('hidden');
  }

  if (type === 'success') {
    setTimeout(() => {
      elements.statusMsg.classList.add('hidden');
    }, 4000);
  }
}

// Events
elements.form.addEventListener('submit', (e) => {
  e.preventDefault();
  saveConfig();
});
elements.testBtn.addEventListener('click', testConnection);
elements.toggleKeyBtn.addEventListener('click', () => {
  const input = elements.apiKey;
  const isPassword = input.type === 'password';
  input.type = isPassword ? 'text' : 'password';
  elements.toggleKeyBtn.textContent = isPassword ? '\u{1F648}' : '\u{1F441}';
  elements.toggleKeyBtn.setAttribute('aria-label', isPassword ? '隐藏密钥' : '显示密钥');
  elements.toggleKeyBtn.setAttribute('aria-pressed', String(isPassword));
});

// Init
loadConfig();
