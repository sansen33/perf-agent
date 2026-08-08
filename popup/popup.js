/**
 * Popup script — fires a scan and stays open showing progress until completion.
 */
const scanBtn = document.getElementById('scanBtn');
const statusEl = document.getElementById('status');
const statusText = document.getElementById('statusText');
const errorEl = document.getElementById('error');
const configBtn = document.getElementById('configBtn');
const pageHint = document.getElementById('pageHint');

let activeTabId = null;

async function startScan() {
  scanBtn.disabled = true;
  statusEl.classList.remove('hidden');
  statusEl.setAttribute('aria-busy', 'true');
  errorEl.classList.add('hidden');

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab?.id) throw new Error('无法获取当前标签页');
    activeTabId = tab.id;

    // Reject unscannable URLs before sending SCAN_PAGE
    if (!RuntimeUtils.isScannableUrl(tab.url)) {
      errorEl.textContent = '当前页面无法扫描';
      errorEl.classList.remove('hidden');
      statusEl.classList.add('hidden');
      statusEl.setAttribute('aria-busy', 'false');
      scanBtn.disabled = false;
      errorEl.focus();
      return;
    }

    // Show hostname
    let hostname = '';
    try { hostname = new URL(tab.url).hostname; } catch (_) {}
    pageHint.textContent = hostname ? `正在检查 ${hostname}` : '当前页面';

    chrome.runtime.sendMessage(RuntimeUtils.buildScanMessage(activeTabId), (response) => {
      if (chrome.runtime.lastError) {
        // Connection lost (service worker may have restarted)
        errorEl.textContent = '扩展通信失败，请重新打开弹窗';
        errorEl.classList.remove('hidden');
        statusEl.classList.add('hidden');
        statusEl.setAttribute('aria-busy', 'false');
        scanBtn.disabled = false;
        return;
      }
      if (response?.success) {
        window.close();
      } else {
        errorEl.textContent = response?.error || '扫描失败';
        errorEl.classList.remove('hidden');
        statusEl.classList.add('hidden');
        statusEl.setAttribute('aria-busy', 'false');
        scanBtn.disabled = false;
      }
    });

    // Start with collecting stage
    statusText.textContent = hostname
      ? `正在采集 ${hostname} 的性能数据...`
      : '正在采集性能数据...';

  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.classList.remove('hidden');
    statusEl.classList.add('hidden');
    statusEl.setAttribute('aria-busy', 'false');
    scanBtn.disabled = false;
  }
}

// Listen for progress updates from background
chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== 'SCAN_PROGRESS') return;
  if (message.tabId !== activeTabId) return;

  const stageLabels = {
    collecting: '正在采集性能数据...',
    analyzing: '正在 AI 分析...',
    opening: '正在打开报告...'
  };
  statusText.textContent = stageLabels[message.stage] || stageLabels.collecting;
});

scanBtn.addEventListener('click', startScan);
configBtn.addEventListener('click', async () => {
  try {
    await chrome.runtime.openOptionsPage();
  } catch {
    chrome.tabs.create({ url: 'options/options.html' });
  }
});
