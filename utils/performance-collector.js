/**
 * PerformanceCollector — gathers all H5 performance metrics from the page context.
 * Runs at document_start.  Call init() once to start observers, then collect()
 * at any time for a snapshot.
 */
const PerformanceCollector = {
  // ---- Internal state (populated by persistent observers) ---------------
  _lcpValue: null,
  _clsEntries: [],
  _longTaskEntries: [],
  _eventEntries: [],
  _initialized: false,

  // ---- init() — register persistent observers at document_start ---------
  init() {
    if (this._initialized) return;
    this._initialized = true;

    // LCP observer
    try {
      let lcpEntries = performance.getEntriesByType('largest-contentful-paint');
      if (lcpEntries.length) this._lcpValue = lcpEntries[lcpEntries.length - 1].startTime;
      const lcpObserver = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        if (entries.length) this._lcpValue = entries[entries.length - 1].startTime;
      });
      lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch (_) { /* unsupported */ }

    // Layout-shift observer (CLS session window)
    try {
      const clsObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this._clsEntries.push(entry);
        }
      });
      clsObserver.observe({ type: 'layout-shift', buffered: true });
    } catch (_) { /* unsupported */ }

    // Longtask observer
    try {
      const ltObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this._longTaskEntries.push(entry);
        }
      });
      ltObserver.observe({ type: 'longtask', buffered: true });
    } catch (_) { /* unsupported */ }

    // Event observer (for INP)
    try {
      const evObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this._eventEntries.push(entry);
        }
      });
      evObserver.observe({ type: 'event', buffered: true, durationThreshold: 16 });
    } catch (_) { /* unsupported */ }
  },

  // ---- collect() — snapshot the current state ---------------------------
  async collect() {
    const nav = this._navTiming();
    const paint = this._paintTiming();
    const resources = this._resourceSummary();
    const memory = this._memory();
    const longTasks = this._longTasksResult();
    const dom = this._domMetrics();
    const cls = this._clsResult();
    const connection = this._connectionInfo();
    dom.longList = this._longListMetrics();
    const metrics = {
      url: location.href,
      userAgent: navigator.userAgent,
      timestamp: Date.now(),

      navigation: nav,
      paint,
      resources,
      memory,
      longTasks,
      dom,
      cls,
      connection,

      coreWebVitals: {
        fp: paint.fp,
        fcp: paint.fcp,
        lcp: paint.lcp,
        ttfb: nav ? nav.ttfb : null,
        cls: cls.value,
        inp: longTasks.inpEstimate
      }
    };

    metrics.scores = this._scoreMetrics(metrics);
    return metrics;
  },

  // ---- Navigation Timing ------------------------------------------------
  _navTiming() {
    const t = performance.getEntriesByType('navigation')[0];
    if (!t) return null;

    const loadComplete = t.loadEventEnd > 0
      ? Math.max(0, Math.round(t.loadEventEnd - t.fetchStart))
      : null;

    return {
      ttfb: Math.max(0, Math.round(t.responseStart - t.startTime)),
      dns: Math.max(0, Math.round(t.domainLookupEnd - t.domainLookupStart)),
      tcp: Math.max(0, Math.round(t.connectEnd - t.connectStart)),
      ssl: t.secureConnectionStart > 0
        ? Math.max(0, Math.round(t.connectEnd - t.secureConnectionStart))
        : 0,
      redirect: Math.max(0, Math.round(t.redirectEnd - t.redirectStart)),
      domContentLoaded: Math.max(0, Math.round(t.domContentLoadedEventEnd - t.fetchStart)),
      domInteractive: Math.max(0, Math.round(t.domInteractive - t.fetchStart)),
      loadComplete,
      type: t.type
    };
  },

  // ---- Paint Timing -----------------------------------------------------
  _paintTiming() {
    const paints = {};
    for (const e of performance.getEntriesByType('paint')) {
      paints[e.name] = Math.round(e.startTime);
    }

    return {
      fp: paints['first-paint'] || null,
      fcp: paints['first-contentful-paint'] || null,
      lcp: this._lcpValue != null ? Math.round(this._lcpValue) : null
    };
  },

  // ---- Resource Summary -------------------------------------------------
  _resourceSummary() {
    const rawResources = performance.getEntriesByType('resource');
    if (rawResources.length === 0) {
      return {
        totalCount: 0,
        totalSizeBytes: 0,
        byType: {},
        slowResources: []
      };
    }

    const byType = {};
    let totalSizeBytes = 0;
    let allSizesUnavailable = true;
    const slowResources = [];

    for (const r of rawResources) {
      const type = r.initiatorType || 'other';
      if (!byType[type]) {
        byType[type] = { sizeBytes: 0, count: 0, slowCount: 0, hasSizeData: false };
      }
      byType[type].count++;

      const size = r.transferSize || r.encodedBodySize || 0;
      if (r.transferSize > 0 || r.encodedBodySize > 0) {
        allSizesUnavailable = false;
        byType[type].hasSizeData = true;
      }
      byType[type].sizeBytes += size;
      totalSizeBytes += size;

      if (r.duration > 1000) {
        byType[type].slowCount++;
        slowResources.push({
          name: r.name,
          type,
          duration: Math.round(r.duration),
          sizeBytes: size
        });
      }
    }

    if (allSizesUnavailable) {
      return {
        totalCount: rawResources.length,
        totalSizeBytes: null,
        byType,
        slowResources
      };
    }

    return {
      totalCount: rawResources.length,
      totalSizeBytes,
      byType,
      slowResources
    };
  },

  // ---- Memory -----------------------------------------------------------
  _memory() {
    if (!performance.memory) return null;
    return {
      usedJSHeapMB: Math.round(performance.memory.usedJSHeapSize / 1048576),
      totalJSHeapMB: Math.round(performance.memory.totalJSHeapSize / 1048576),
      limitMB: Math.round(performance.memory.jsHeapSizeLimit / 1048576)
    };
  },

  // ---- Long Tasks + INP -------------------------------------------------
  _longTasksResult() {
    let totalBlockingTime = 0;
    for (const e of this._longTaskEntries) {
      totalBlockingTime += Math.max(0, e.duration - 50);
    }

    // INP: aggregate by interactionId, take p98
    let inpEstimate = null;
    const eventMap = new Map();
    for (const e of this._eventEntries) {
      if (e.interactionId === undefined || e.interactionId === null) continue;
      const current = eventMap.get(e.interactionId) || 0;
      eventMap.set(e.interactionId, Math.max(current, e.duration));
    }

    if (eventMap.size > 0) {
      const durations = Array.from(eventMap.values()).sort((a, b) => a - b);
      if (durations.length < 50) {
        inpEstimate = Math.round(durations[durations.length - 1]);
      } else {
        const idx = Math.ceil(0.98 * durations.length) - 1;
        inpEstimate = Math.round(durations[idx]);
      }
    }

    return {
      count: this._longTaskEntries.length,
      totalBlockingTimeMs: Math.round(totalBlockingTime),
      inpEstimate
    };
  },

  // ---- CLS (session window algorithm) -----------------------------------
  _clsResult() {
    if (this._clsEntries.length === 0) return { value: null };

    const shifts = this._clsEntries
      .filter(e => !e.hadRecentInput)
      .sort((a, b) => a.startTime - b.startTime);

    if (shifts.length === 0) return { value: 0 };

    let maxWindow = 0;
    let windowStart = shifts[0];
    let windowSum = shifts[0].value;

    for (let i = 1; i < shifts.length; i++) {
      const curr = shifts[i];
      const gap = curr.startTime - shifts[i - 1].startTime;
      const windowAge = curr.startTime - windowStart.startTime;

      if (gap <= 1000 && windowAge <= 5000) {
        windowSum += curr.value;
      } else {
        maxWindow = Math.max(maxWindow, windowSum);
        windowStart = curr;
        windowSum = curr.value;
      }
    }
    maxWindow = Math.max(maxWindow, windowSum);

    return { value: Math.round(maxWindow * 10000) / 10000 };
  },

  // ---- DOM Metrics ------------------------------------------------------
  _domMetrics() {
    let totalNodes = 0;
    let maxDepth = 0;
    let imagesWithoutSize = 0;

    const walker = document.createTreeWalker(
      document.documentElement,
      NodeFilter.SHOW_ELEMENT
    );

    let node;
    while ((node = walker.nextNode())) {
      totalNodes++;

      // Depth
      let depth = 0;
      let p = node.parentElement;
      while (p) { depth++; p = p.parentElement; }
      if (depth > maxDepth) maxDepth = depth;

      // Images without dimensions
      if (node.tagName === 'IMG') {
        if (!node.hasAttribute('width') && !node.hasAttribute('height')) {
          imagesWithoutSize++;
        }
      }
    }

    return {
      totalNodes,
      maxDepth,
      imagesWithoutSize,
      largeDOM: totalNodes > 1500,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio
    };
  },

  // ---- Long List Detection ------------------------------------------------
  // Detects scrollable containers with many structurally-similar children
  // but no evidence of virtual scrolling (DOM recycling / windowing).
  _longListMetrics() {
    const MIN_CHILDREN = 80;
    const SIMILARITY_RATIO = 0.7;
    const results = [];

    try {
      const allElements = document.querySelectorAll('*');

      for (const el of allElements) {
        // Skip root elements — we want intentional scroll containers, not document body
        if (el === document.body || el === document.documentElement) continue;
        // Fast path: skip elements with too few children
        if (el.children.length < MIN_CHILDREN) continue;


        // Must be scrollable (overflow or natural scroll)
        const hasOverflow = el.scrollHeight > el.clientHeight + 10;
        if (!hasOverflow || el.clientHeight === 0) continue;

        const children = Array.from(el.children);

        // Check structural similarity — same tagName ratio
        const tagCounts = {};
        for (const child of children) {
          tagCounts[child.tagName] = (tagCounts[child.tagName] || 0) + 1;
        }
        const entries = Object.entries(tagCounts).sort((a, b) => b[1] - a[1]);
        if (entries.length === 0) continue;
        const dominantRatio = entries[0][1] / children.length;
        if (dominantRatio < SIMILARITY_RATIO) continue;

        // Check for virtualization indicators
        const hasVirtualization = this._checkVirtualization(el, children);

        results.push({
          tagName: el.tagName,
          className: (el.className && typeof el.className === 'string')
            ? el.className.substring(0, 80) : '',
          childCount: children.length,
          dominantTag: entries[0][0],
          dominantRatio: Math.round(dominantRatio * 100),
          hasVirtualization,
          containerHeight: el.clientHeight,
          scrollHeight: el.scrollHeight
        });

        // Limit to top 5 worst offenders
        if (results.length >= 5) break;
      }
    } catch (_) { /* DOM walk may fail on some pages */ }

    // Sort by childCount desc
    results.sort((a, b) => b.childCount - a.childCount);

    const unoptimized = results.filter(r => !r.hasVirtualization);
    return {
      longListContainers: results.slice(0, 3),
      unoptimizedCount: unoptimized.length,
      hasUnoptimizedLongList: unoptimized.length > 0
    };
  },

  // Check common virtual-scroller patterns on a container's children.
  _checkVirtualization(container, children) {
    try {
      // Pattern 1: Fixed/absolute positioning with transforms (react-window, react-virtualized)
      let transformCount = 0;
      for (let i = 0; i < Math.min(children.length, 30); i++) {
        const style = getComputedStyle(children[i]);
        if ((style.position === 'absolute' || style.position === 'fixed') && style.transform !== 'none') {
          transformCount++;
        }
      }
      if (transformCount >= 3) return true;

      // Pattern 2: data-virtual-index or data-index attributes (vue-virtual-scroller, tanstack)
      for (let i = 0; i < Math.min(children.length, 10); i++) {
        const c = children[i];
        if (c.hasAttribute('data-index') || c.hasAttribute('data-virtual-index') ||
            c.hasAttribute('data-key') || c.hasAttribute('data-item-index')) {
          return true;
        }
      }

      // Pattern 3: Only ~1.5x visible children rendered but scroll area is large
      const containerHeight = container.clientHeight;
      if (containerHeight > 0 && children.length > 0) {
        const sampleSize = Math.min(children.length, 20);
        let totalHeight = 0;
        for (let i = 0; i < sampleSize; i++) {
          totalHeight += children[i].offsetHeight;
        }
        const avgChildHeight = totalHeight / sampleSize;
        if (avgChildHeight > 0) {
          const expectedVisible = Math.ceil(containerHeight / avgChildHeight);
          if (children.length <= expectedVisible * 1.5 && container.scrollHeight > containerHeight * 3) {
            return true;
          }
        }
      }

      // Pattern 4: Large top-padding/margin spacer (virtual list phantom row)
      const firstChild = children[0];
      if (firstChild) {
        const firstStyle = getComputedStyle(firstChild);
        const marginTop = parseFloat(firstStyle.marginTop) || 0;
        const paddingTop = parseFloat(firstStyle.paddingTop) || 0;
        if (marginTop > containerHeight || paddingTop > containerHeight) return true;
      }
    } catch (_) { /* getComputedStyle may fail on detached elements */ }

    return false;
  },

  // ---- Connection Info --------------------------------------------------
  _connectionInfo() {
    const c = navigator.connection;
    if (!c) return null;
    return {
      effectiveType: c.effectiveType,
      downlink: c.downlink,
      rtt: c.rtt,
      saveData: c.saveData
    };
  },

  // ---- Scoring ----------------------------------------------------------
  _scoreMetrics(m) {
    return {
      fcp: RuntimeUtils.scoreRating(m.coreWebVitals.fcp, 'fcp'),
      lcp: RuntimeUtils.scoreRating(m.coreWebVitals.lcp, 'lcp'),
      ttfb: RuntimeUtils.scoreRating(m.coreWebVitals.ttfb, 'ttfb'),
      cls: RuntimeUtils.scoreRating(m.coreWebVitals.cls, 'cls'),
      inp: RuntimeUtils.scoreRating(m.coreWebVitals.inp, 'inp')
    };
  },

  // ---- Scroll probe pure statistics (testable without browser) ---------
  _summarizeScrollProbe({ responsesMs, stepsAttempted, stepsCompleted, probeLongTasks, domNodesAdded, heightGrowthPx, sampledAt }) {
    let medianFrameResponseMs = null;
    let maxFrameResponseMs = null;

    if (responsesMs && responsesMs.length > 0) {
      const sorted = [...responsesMs].sort((a, b) => a - b);
      medianFrameResponseMs = sorted[Math.floor(sorted.length / 2)];
      maxFrameResponseMs = sorted[sorted.length - 1];
    }

    let totalBlockingTimeMs = null;
    let longTaskCount = null;
    if (probeLongTasks && probeLongTasks.length > 0) {
      totalBlockingTimeMs = 0;
      for (const e of probeLongTasks) {
        totalBlockingTimeMs += Math.max(0, e.duration - 50);
      }
      totalBlockingTimeMs = Math.round(totalBlockingTimeMs);
      longTaskCount = probeLongTasks.length;
    }

    const incrementalLoadDetected = (domNodesAdded > 0 || heightGrowthPx > 0);

    return {
      status: 'completed',
      stepsAttempted,
      stepsCompleted,
      medianFrameResponseMs,
      maxFrameResponseMs,
      totalBlockingTimeMs,
      longTaskCount,
      domNodesAdded,
      heightGrowthPx,
      incrementalLoadDetected,
      sampledAt: sampledAt || Date.now()
    };
  },

  // ---- Scroll probe (browser-side, async) ------------------------------
  async runScrollProbe() {
    // Capability check
    if (typeof window.scrollTo !== 'function' ||
        typeof requestAnimationFrame !== 'function' ||
        typeof MutationObserver !== 'function') {
      return { status: 'unsupported', stepsAttempted: 0, stepsCompleted: 0, medianFrameResponseMs: null, maxFrameResponseMs: null, totalBlockingTimeMs: null, longTaskCount: null, domNodesAdded: null, heightGrowthPx: null, incrementalLoadDetected: null, sampledAt: Date.now() };
    }

    const docEl = document.documentElement;
    const scrollHeight = docEl.scrollHeight;
    const innerHeight = window.innerHeight;

    if (scrollHeight <= innerHeight + 1) {
      return { status: 'not-scrollable', stepsAttempted: 0, stepsCompleted: 0, medianFrameResponseMs: null, maxFrameResponseMs: null, totalBlockingTimeMs: null, longTaskCount: null, domNodesAdded: null, heightGrowthPx: null, incrementalLoadDetected: null, sampledAt: Date.now() };
    }

    const originalX = window.scrollX;
    const originalY = window.scrollY;
    const initialHeight = scrollHeight;
    const startLongTaskIndex = this._longTaskEntries.length;
    let domNodesAdded = 0;

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        domNodesAdded += m.addedNodes.length;
      }
    });

    observer.observe(docEl, { childList: true, subtree: true });

    const responsesMs = [];
    let stepsAttempted = 0;
    let stepsCompleted = 0;
    const maxSteps = 3;

    try {
      for (let step = 0; step < maxSteps; step++) {
        const currentScrollY = window.scrollY;
        const targetY = Math.min(docEl.scrollHeight - innerHeight, currentScrollY + Math.max(1, Math.floor(innerHeight * 0.8)));

        if (targetY <= currentScrollY) break;

        stepsAttempted++;

        const startTime = performance.now();
        let responded = false;

        const onScroll = () => {
          if (responded) return;
          responded = true;
          window.removeEventListener('scroll', onScroll);

          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              const elapsed = performance.now() - startTime;
              responsesMs.push(Math.round(elapsed));
              stepsCompleted++;
            });
          });
        };

        window.addEventListener('scroll', onScroll, { once: true });
        window.scrollTo(window.scrollX, targetY);

        // 1000ms timeout: still take two frames even if no scroll event
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (!responded) {
          window.removeEventListener('scroll', onScroll);
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              const elapsed = performance.now() - startTime;
              responsesMs.push(Math.round(elapsed));
              stepsCompleted++;
            });
          });
        }

        // Wait 750ms for list loads, DOM mutations, and long tasks
        await new Promise(resolve => setTimeout(resolve, 750));
      }
    } finally {
      observer.disconnect();
      window.scrollTo(originalX, originalY);
    }

    const finalHeight = docEl.scrollHeight;
    const heightGrowthPx = Math.max(0, finalHeight - initialHeight);
    const probeLongTasks = this._longTaskEntries.slice(startLongTaskIndex);

    return this._summarizeScrollProbe({
      responsesMs,
      stepsAttempted,
      stepsCompleted,
      probeLongTasks,
      domNodesAdded,
      heightGrowthPx,
      sampledAt: Date.now()
    });
  },
};
