/**
 * RuntimeUtils — shared pure functions used across background, popup, and report.
 */
const RuntimeUtils = {
  /** Protocols and URLs that we refuse to scan. */
  _UNSCANNABLE_PREFIXES: [
    'chrome://',
    'chrome-extension://',
    'edge://',
    'about:',
    'https://chromewebstore.google.com/'
  ],

  /**
   * Returns true when the URL belongs to a page that can be scanned.
   * Null / empty / unsupported-protocol URLs all return false.
   */
  isScannableUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const lower = url.trim().toLowerCase();
    if (!lower) return false;
    return !this._UNSCANNABLE_PREFIXES.some(p => lower.startsWith(p));
  },

  /**
   * Format bytes to a human-readable string.  Only finite non-negative numbers
   * produce B / KB / MB output; everything else returns "暂无样本".
   */
  formatBytes(bytes) {
    if (bytes == null || typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
      return '暂无样本';
    }
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  },

  /**
   * Whitelist an enum value.  If `value` is in the `allowed` Set/Array
   * return it; otherwise return `fallback`.
   */
  normalizeEnum(value, allowed, fallback) {
    const set = allowed instanceof Set ? allowed : new Set(allowed);
    return set.has(value) ? value : fallback;
  },

  /**
   * Build a SCAN_PAGE message targeting a specific tab.
   */
  buildScanMessage(targetTabId) {
    return { type: 'SCAN_PAGE', tabId: Number(targetTabId) };
  },

  /** Good/poor thresholds shared across scoring and rules. */
  THRESHOLDS: {
    fcp: { good: 1800, poor: 3000 },
    lcp: { good: 2500, poor: 4000 },
    ttfb: { good: 800, poor: 1800 },
    cls: { good: 0.1, poor: 0.25 },
    inp: { good: 200, poor: 500 }
  },

  /**
   * Map a numeric metric value to a rating string.
   * Returns null when value is null/undefined.
   */
  scoreRating(value, metric) {
    if (value == null) return null;
    const t = this.THRESHOLDS[metric];
    if (!t) return null;
    if (value <= t.good) return 'good';
    if (value <= t.poor) return 'needs-improvement';
    return 'poor';
  },

  /**
   * Rating → numeric score for aggregation.
   */
  ratingToScore(rating) {
    if (rating === 'good') return 100;
    if (rating === 'needs-improvement') return 60;
    if (rating === 'poor') return 25;
    return null; // null rating excluded from averages
  }
};
