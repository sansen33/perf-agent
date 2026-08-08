/**
 * Background service worker — coordinates scanning and report generation.
 */
importScripts('../utils/runtime-utils.js', '../utils/ai-analyzer.js', '../utils/report-generator.js');

// ---------------------------------------------------------------------------
// Config helpers (apiKey → local, everything else → sync)
// ---------------------------------------------------------------------------

/** Merge config from local + sync.  Performs one-shot migration of legacy sync apiKey. */
async function getConfig() {
  const [localData, syncData] = await Promise.all([
    chrome.storage.local.get('apiKey'),
    chrome.storage.sync.get('config')
  ]);

  const apiKey = localData.apiKey || '';
  const syncConfig = syncData.config || {};

  // Migration: legacy sync.config.apiKey → local
  if (!apiKey && syncConfig.apiKey) {
    const migratedKey = syncConfig.apiKey;
    try {
      await chrome.storage.local.set({ apiKey: migratedKey });
      const newSyncConfig = { ...syncConfig };
      delete newSyncConfig.apiKey;
      await chrome.storage.sync.set({ config: newSyncConfig });
      return { apiKey: migratedKey, ...AIAnalyzer.API_DEFAULTS, ...newSyncConfig, maxTokens: Math.min(newSyncConfig.maxTokens ?? AIAnalyzer.API_DEFAULTS.maxTokens, AIAnalyzer.ANALYSIS_MAX_TOKENS) };
    } catch (_) {
      // Migration failed; return old value so nothing is lost
      return { apiKey: migratedKey, ...AIAnalyzer.API_DEFAULTS, ...syncConfig, maxTokens: Math.min(syncConfig.maxTokens ?? AIAnalyzer.API_DEFAULTS.maxTokens, AIAnalyzer.ANALYSIS_MAX_TOKENS) };
    }
  }

  return { apiKey, ...AIAnalyzer.API_DEFAULTS, ...syncConfig, maxTokens: Math.min(syncConfig.maxTokens ?? 4096, AIAnalyzer.ANALYSIS_MAX_TOKENS) };
}

/** Save config — apiKey to local, the rest to sync. */
async function saveConfig(config) {
  const { apiKey, ...rest } = config || {};
  await Promise.all([
    chrome.storage.local.set({ apiKey: apiKey || '' }),
    chrome.storage.sync.set({ config: rest })
  ]);
}

// ---------------------------------------------------------------------------
// Scan & report helpers
// ---------------------------------------------------------------------------

/** Broadcast scan progress to popup / report pages. */
function sendProgress(tabId, stage) {
  chrome.runtime.sendMessage({ type: 'SCAN_PROGRESS', tabId, stage }).catch(() => {});
}

/** Send performance-collection message to a tab. */
async function scanTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error('目标页面已关闭，无法扫描');
    if (!RuntimeUtils.isScannableUrl(tab.url)) {
      throw new Error('不支持扫描此类页面（chrome://、扩展页等）');
    }

    const response = await chrome.tabs.sendMessage(tabId, { type: 'SCAN_PAGE' });
    if (!response?.success) {
      throw new Error(response?.error || 'Failed to collect performance data');
    }
    return response.data;
  } catch (err) {
    // Distinguish "no content script" from other errors
    if (err.message.includes('Could not establish connection') ||
        err.message.includes('Receiving end does not exist')) {
      throw new Error('当前页面暂不支持扫描，请刷新后重试');
    }
    throw err;
  }
}

/** Open (or reuse) the report page, storing data in session storage. */
async function openReport(report, tabId) {
  const reportUrl = chrome.runtime.getURL('report/report.html');

  // Store in session storage (ephemeral)
  const payload = { ...report, targetTabId: tabId };
  await chrome.storage.session.set({ lastReport: payload }).catch(() => {
    // Fallback: session unavailable → local with 24h expiry
    return chrome.storage.local.set({
      lastReport: { ...payload, _expiresAt: Date.now() + 86400000 }
    });
  });

  // Open / activate report tab
  const tabs = await chrome.tabs.query({ url: reportUrl });
  if (tabs.length > 0) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    chrome.runtime.sendMessage({ type: 'REPORT_REFRESH' }).catch(() => {});
  } else {
    await chrome.tabs.create({ url: reportUrl });
  }
}

// ---------------------------------------------------------------------------
// Message handlers
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  // ── SCAN_PAGE ────────────────────────────────────────────────────────
  if (message.type === 'SCAN_PAGE') {
    (async () => {
      const tabId = message.tabId;
      if (tabId == null) {
        sendResponse({ success: false, error: '缺少目标标签页' });
        return;
      }

      try {
        // Stage 1: collecting
        sendProgress(tabId, 'collecting');
        const metrics = await scanTab(tabId);

        // AI analysis (optional)
        const config = await getConfig();
        let aiResult = null;
        let aiStatus = 'disabled';
        let aiError = null;

        if (config.apiKey) {
          sendProgress(tabId, 'analyzing');
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), AIAnalyzer.ANALYSIS_TIMEOUT_MS);
            aiResult = await AIAnalyzer.analyze(metrics, config, { signal: controller.signal });
            clearTimeout(timer);
            aiStatus = 'success';
          } catch (err) {
            aiError = (err.name === 'AbortError')
              ? 'AI 分析超时（180 秒），已使用本地分析'
              : `AI 分析失败：${String(err.message).substring(0, 300)}`;
            aiStatus = 'error';
          }
        }

        // Generate report (always local + optional AI)
        const report = ReportGenerator.generate(metrics, {
          aiResult,
          aiStatus,
          aiError,
          targetTabId: tabId
        });

        sendProgress(tabId, 'opening');
        await openReport(report, tabId);
        sendResponse({ success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // ── GET_CONFIG ───────────────────────────────────────────────────────
  if (message.type === 'GET_CONFIG') {
    getConfig().then(config => sendResponse({ config }));
    return true;
  }

  if (message.type === 'SAVE_CONFIG') {
    saveConfig(message.config)
      .then(() => sendResponse({ success: true }))
      .catch(err => sendResponse({ success: false, error: String(err.message || err) }));
    return true;
  }

  // ── TEST_API ─────────────────────────────────────────────────────────
  if (message.type === 'TEST_API') {
    (async () => {
      try {
        const cfg = message.config || {};
        // validate endpoint scheme
        try {
          const u = new URL(cfg.endpoint);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') {
            throw new Error('API 端点仅支持 http/https');
          }
        } catch (e) {
          throw new Error('API 端点格式无效');
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        const testResult = await AIAnalyzer.testConnection(cfg, { signal: controller.signal });
        clearTimeout(timer);
        sendResponse({ success: true, data: testResult });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // ── GET_REPORT ───────────────────────────────────────────────────────
  if (message.type === 'GET_REPORT') {
    (async () => {
      let data = await chrome.storage.session.get('lastReport');
      let report = data.lastReport;

      // Fallback to local with expiry
      if (!report) {
        const localData = await chrome.storage.local.get('lastReport');
        report = localData.lastReport;
        if (report && report._expiresAt && Date.now() > report._expiresAt) {
          await chrome.storage.local.remove('lastReport');
          report = null;
        }
      }

      sendResponse({ report: report || null });
    })();
    return true;
  }

  // ── ACTIVATE_TARGET_TAB ──────────────────────────────────────────────
  if (message.type === 'ACTIVATE_TARGET_TAB') {
    (async () => {
      try {
        const data = await chrome.storage.session.get('lastReport').catch(() => ({}));
        let report = data.lastReport;
        if (!report) {
          const localData = await chrome.storage.local.get('lastReport');
          report = localData.lastReport;
        }

        const targetTabId = report?.targetTabId;
        if (targetTabId == null) {
          sendResponse({ success: false, error: '无法找到目标页面' });
          return;
        }

        const tab = await chrome.tabs.get(targetTabId).catch(() => null);
        if (!tab) {
          sendResponse({ success: false, error: '目标页面已关闭' });
          return;
        }

        await chrome.tabs.update(targetTabId, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        sendResponse({ success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // ── RUN_INTERACTION_PROBE ─────────────────────────────────────────────
  if (message.type === 'RUN_INTERACTION_PROBE') {
    (async () => {
      const tabId = message.tabId;
      if (tabId == null) {
        sendResponse({ success: false, error: '缺少目标标签页' });
        return;
      }

      try {
        // Validate tab
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        if (!tab) {
          sendResponse({ success: false, error: '目标页面已关闭，无法执行交互测试' });
          return;
        }
        if (!RuntimeUtils.isScannableUrl(tab.url)) {
          sendResponse({ success: false, error: '不支持在此类页面上执行交互测试（chrome://、扩展页等）' });
          return;
        }

        sendProgress(tabId, 'probing');

        // Activate target tab and window so animation frames aren't throttled
        try {
          await chrome.tabs.update(tabId, { active: true });
          await chrome.windows.update(tab.windowId, { focused: true });
        } catch (_) {
          sendResponse({ success: false, error: '无法激活目标页面，请手动切换到该页面后重试' });
          return;
        }

        // Send probe message
        const response = await chrome.tabs.sendMessage(tabId, { type: 'RUN_INTERACTION_PROBE' });
        if (!response?.success) {
          throw new Error(response?.error || '交互测试执行失败');
        }

        const probe = response.data;

        // Read lastReport from session (or local fallback)
        let data = await chrome.storage.session.get('lastReport');
        let lastReport = data.lastReport;
        if (!lastReport) {
          const localData = await chrome.storage.local.get('lastReport');
          lastReport = localData.lastReport;
          if (lastReport && lastReport._expiresAt && Date.now() > lastReport._expiresAt) {
            lastReport = null;
          }
        }

        if (!lastReport || lastReport.targetTabId !== tabId) {
          sendResponse({ success: false, error: '当前页面没有可更新的性能报告' });
          return;
        }

        // Merge probe into report
        const updatedReport = { ...lastReport, interactionProbe: probe, timestamp: Date.now() };
        await chrome.storage.session.set({ lastReport: updatedReport }).catch(() => {
          return chrome.storage.local.set({
            lastReport: { ...updatedReport, _expiresAt: Date.now() + 86400000 }
          });
        });

        // If sender is report tab, re-activate it and send refresh
        if (sender.tab && sender.tab.id != null) {
          try {
            await chrome.tabs.update(sender.tab.id, { active: true });
            await chrome.windows.update(sender.tab.windowId, { focused: true });
          } catch (_) { /* best effort */ }
        }

        chrome.runtime.sendMessage({ type: 'REPORT_REFRESH' }).catch(() => {});
        sendResponse({ success: true, probe });
      } catch (err) {
        let errorMsg = String(err.message).substring(0, 300);
        if (err.message.includes('Could not establish connection') ||
            err.message.includes('Receiving end does not exist')) {
          errorMsg = '当前页面暂不支持交互测试，请刷新后重试';
        }
        sendResponse({ success: false, error: errorMsg });
      }
    })();
    return true;
  }
});
