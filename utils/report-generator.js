/**
 * ReportGenerator — transforms metrics + optional AI into a structured report.
 * Always produces local keyIssues / optimizations; AI goes into aiInsights.
 */
const ReportGenerator = {

  // ---- Impact sentence mapping -------------------------------------------
  _IMPACT_SENTENCES: {
    loading: '会延迟用户看到和使用首屏内容',
    server: '会延迟用户看到和使用首屏内容',
    stability: '会造成页面跳动和误触',
    interactivity: '会延迟用户操作反馈',
    resources: '会增加移动网络流量和加载时间',
    dom: '会提高样式计算、布局和内存成本',
    memory: '会增加卡顿与页面崩溃概率'
  },

  // ---- Main entry -------------------------------------------------------
  /**
   * generate(metrics, { aiResult = null, aiStatus = 'disabled', aiError = null, targetTabId }): Report
   */
  generate(metrics, opts = {}) {
    const { aiResult = null, aiStatus = 'disabled', aiError = null, targetTabId } = opts;
    const cwv = metrics.coreWebVitals || {};
    const scores = metrics.scores || {};

    const local = this.analyzeLocal(metrics);

    // Validate AI result
    let aiInsights = null;
    if (aiStatus === 'success' && aiResult) {
      aiInsights = AIAnalyzer.validateResult(aiResult);
    }

    const analysisSource = (aiStatus === 'success' && aiInsights) ? 'ai-enhanced' : 'local';

    return {
      url: metrics.url,
      timestamp: metrics.timestamp,
      targetTabId,

      analysisSource,
      aiStatus,
      aiError: aiError || null,
      aiInsights,

      // Scores
      overallScore: local.overallScore,
      categories: local.categories,

      // Core Web Vitals
      coreWebVitals: {
        fp: { value: cwv.fp, unit: 'ms', rating: null },
        fcp: { value: cwv.fcp, unit: 'ms', rating: scores.fcp },
        lcp: { value: cwv.lcp, unit: 'ms', rating: scores.lcp },
        ttfb: { value: cwv.ttfb, unit: 'ms', rating: scores.ttfb },
        cls: { value: cwv.cls, unit: '', rating: scores.cls },
        inp: { value: cwv.inp, unit: 'ms', rating: scores.inp }
      },
      // Navigation breakdown
      navigation: metrics.navigation ? {
        ttfb: { value: metrics.navigation.ttfb, unit: 'ms' },
        dns: { value: metrics.navigation.dns, unit: 'ms' },
        tcp: { value: metrics.navigation.tcp, unit: 'ms' },
        ssl: { value: metrics.navigation.ssl, unit: 'ms' },
        domContentLoaded: { value: metrics.navigation.domContentLoaded, unit: 'ms' },
        loadComplete: { value: metrics.navigation.loadComplete, unit: 'ms' }
      } : null,

      // Resources
      resources: metrics.resources ? {
        totalCount: metrics.resources.totalCount,
        totalSizeBytes: metrics.resources.totalSizeBytes,
        slowCount: metrics.resources.slowResources ? metrics.resources.slowResources.length : 0,
        byType: metrics.resources.byType,
        slowResources: metrics.resources.slowResources
      } : null,

      // DOM
      dom: metrics.dom ? {
        totalNodes: metrics.dom.totalNodes,
        maxDepth: metrics.dom.maxDepth,
        imagesWithoutSize: metrics.dom.imagesWithoutSize,
        largeDOM: metrics.dom.largeDOM,
        longList: metrics.dom.longList || null
      } : null,

      // Memory
      memory: metrics.memory,

      // Connection
      connection: metrics.connection,

      // Long Tasks
      longTasks: metrics.longTasks,

      // Insights (always local)
      keyIssues: local.keyIssues,
      optimizations: local.optimizations,

      // User agent & viewport
      userAgent: metrics.userAgent,
      viewport: metrics.dom ? {
        width: metrics.dom.viewportWidth,
        height: metrics.dom.viewportHeight,
        dpr: metrics.dom.devicePixelRatio
      } : null
    };
  },

  // ---- Scoring ----------------------------------------------------------
  _computeScore(rating) {
    return RuntimeUtils.ratingToScore(rating);
  },

  _computeCategories(metrics) {
    const scores = metrics.scores || {};
    const res = metrics.resources;

    // loadingSpeed — weighted: LCP ×2 (most user-visible), FCP, TTFB
    const lcpScore = this._computeScore(scores.lcp);
    const fcpScore = this._computeScore(scores.fcp);
    const ttfbScore = this._computeScore(scores.ttfb);
    const loadingVals = [];
    if (fcpScore !== null) loadingVals.push({ v: fcpScore, w: 1 });
    if (lcpScore !== null) loadingVals.push({ v: lcpScore, w: 2 });
    if (ttfbScore !== null) loadingVals.push({ v: ttfbScore, w: 1 });
    const loadingSpeed = loadingVals.length
      ? Math.round(loadingVals.reduce((s, x) => s + x.v * x.w, 0) / loadingVals.reduce((s, x) => s + x.w, 0))
      : null;

    // interactivity — prefer INP; fallback to TBT (aligned with rule thresholds)
    let interactivity = this._computeScore(scores.inp);
    if (interactivity === null && metrics.longTasks) {
      const tbt = metrics.longTasks.totalBlockingTimeMs;
      if (tbt != null) {
        interactivity = tbt <= 200 ? 100 : tbt <= 300 ? 50 : 20;
      }
    }

    // visualStability — CLS
    const visualStability = this._computeScore(scores.cls);

    // resourceEfficiency
    let resourceEfficiency = null;
    if (res) {
      resourceEfficiency = 100;
      if (res.totalSizeBytes != null) {
        if (res.totalSizeBytes > 1572864) resourceEfficiency -= 40;
        else if (res.totalSizeBytes > 524288) resourceEfficiency -= 20;
      }
      if (res.totalCount != null) {
        if (res.totalCount > 100) resourceEfficiency -= 25;
        else if (res.totalCount > 50) resourceEfficiency -= 10;
      }
      const slowCount = res.slowResources ? res.slowResources.length : 0;
      resourceEfficiency -= Math.min(slowCount * 5, 30);
      // Long list without virtualization penalizes resource efficiency
      if (metrics.dom?.longList?.hasUnoptimizedLongList) {
        resourceEfficiency = Math.max(0, resourceEfficiency - 25);
      }
      resourceEfficiency = Math.max(0, Math.min(100, resourceEfficiency));
    }

    return { loadingSpeed, interactivity, visualStability, resourceEfficiency };
  },

  _computeOverallScore(categories) {
    const vals = Object.values(categories).filter(v => v !== null);
    if (vals.length === 0) return null;
    return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  },

  // ---- Local analysis — 13 deterministic rules --------------------------
  _buildDetail(metricValue, threshold, category) {
    const impact = this._IMPACT_SENTENCES[category] || '';
    return `实测 ${metricValue}，超过建议阈值 ${threshold}；${impact}`;
  },

  analyzeLocal(metrics) {
    const scores = metrics.scores || {};
    const cwv = metrics.coreWebVitals || {};
    const issues = [];
    const optimizations = [];

    const categories = this._computeCategories(metrics);
    const overallScore = this._computeOverallScore(categories);

    // Helper: push issue + matching optimization
    const push = (id, severity, title, category, metric, effort, impact, detail, actionItems, ruleVal, ruleThreshold) => {
      issues.push({
        id,
        source: 'local',
        title,
        severity,
        metric: metric || undefined,
        category,
        effort,
        impact,
        detail: detail || this._buildDetail(ruleVal, ruleThreshold, category)
      });

      optimizations.push({
        id: id + '-fix',
        source: 'local',
        title,
        priority: severity,
        category,
        effort,
        impact,
        detail: detail || this._buildDetail(ruleVal, ruleThreshold, category),
        actionItems
      });
    };

    // 1. lcp-poor (two-tier: critical >4000, high >2500)
    if (cwv.lcp != null && cwv.lcp > 4000) {
      push('lcp-poor', 'critical', '优化最大内容绘制', 'loading', 'LCP', 'medium', 'high', null,
        ['定位 LCP 元素并优化加载优先级', '首屏图片转换为 WebP/AVIF 并设置响应式尺寸', '对关键图片和字体添加 preload，延迟非首屏资源'], cwv.lcp + 'ms', '4000ms');
    } else if (cwv.lcp != null && cwv.lcp > 2500) {
      push('lcp-poor', 'high', '缩短最大内容绘制', 'loading', 'LCP', 'medium', 'high', null,
        ['定位 LCP 元素并优化加载优先级', '首屏图片转换为 WebP/AVIF 并设置响应式尺寸', '对关键图片和字体添加 preload，延迟非首屏资源'], cwv.lcp + 'ms', '2500ms');
    }

    // 2. fcp-poor (two-tier: high >3000, medium >1800)
    if (cwv.fcp != null && cwv.fcp > 3000) {
      push('fcp-poor', 'high', '缩短首屏内容绘制', 'loading', 'FCP', 'medium', 'high', null,
        ['内联关键 CSS 以消除渲染阻塞', '延迟非关键 CSS 和 JavaScript', '移除首屏渲染阻塞和重定向链'], cwv.fcp + 'ms', '3000ms');
    } else if (cwv.fcp != null && cwv.fcp > 1800) {
      push('fcp-poor', 'medium', '改善首屏内容绘制', 'loading', 'FCP', 'medium', 'medium', null,
        ['内联关键 CSS 以消除渲染阻塞', '延迟非关键 CSS 和 JavaScript', '移除首屏渲染阻塞和重定向链'], cwv.fcp + 'ms', '1800ms');
    }

    // 3. ttfb-poor (two-tier: high >1800, medium >800)
    if (cwv.ttfb != null && cwv.ttfb > 1800) {
      push('ttfb-poor', 'high', '降低服务器响应时间', 'server', 'TTFB', 'high', 'high', null,
        ['为 HTML 和 API 响应设置缓存策略', '接入就近 CDN 缩短网络延迟', '检查数据库查询、服务端计算和重定向开销'], cwv.ttfb + 'ms', '1800ms');
    } else if (cwv.ttfb != null && cwv.ttfb > 800) {
      push('ttfb-poor', 'medium', '改善服务器响应时间', 'server', 'TTFB', 'high', 'medium', null,
        ['为 HTML 和 API 响应设置缓存策略', '接入就近 CDN 缩短网络延迟', '检查数据库查询、服务端计算和重定向开销'], cwv.ttfb + 'ms', '800ms');
    }

    // 4. cls-poor (two-tier: high >0.25, medium >0.1)
    if (cwv.cls != null && cwv.cls > 0.25) {
      push('cls-poor', 'high', '消除布局偏移', 'stability', 'CLS', 'low', 'high', null,
        ['为图片和视频声明 width、height 或 aspect-ratio', '为广告和异步模块预留占位空间', '预加载关键字体并设置 font-display'], String(cwv.cls), '0.25');
    } else if (cwv.cls != null && cwv.cls > 0.1) {
      push('cls-poor', 'medium', '减少布局偏移', 'stability', 'CLS', 'low', 'medium', null,
        ['为图片和视频声明 width、height 或 aspect-ratio', '为广告和异步模块预留占位空间', '预加载关键字体并设置 font-display'], String(cwv.cls), '0.1');
    }

    // 5. inp-poor (two-tier: high >500, medium >200)
    if (cwv.inp != null && cwv.inp > 500) {
      push('inp-poor', 'high', '降低交互延迟', 'interactivity', 'INP', 'medium', 'high', null,
        ['拆分大型事件处理器为更小的任务单元', '将非关键工作通过 requestIdleCallback 调度到空闲时段', '减少交互响应期间的同步 DOM 读写操作'], cwv.inp + 'ms', '500ms');
    } else if (cwv.inp != null && cwv.inp > 200) {
      push('inp-poor', 'medium', '改善交互延迟', 'interactivity', 'INP', 'medium', 'medium', null,
        ['拆分大型事件处理器为更小的任务单元', '将非关键工作通过 requestIdleCallback 调度到空闲时段', '减少交互响应期间的同步 DOM 读写操作'], cwv.inp + 'ms', '200ms');
    }

    // 6. tbt-high (two-tier: high >300, medium >200)
    const tbt = metrics.longTasks?.totalBlockingTimeMs;
    if (tbt != null && tbt > 300) {
      push('tbt-high', 'high', '拆分主线程长任务', 'interactivity', 'TBT', 'medium', 'high', null,
        ['将长任务切分到 50ms 以内', '延迟加载第三方脚本', '将纯计算任务迁移到 Web Worker'], tbt + 'ms', '300ms');
    } else if (tbt != null && tbt > 200) {
      push('tbt-high', 'medium', '优化主线程长任务', 'interactivity', 'TBT', 'medium', 'medium', null,
        ['将长任务切分到 50ms 以内', '延迟加载第三方脚本', '将纯计算任务迁移到 Web Worker'], tbt + 'ms', '200ms');
    }

    // 7. resource-heavy
    const totalBytes = metrics.resources?.totalSizeBytes;
    if (totalBytes != null && totalBytes > 1572864) {
      push('resource-heavy', 'high', '缩减传输资源体积', 'resources', null, 'medium', 'high', null,
        ['启用 Brotli 或 Gzip 压缩', '执行 tree-shaking 和路由级代码拆包', '压缩图片并配置长期缓存策略'],
        RuntimeUtils.formatBytes(totalBytes), '1.5 MB');
    }

    // 8. request-heavy
    const totalCount = metrics.resources?.totalCount;
    if (totalCount != null && totalCount > 100) {
      push('request-heavy', 'medium', '减少页面请求数量', 'resources', null, 'medium', 'medium', null,
        ['排查并移除重复依赖', '懒加载非首屏资源', '合并且有必要的同域小资源并复用连接'],
        totalCount + ' 个请求', '100 个请求');
    }

    // 9. slow-resources (require ≥2 to avoid false positives from single large media)
    const slowCount = metrics.resources?.slowResources?.length;
    if (slowCount != null && slowCount >= 2) {
      push('slow-resources', 'medium', '优化慢资源', 'resources', null, 'medium', 'medium', null,
        ['通过 Network 瀑布图定位慢请求', '配置 CDN 或缓存策略加快响应', '压缩响应体并缩短后端处理耗时'],
        slowCount + ' 个慢资源', '≤1 个');
    }

    // 10. large-dom
    const totalNodes = metrics.dom?.totalNodes;
    if (totalNodes != null && totalNodes > 1500) {
      push('large-dom', 'medium', '精简 DOM 规模', 'dom', null, 'medium', 'medium', null,
        ['移除隐藏或冗余的 DOM 节点', '长列表采用虚拟化渲染', '按需渲染折叠区域内容'],
        totalNodes + ' 个节点', '1500 个节点');
    }

    // 11. deep-dom
    const maxDepth = metrics.dom?.maxDepth;
    if (maxDepth != null && maxDepth > 32) {
      push('deep-dom', 'low', '降低 DOM 嵌套深度', 'dom', null, 'low', 'low', null,
        ['删除纯包裹层，简化组件层级', '扁平化组件结构', '用 CSS 替代装饰性节点'],
        maxDepth + ' 层', '32 层');
    }

    // 12. image-dimensions (HIGH only when ≥2 images or CLS>0.05; single image = LOW)
    const imgsWithoutSize = metrics.dom?.imagesWithoutSize;
    if (imgsWithoutSize != null && imgsWithoutSize > 0) {
      const clsBad = cwv.cls != null && cwv.cls > 0.05;
      const severity = (imgsWithoutSize >= 2 || clsBad) ? 'high' : 'low';
      push('image-dimensions', severity, '声明图片展示尺寸', 'stability', null, 'low', 'high', null,
        ['为 <img> 补充 width 和 height 属性', '使用 aspect-ratio CSS 属性预留空间', '异步加载图片使用同尺寸占位符'],
        imgsWithoutSize + ' 张图片', '0 张');
    }

    // 13. heap-pressure
    if (metrics.memory) {
      const { usedJSHeapMB, limitMB } = metrics.memory;
      if (usedJSHeapMB != null && limitMB != null && limitMB > 0 && (usedJSHeapMB / limitMB) > 0.8) {
        push('heap-pressure', 'medium', '控制 JavaScript 内存', 'memory', null, 'medium', 'medium', null,
          ['释放不再使用的事件监听器和定时器', '对大数据集使用分页或虚拟化', '通过 Heap Snapshot 排查保留对象'],
          `${usedJSHeapMB}MB / ${limitMB}MB`, '80% 堆上限');
      }
    }

    // 14. unvirtualized-long-list
    const longList = metrics.dom?.longList;
    if (longList && longList.hasUnoptimizedLongList) {
      const worst = longList.longListContainers.find(c => !c.hasVirtualization);
      const childCount = worst ? worst.childCount : longList.unoptimizedCount;
      const detail = worst
        ? `${worst.tagName}.${worst.className || '(anonymous)'} 容器内 ${childCount} 个同类子节点未使用虚拟滚动`
        : null;
      push('unvirtualized-long-list', 'high', '长列表启用虚拟滚动', 'dom', null, 'medium', 'high', detail,
        ['使用虚拟滚动库渲染长列表（react-window / vue-virtual-scroller / TanStack Virtual）',
         '为列表项设置固定高度以支持虚拟化回收计算',
         '按需渲染可视区域 ± 缓冲区的 DOM 节点，控制在 200 以内'],
        `${childCount} 个列表项`, '虚拟化渲染');
    }

    // Sort: severity order (critical > high > medium > low), then by rule order
    const severityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
    issues.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
    optimizations.sort((a, b) => severityOrder[a.priority] - severityOrder[b.priority]);

    return {
      overallScore,
      categories,
      keyIssues: issues.slice(0, 8),
      optimizations: optimizations.slice(0, 10)
    };
  }
};
