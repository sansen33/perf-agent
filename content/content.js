/**
 * Content script — injected at document_start into every page.
 * Calls PerformanceCollector.init() once, then listens for SCAN_PAGE.
 */
PerformanceCollector.init();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'SCAN_PAGE') {
    (async () => {
      try {
        const metrics = await PerformanceCollector.collect();
        sendResponse({ success: true, data: metrics });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (message.type === 'RUN_INTERACTION_PROBE') {
    (async () => {
      try {
        const probe = await PerformanceCollector.runScrollProbe();
        sendResponse({ success: true, data: probe });
      } catch (err) {
        sendResponse({ success: false, error: String(err.message).substring(0, 300) });
      }
    })();
    return true;
  }
});
