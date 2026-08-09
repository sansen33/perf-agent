/**
 * Report page script — renders the full performance dashboard from stored data.
 * All dynamic values use textContent / createElement; no inline HTML interpolation.
 */

// ---- Constants -----------------------------------------------------------
const VALID_SEVERITY = new Set(['critical', 'high', 'medium', 'low']);

// ---- Chinese display labels (textContent only) ---------------------------
const DISPLAY_LABELS = {
  severity: { critical: '紧急', high: '高', medium: '中', low: '低' },
  category: { loading: '加载', server: '服务端', stability: '视觉稳定性', interactivity: '交互响应', resources: '资源', dom: 'DOM', memory: '内存' },
  effort: { low: '低', medium: '中', high: '高' },
  impact: { low: '低', medium: '中', high: '高' },
  resourceType: { script: '脚本', img: '图片', link: '链接', css: '样式表', xmlhttprequest: 'XMLHttpRequest', fetch: 'fetch 请求', font: '字体', media: '媒体', iframe: '内嵌页', other: '其他' }
};

function displayEnum(group, value, fallback = '未知') {
  const map = DISPLAY_LABELS[group];
  if (!map || !value) return fallback;
  return map[value] || (group === 'resourceType' ? String(value) : fallback);
}

// ---- Format helpers (delegating to RuntimeUtils) ------------------------
function fmtMs(v) {
  if (v == null || (typeof v === 'number' && !isFinite(v))) return '暂无样本';
  return v < 1000 ? `${Math.round(v)}ms` : `${(v / 1000).toFixed(2)}s`;
}

function fmtNullValue(v, suffix) {
  if (v == null) return '暂无样本';
  return suffix ? `${v}${suffix}` : String(v);
}

function ratingClass(rating) {
  return rating === 'good' ? 'rating-good' : rating === 'needs-improvement' ? 'rating-warn' : 'rating-poor';
}

function valueClass(rating) {
  return rating === 'good' ? 'value-good' : rating === 'needs-improvement' ? 'value-warn' : 'value-poor';
}

function ratingLabel(rating) {
  return rating === 'good' ? '优' : rating === 'needs-improvement' ? '待优化' : '差';
}

// ---- State ---------------------------------------------------------------
let currentTargetTabId = null;
let lastReport = null;

// ---- Announce to screen reader ------------------------------------------
function announce(msg) {
  const el = document.getElementById('reportStatus');
  el.textContent = msg;
}

// ---- Main render ---------------------------------------------------------
function render(report) {
  if (!report) {
    // Keep DOM intact — just show error state in report root
    const root = document.getElementById('reportRoot');
    if (root) {
      root.innerHTML = '<div class="loading-overlay"><div class="loading-spinner"></div><div class="loading-text">等待性能数据...</div></div>';
      root.classList.remove('hidden');
    }
    document.getElementById('initLoading')?.classList.add('hidden');
    return;
  }

  currentTargetTabId = report.targetTabId || null;
  lastReport = report;

  renderAiBanner(report);
  renderHeader(report);
  renderOverallScore(report);
  renderVitals(report);
  renderInteractionProbe(report);
  renderTimeline(report);
  renderResources(report);
  renderDomMemory(report);
  renderIssues(report);
  renderOptimizations(report);
  renderAiInsights(report);

  announce('报告已更新');
}

// ---- AI Status Banner ----------------------------------------------------
function renderAiBanner(report) {
  const banner = document.getElementById('aiStatusBanner');
  banner.classList.remove('hidden');

  if (report.aiStatus === 'success') {
    banner.className = 'ai-banner ai-banner-success';
    banner.textContent = 'AI 增强分析已完成';
  } else if (report.aiStatus === 'error') {
    banner.className = 'ai-banner ai-banner-error';
    banner.textContent = `AI 分析失败，本地分析仍可用：${report.aiError || '未知错误'}`;
  } else {
    banner.className = 'ai-banner ai-banner-local';
    banner.textContent = '本地规则分析';
  }
}

// ---- Header --------------------------------------------------------------
function renderHeader(report) {
  document.getElementById('pageUrl').textContent = report.url || '--';
  const ts = report.timestamp ? new Date(report.timestamp).toLocaleString('zh-CN') : '--';
  document.getElementById('timestamp').textContent = ts;
}

// ---- Overall Score -------------------------------------------------------
function renderOverallScore(report) {
  const score = report.overallScore;
  const scoreEl = document.getElementById('overallScore');
  const ring = document.getElementById('overallRing');
  const circumference = 439.8;

  if (score == null) {
    scoreEl.textContent = '--';
    ring.style.strokeDashoffset = circumference;
    ring.style.stroke = 'var(--text-muted)';
  } else {
    const offset = circumference - (score / 100) * circumference;
    requestAnimationFrame(() => {
      ring.style.strokeDashoffset = offset;
      if (score >= 80) ring.style.stroke = '#34d399';
      else if (score >= 50) ring.style.stroke = '#fbbf24';
      else ring.style.stroke = '#f87171';
    });
    scoreEl.textContent = score;
  }

  // Grade
  const gradeEl = document.getElementById('scoreGrade');
  gradeEl.innerHTML = '';
  if (score == null) {
    gradeEl.innerHTML = '<div class="grade-text" style="color:var(--text-muted)">数据不足</div>';
  } else {
    let grade, desc;
    if (score >= 90) { grade = '优秀'; desc = '性能表现极佳'; }
    else if (score >= 80) { grade = '良好'; desc = '大部分指标达标'; }
    else if (score >= 60) { grade = '一般'; desc = '存在明显优化空间'; }
    else if (score >= 40) { grade = '较差'; desc = '多项指标需要改善'; }
    else { grade = '差'; desc = '急需性能优化'; }
    const color = score >= 80 ? 'var(--green)' : score >= 50 ? 'var(--yellow)' : 'var(--red)';
    // Static structure only — no dynamic interpolation
    const gradeDiv = document.createElement('div');
    gradeDiv.className = 'grade-text';
    gradeDiv.style.color = color;
    gradeDiv.textContent = grade;
    const descDiv = document.createElement('div');
    descDiv.className = 'grade-desc';
    descDiv.textContent = desc;
    gradeEl.appendChild(gradeDiv);
    gradeEl.appendChild(descDiv);
  }

  // Category scores
  const cats = report.categories || {};
  const catEl = document.getElementById('categoryScores');
  catEl.innerHTML = '';
  const catDefs = [
    { key: 'loadingSpeed', name: '加载速度' },
    { key: 'interactivity', name: '交互响应' },
    { key: 'visualStability', name: '视觉稳定性' },
    { key: 'resourceEfficiency', name: '资源效率' }
  ];

  for (const { key, name } of catDefs) {
    const v = cats[key];
    const color = v == null ? 'var(--text-muted)' : v >= 80 ? 'var(--green)' : v >= 50 ? 'var(--yellow)' : 'var(--red)';
    const displayV = v == null ? '--' : String(v);
    const barPct = v == null ? 0 : v;

    const item = document.createElement('div');
    item.className = 'cat-item';

    const header = document.createElement('div');
    header.className = 'cat-header';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'cat-name';
    nameSpan.textContent = name;
    const scoreSpan = document.createElement('span');
    scoreSpan.className = 'cat-score';
    scoreSpan.style.color = color;
    scoreSpan.textContent = displayV;
    header.appendChild(nameSpan);
    header.appendChild(scoreSpan);

    const bar = document.createElement('div');
    bar.className = 'cat-bar';
    const fill = document.createElement('div');
    fill.className = 'cat-fill';
    fill.style.width = barPct + '%';
    fill.style.background = color;
    bar.appendChild(fill);

    item.appendChild(header);
    item.appendChild(bar);
    catEl.appendChild(item);
  }
}

// ---- Core Web Vitals ----------------------------------------------------
function renderVitals(report) {
  const vitals = [
    { key: 'fp', name: 'FP', desc: '首次绘制', unit: 'ms', rated: false },
    { key: 'fcp', name: 'FCP', desc: '首次内容绘制', unit: 'ms', rated: true },
    { key: 'lcp', name: 'LCP', desc: '最大内容绘制', unit: 'ms', rated: true },
    { key: 'ttfb', name: 'TTFB', desc: '首字节时间', unit: 'ms', rated: true },
    { key: 'cls', name: 'CLS', desc: '累积布局偏移', unit: '', rated: true },
    { key: 'inp', name: 'INP', desc: '下次绘制交互延迟', unit: 'ms', rated: true }
  ];

  const el = document.getElementById('vitalsGrid');
  el.innerHTML = '';

  for (const { key, name, desc, unit, rated } of vitals) {
    const m = report.coreWebVitals?.[key];
    const card = document.createElement('div');
    card.className = 'vital-card';

    const nameDiv = document.createElement('div');
    nameDiv.className = 'vital-name';
    nameDiv.textContent = name;

    const descSpan = document.createElement('span');
    descSpan.style.cssText = 'font-weight:400;font-size:10px;margin-left:4px';
    descSpan.textContent = desc;
    nameDiv.appendChild(descSpan);

    const valueDiv = document.createElement('div');
    const unitDiv = document.createElement('div');
    unitDiv.className = 'vital-unit';
    unitDiv.textContent = unit;

    if (!m || m.value == null) {
      valueDiv.className = 'vital-value';
      valueDiv.style.color = 'var(--text-muted)';
      if (key === 'inp' && m) {
        valueDiv.textContent = '暂无交互样本';
      } else {
        valueDiv.textContent = '暂无样本';
      }
      card.appendChild(nameDiv);
      card.appendChild(valueDiv);
      card.appendChild(unitDiv);
    } else if (!rated) {
      // Informational metric — no rating badge
      valueDiv.className = 'vital-value';
      valueDiv.textContent = m.value + unit;
      card.appendChild(nameDiv);
      card.appendChild(valueDiv);
    } else {
      const v = m.value;
      const r = m.rating;
      valueDiv.className = 'vital-value ' + valueClass(r);
      valueDiv.textContent = v + unit;
      const ratingDiv = document.createElement('div');
      ratingDiv.className = 'vital-rating ' + ratingClass(r);
      ratingDiv.textContent = ratingLabel(r);

      // INP special case: show "暂无交互样本" when null
      if (key === 'inp' && v == null) {
        valueDiv.textContent = '暂无交互样本';
      }

      card.appendChild(nameDiv);
      card.appendChild(valueDiv);
      card.appendChild(ratingDiv);
    }
    el.appendChild(card);
  }
}

// ---- Navigation Timeline -------------------------------------------------
function renderTimeline(report) {
  const nav = report.navigation;
  const el = document.getElementById('navTimeline');

  if (!nav) {
    el.innerHTML = '<div class="empty-state">无导航数据</div>';
    return;
  }

  const phases = [
    { key: 'dns', label: 'DNS', max: 200 },
    { key: 'tcp', label: 'TCP', max: 200 },
    { key: 'ssl', label: 'SSL', max: 300 },
    { key: 'ttfb', label: 'TTFB', max: 800 },
    { key: 'domContentLoaded', label: 'DOM 就绪', max: 3000 },
    { key: 'loadComplete', label: '加载完成', max: 5000 }
  ];

  el.innerHTML = '';

  const maxVal = Math.max(...phases.map(pp => {
    const d = nav[pp.key];
    return (d && d.value != null) ? d.value : 0;
  }), 1);

  for (const p of phases) {
    const data = nav[p.key];
    const v = (data && data.value != null) ? data.value : 0;
    const maxHeight = 80;
    const height = Math.max(4, (v / maxVal) * maxHeight);
    const color = v > p.max ? 'var(--red)' : v > p.max * 0.6 ? 'var(--yellow)' : 'var(--green)';
    const displayVal = (data && data.value != null) ? `${data.value}ms` : '暂无样本';

    const bar = document.createElement('div');
    bar.className = 'timeline-bar';
    bar.style.flex = v || 0.1;

    const inner = document.createElement('div');
    inner.className = 'timeline-bar-inner';
    inner.style.height = height + 'px';
    inner.style.background = color;
    bar.appendChild(inner);

    const valDiv = document.createElement('div');
    valDiv.className = 'timeline-bar-value';
    valDiv.textContent = displayVal;
    bar.appendChild(valDiv);

    const labelDiv = document.createElement('div');
    labelDiv.className = 'timeline-bar-label';
    labelDiv.textContent = p.label;
    bar.appendChild(labelDiv);

    el.appendChild(bar);
  }
}

// ---- Resources -----------------------------------------------------------
function renderResources(report) {
  const res = report.resources;
  if (!res) {
    document.getElementById('resourceSummary').innerHTML = '<div class="empty-state">无资源数据</div>';
    document.getElementById('resourceChart').innerHTML = '';
    return;
  }

  // Summary
  const summaryEl = document.getElementById('resourceSummary');
  summaryEl.innerHTML = '';
  const stats = [
    { value: String(res.totalCount != null ? res.totalCount : '--'), label: '请求数' },
    { value: RuntimeUtils.formatBytes(res.totalSizeBytes), label: '总大小' },
    { value: String(res.slowCount != null ? res.slowCount : 0), label: '慢请求(>1s)', color: (res.slowCount != null ? res.slowCount : 0) > 0 ? 'var(--yellow)' : 'var(--green)' },
    { value: String(Object.keys(res.byType || {}).length), label: '资源类型' }
  ];

  for (const s of stats) {
    const stat = document.createElement('div');
    stat.className = 'res-stat';
    const val = document.createElement('div');
    val.className = 'res-stat-value';
    val.textContent = s.value;
    if (s.color) val.style.color = s.color;
    const lbl = document.createElement('div');
    lbl.className = 'res-stat-label';
    lbl.textContent = s.label;
    stat.appendChild(val);
    stat.appendChild(lbl);
    summaryEl.appendChild(stat);
  }

  // Chart by type
  const byType = res.byType || {};
  const chartEl = document.getElementById('resourceChart');
  chartEl.innerHTML = '';

  if (Object.keys(byType).length === 0) return;

  const maxSize = Math.max(...Object.values(byType).map(d => d.sizeBytes || 0), 1);
  const colors = ['#6366f1', '#8b5cf6', '#a78bfa', '#34d399', '#fbbf24', '#f87171', '#60a5fa', '#f472b6'];

  let i = 0;
  for (const [type, data] of Object.entries(byType)) {
    const hasUnavailableSize = data.hasSizeData === false;
    const pct = Math.round(((data.sizeBytes || 0) / maxSize) * 100);
    const color = colors[i % colors.length];

    const row = document.createElement('div');
    row.className = 'res-bar-row';

    const label = document.createElement('span');
    label.className = 'res-bar-label';
    label.textContent = displayEnum('resourceType', type, type);

    const track = document.createElement('div');
    track.className = 'res-bar-track';
    const fill = document.createElement('div');
    if (hasUnavailableSize) {
      fill.className = 'res-bar-fill res-bar-fill--unavailable';
      fill.style.width = '0%';
      fill.style.background = 'transparent';
      fill.textContent = RuntimeUtils.formatBytes(null);
    } else {
      fill.className = 'res-bar-fill';
      fill.style.width = pct + '%';
      fill.style.background = color;
      fill.textContent = RuntimeUtils.formatBytes(data.sizeBytes);
    }
    track.appendChild(fill);

    const count = document.createElement('span');
    count.className = 'res-bar-count';
    count.textContent = (data.count || 0) + ' 项请求';

    row.appendChild(label);
    row.appendChild(track);
    row.appendChild(count);
    chartEl.appendChild(row);
    i++;
}
}

function renderDomMemory(report) {
  const dom = report.dom;
  const mem = report.memory;
  const conn = report.connection;
  const el = document.getElementById('domMemoryGrid');
  el.innerHTML = '';

  // Show empty state when all data sources are missing
  if (!dom && !mem && !conn) {
    el.innerHTML = '<div class="empty-state">无数据</div>';
    return;
  }

  const items = [];

  if (dom) {
    items.push({
      label: 'DOM 节点数',
      value: dom.totalNodes != null ? dom.totalNodes.toLocaleString() : '暂无样本',
      detail: dom.largeDOM ? '⚠ 节点过多' : ''
    });
    items.push({
      label: 'DOM 深度',
      value: dom.maxDepth != null ? String(dom.maxDepth) : '暂无样本',
      detail: ''
    });
    items.push({
      label: '图片缺尺寸',
      value: dom.imagesWithoutSize != null ? String(dom.imagesWithoutSize) : '暂无样本',
      detail: dom.imagesWithoutSize > 0 ? '⚠ 影响 CLS' : ''
    });
    if (dom.longList && dom.longList.unoptimizedCount > 0) {
      const worst = dom.longList.longListContainers.find(c => !c.hasVirtualization);
      const count = worst ? worst.childCount : dom.longList.unoptimizedCount;
      items.push({
        label: '长列表未虚拟化',
        value: count != null ? count.toLocaleString() + ' 项' : '检测到',
        detail: '⚠ 大量列表项直接渲染，滚动性能差'
      });
    }
  }

  if (mem) {
    items.push({
      label: 'JS 堆内存',
      value: `${mem.usedJSHeapMB} MB`,
      detail: `总量 ${mem.totalJSHeapMB} MB / 上限 ${mem.limitMB} MB`
    });
  }

  if (conn) {
    items.push({
      label: '网络',
      value: conn.effectiveType || '--',
      detail: `RTT ${conn.rtt}ms · 下行 ${conn.downlink}Mbps`
    });
  }

  for (const item of items) {
    const card = document.createElement('div');
    card.className = 'dm-card';

    const label = document.createElement('div');
    label.className = 'dm-label';
    label.textContent = item.label;

    const value = document.createElement('div');
    value.className = 'dm-value';
    value.textContent = item.value;

    const detail = document.createElement('div');
    detail.className = 'dm-detail';
    detail.textContent = item.detail;

    card.appendChild(label);
    card.appendChild(value);
    card.appendChild(detail);
    el.appendChild(card);
  }
}

// ---- Issues (local) ------------------------------------------------------
function renderIssues(report) {
  // Priority summary — compute critical+high count for score section banner
  const summaryEl = document.getElementById('prioritySummary');
  if (summaryEl) {
    if (!Array.isArray(report.keyIssues)) {
      summaryEl.textContent = '--';
      summaryEl.className = 'priority-summary priority-summary--missing';
    } else if (report.keyIssues.length === 0) {
      summaryEl.textContent = '0';
      summaryEl.className = 'priority-summary priority-summary--none';
    } else {
      let count = 0;
      for (const issue of report.keyIssues) {
        const sev = RuntimeUtils.normalizeEnum(issue.severity, VALID_SEVERITY, 'medium');
        if (sev === 'critical' || sev === 'high') count++;
      }
      summaryEl.textContent = String(count);
      summaryEl.className = count > 0 ? 'priority-summary' : 'priority-summary priority-summary--none';
    }
  }

  const issues = report.keyIssues || [];
  const el = document.getElementById('issuesList');
  el.innerHTML = '';

  if (issues.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '当前已采集指标未发现明显性能瓶颈';
    el.appendChild(empty);
    return;
  }

  for (const issue of issues) {
    const sev = RuntimeUtils.normalizeEnum(issue.severity, VALID_SEVERITY, 'medium');
    const card = document.createElement('div');
    card.className = 'issue-card ' + sev;

    const header = document.createElement('div');
    header.className = 'issue-header';

    const title = document.createElement('span');
    title.className = 'issue-title';
    title.textContent = issue.title || '';
    header.appendChild(title);

    const badge = document.createElement('span');
    badge.className = 'severity-badge severity-' + sev;
    badge.textContent = displayEnum('severity', sev);
    header.appendChild(badge);

    if (issue.metric) {
      const metric = document.createElement('span');
      metric.className = 'issue-metric';
      metric.textContent = issue.metric;
      header.appendChild(metric);
    }

    card.appendChild(header);

    const detail = document.createElement('div');
    detail.className = 'issue-detail';
    detail.textContent = issue.detail || '';
    card.appendChild(detail);

    el.appendChild(card);
  }
}

// ---- Optimizations (local) -----------------------------------------------
function renderOptimizations(report) {
  const opts = report.optimizations || [];
  const el = document.getElementById('optimizationsList');
  el.innerHTML = '';

  if (opts.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = '未检测到优化建议';
    el.appendChild(empty);
    return;
  }

  for (const opt of opts) {
    const priority = RuntimeUtils.normalizeEnum(opt.priority, VALID_SEVERITY, 'medium');
    const card = document.createElement('div');
    card.className = 'opt-card ' + priority;

    const header = document.createElement('div');
    header.className = 'opt-header';

    const title = document.createElement('span');
    title.className = 'opt-title';
    title.textContent = opt.title || '';
    header.appendChild(title);

    const badge = document.createElement('span');
    badge.className = 'priority-badge priority-' + priority;
    badge.textContent = displayEnum('severity', priority);
    header.appendChild(badge);

    if (opt.category) {
      const cat = document.createElement('span');
      cat.className = 'opt-category';
      cat.textContent = displayEnum('category', opt.category, opt.category);
      header.appendChild(cat);
    }

    card.appendChild(header);

    const detail = document.createElement('div');
    detail.className = 'opt-detail';
    detail.textContent = opt.detail || '';
    card.appendChild(detail);

    const meta = document.createElement('div');
    meta.className = 'opt-meta';
    const effort = document.createElement('span');
    effort.textContent = `工作量: ${displayEnum('effort', opt.effort) || '--'}`;
    const impact = document.createElement('span');
    impact.textContent = `影响: ${displayEnum('impact', opt.impact) || '--'}`;
    meta.appendChild(effort);
    meta.appendChild(impact);
    card.appendChild(meta);

    if (opt.actionItems && opt.actionItems.length) {
      const ul = document.createElement('ul');
      ul.className = 'action-items';
      for (const a of opt.actionItems) {
        const li = document.createElement('li');
        li.textContent = a;
        ul.appendChild(li);
      }
      card.appendChild(ul);
    }

    el.appendChild(card);
  }
}


// ---- Interaction Probe ----------------------------------------------------
function renderInteractionProbe(report) {
  const section = document.getElementById('interactionProbeSection');
  const statusEl = document.getElementById('interactionProbeStatus');
  const resultsEl = document.getElementById('interactionProbeResults');

  section.classList.add('hidden');
  statusEl.textContent = '';
  resultsEl.innerHTML = '';

  if (!report) return;
  section.classList.remove('hidden');

  const probe = report.interactionProbe;
  if (!probe) {
    statusEl.textContent = '尚未执行交互响应测试。测试会短暂滚动当前页面并恢复原位置。';
    return;
  }

  if (probe.status === 'completed') {
    const items = [
      { label: '中位滚动绘制反馈', value: probe.medianFrameResponseMs != null ? fmtMs(probe.medianFrameResponseMs) : '暂无样本' },
      { label: '最慢滚动绘制反馈', value: probe.maxFrameResponseMs != null ? fmtMs(probe.maxFrameResponseMs) : '暂无样本' },
      { label: '完成步骤', value: `${probe.stepsCompleted}/${probe.stepsAttempted}` },
      { label: '主线程阻塞时间', value: probe.totalBlockingTimeMs != null ? fmtMs(probe.totalBlockingTimeMs) : '暂无样本' },
      { label: '新增 DOM 节点', value: probe.domNodesAdded != null ? probe.domNodesAdded.toLocaleString('zh-CN') : '暂无样本' },
      { label: '页面高度增量', value: probe.heightGrowthPx != null ? `${probe.heightGrowthPx}px` : '暂无样本' }
    ];

    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'res-stat';
      const val = document.createElement('div');
      val.className = 'res-stat-value';
      val.textContent = item.value;
      const lbl = document.createElement('div');
      lbl.className = 'res-stat-label';
      lbl.textContent = item.label;
      row.appendChild(val);
      row.appendChild(lbl);
      resultsEl.appendChild(row);
    }

    const incDiv = document.createElement('div');
    incDiv.style.cssText = 'margin-top:12px;font-weight:500';
    incDiv.textContent = `增量加载：${probe.incrementalLoadDetected ? '检测到' : '未检测到'}`;
    resultsEl.appendChild(incDiv);

    statusEl.textContent = '交互响应测试已完成。';
  } else if (probe.status === 'unsupported') {
    statusEl.textContent = '当前环境不支持页面交互测试。';
  } else if (probe.status === 'not-scrollable') {
    statusEl.textContent = '页面没有可滚动内容，未执行滚动测试。';
  } else {
    statusEl.textContent = `交互测试失败：${probe.error || '未知错误'}`;
  }
}
// ---- AI Insights ---------------------------------------------------------
function renderAiInsights(report) {
  const section = document.getElementById('aiInsightsSection');
  const aiContainer = document.getElementById('aiIssuesContainer');
  const optContainer = document.getElementById('aiOptimizationsContainer');

  // Always start hidden; only show on success with actual content
  section.classList.add('hidden');
  aiContainer.innerHTML = '';
  optContainer.innerHTML = '';

  if (report.aiStatus !== 'success' || !report.aiInsights) return;

  const ai = report.aiInsights;

  // AI Issues
  if (ai.keyIssues && ai.keyIssues.length > 0) {
    const title = document.createElement('h3');
    title.className = 'section-subtitle';
    title.textContent = 'AI 发现的问题';
    aiContainer.appendChild(title);

    const list = document.createElement('div');
    list.className = 'issues-list';

    for (const issue of ai.keyIssues) {
      const sev = RuntimeUtils.normalizeEnum(issue.severity, VALID_SEVERITY, 'medium');
      const card = document.createElement('div');
      card.className = 'issue-card ' + sev;

      const header = document.createElement('div');
      header.className = 'issue-header';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'issue-title';
      titleSpan.textContent = issue.title || '';
      header.appendChild(titleSpan);
      const badge = document.createElement('span');
      badge.className = 'severity-badge severity-' + sev;
      badge.textContent = displayEnum('severity', sev);
      header.appendChild(badge);
      card.appendChild(header);

      const detail = document.createElement('div');
      detail.className = 'issue-detail';
      detail.textContent = issue.detail || '';
      card.appendChild(detail);

      list.appendChild(card);
    }
    aiContainer.appendChild(list);
  }

  // AI Optimizations
  if (ai.optimizations && ai.optimizations.length > 0) {
    const title = document.createElement('h3');
    title.className = 'section-subtitle';
    title.textContent = 'AI 优化建议';
    aiContainer.appendChild(title);

    const list = document.createElement('div');
    list.className = 'optimizations-list';

    for (const opt of ai.optimizations) {
      const priority = RuntimeUtils.normalizeEnum(opt.priority, VALID_SEVERITY, 'medium');
      const card = document.createElement('div');
      card.className = 'opt-card ' + priority;

      const header = document.createElement('div');
      header.className = 'opt-header';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'opt-title';
      titleSpan.textContent = opt.title || '';
      header.appendChild(titleSpan);
      const badge = document.createElement('span');
      badge.className = 'priority-badge priority-' + priority;
      badge.textContent = displayEnum('severity', priority);
      header.appendChild(badge);
      if (opt.category) {
        const cat = document.createElement('span');
        cat.className = 'opt-category';
        cat.textContent = displayEnum('category', opt.category, opt.category);
        header.appendChild(cat);
      }
      card.appendChild(header);

      const detail = document.createElement('div');
      detail.className = 'opt-detail';
      detail.textContent = opt.detail || '';
      card.appendChild(detail);

      const meta = document.createElement('div');
      meta.className = 'opt-meta';
      const effort = document.createElement('span');
      effort.textContent = `工作量: ${displayEnum('effort', opt.effort) || '--'}`;
      const impact = document.createElement('span');
      impact.textContent = `影响: ${displayEnum('impact', opt.impact) || '--'}`;
      meta.appendChild(effort);
      meta.appendChild(impact);
      card.appendChild(meta);

      if (opt.actionItems && opt.actionItems.length) {
        const ul = document.createElement('ul');
        ul.className = 'action-items';
        for (const a of opt.actionItems) {
          const li = document.createElement('li');
          li.textContent = a;
          ul.appendChild(li);
        }
        card.appendChild(ul);
      }

      list.appendChild(card);
    }
    aiContainer.appendChild(list);
  }

  section.classList.remove('hidden');

  // Update issues section source label
  document.querySelector('#issuesSection .section-source').textContent =
    report.analysisSource === 'ai-enhanced' ? 'AI 增强' : '本地规则分析';
}

// ---- Rescan handler ------------------------------------------------------
function setButtonsDisabled(disabled) {
  document.getElementById('rescanBtn').disabled = disabled;
  document.getElementById('backBtn').disabled = disabled;
  document.getElementById('exportBtn').disabled = disabled;
  const probeBtn = document.getElementById('runInteractionProbeBtn');
  if (probeBtn) probeBtn.disabled = disabled;
  const reportRoot = document.querySelector('.report');
  if (reportRoot) reportRoot.setAttribute('aria-busy', String(disabled));
  if (disabled) {
    document.getElementById('rescanBtn').textContent = '扫描中...';
  } else {
    document.getElementById('rescanBtn').textContent = '重新扫描';
  }
}

// ---- Export helpers (pure, testable) ------------------------------------
function getExportFilename(url, timestamp) {
  let host;
  try {
    host = new URL(url).hostname;
  } catch (_) {
    host = 'page';
  }
  host = host.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  const d = new Date(timestamp);
  const pad = n => String(n).padStart(2, '0');
  const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  return `perf-report-${host}-${ts}.html`;
}

function buildExportHtml(documentElement, cssText) {
  const clone = documentElement.cloneNode(true);
  // Remove scripts
  clone.querySelectorAll('script').forEach(s => s.remove());
  // Remove buttons
  clone.querySelectorAll('button').forEach(b => b.remove());
  // Remove external stylesheets
  clone.querySelectorAll('link[rel="stylesheet"]').forEach(l => l.remove());
  // Insert inline <style>
  const style = clone.ownerDocument.createElement('style');
  style.textContent = cssText;
  clone.querySelector('head').appendChild(style);
  return '<!DOCTYPE html>\n' + new XMLSerializer().serializeToString(clone);
}

// ---- Export handler ------------------------------------------------------
async function handleExport() {
  if (!lastReport) return;

  const btn = document.getElementById('exportBtn');
  btn.textContent = '导出中...';
  btn.disabled = true;
  announce('正在导出报告...');

  try {
    const cssUrl = chrome.runtime.getURL('report/report.css');
    const resp = await fetch(cssUrl);
    if (!resp.ok) throw new Error('CSS fetch failed');
    const cssText = await resp.text();

    const html = buildExportHtml(document.documentElement, cssText);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = getExportFilename(lastReport.url, lastReport.timestamp);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (_) {
    announce('导出失败');
    let errDiv = document.getElementById('targetClosedBanner');
    if (!errDiv) {
      errDiv = document.createElement('div');
      errDiv.id = 'targetClosedBanner';
      errDiv.className = 'ai-banner ai-banner-error';
      errDiv.textContent = '导出失败，请刷新报告页后重试';
      const banner = document.getElementById('aiStatusBanner');
      banner.parentNode.insertBefore(errDiv, banner.nextSibling);
    }
  } finally {
    btn.textContent = '导出 HTML';
    btn.disabled = false;
    announce('报告导出完成');
  }
}

document.getElementById('rescanBtn').addEventListener('click', async () => {
  if (!currentTargetTabId) {
    announce('无法找到目标页面');
    return;
  }

  // Verify tab still exists
  try {
    await chrome.tabs.get(currentTargetTabId);
  } catch (_) {
    announce('目标页面已关闭');
    // Reuse existing error banner to prevent duplicates
    let errDiv = document.getElementById('targetClosedBanner');
    if (!errDiv) {
      errDiv = document.createElement('div');
      errDiv.id = 'targetClosedBanner';
      errDiv.className = 'ai-banner ai-banner-error';
      errDiv.textContent = '目标页面已关闭，无法重新扫描';
      const banner = document.getElementById('aiStatusBanner');
      banner.parentNode.insertBefore(errDiv, banner.nextSibling);
    }
    return;
  }

  // Remove any leftover target-closed banner
  const oldBanner = document.getElementById('targetClosedBanner');
  if (oldBanner) oldBanner.remove();

  setButtonsDisabled(true);
  announce('正在重新扫描...');

  chrome.runtime.sendMessage(RuntimeUtils.buildScanMessage(currentTargetTabId), (response) => {
    if (chrome.runtime.lastError) {
      announce('通信失败');
      setButtonsDisabled(false);
      return;
    }
    if (!response?.success) {
      announce('扫描失败: ' + (response?.error || '未知错误'));
      setButtonsDisabled(false);
    }
    // On success, buttons stay disabled until REPORT_REFRESH arrives or timeout
  });
});

// ---- Back to page handler ------------------------------------------------
document.getElementById('backBtn').addEventListener('click', async () => {
  if (!currentTargetTabId) {
    announce('无法找到目标页面');
    return;
  }

  setButtonsDisabled(true);
  chrome.runtime.sendMessage({ type: 'ACTIVATE_TARGET_TAB' }, (response) => {
    if (chrome.runtime.lastError) {
      announce('通信失败');
      setButtonsDisabled(false);
      return;
    }
    if (!response?.success) {
      announce(response?.error || '无法返回目标页面');
      setButtonsDisabled(false);
    } else {
      setButtonsDisabled(false);
    }
  });
});

// ---- Interaction Probe handler -------------------------------------------
document.getElementById('runInteractionProbeBtn').addEventListener('click', async () => {
  if (!currentTargetTabId) {
    document.getElementById('interactionProbeStatus').textContent = '无法找到目标页面';
    return;
  }

  setButtonsDisabled(true);
  document.getElementById('interactionProbeStatus').textContent = '正在测试滚动交互响应...';
  announce('正在测试滚动交互响应...');

  chrome.runtime.sendMessage({ type: 'RUN_INTERACTION_PROBE', tabId: currentTargetTabId }, (response) => {
    if (chrome.runtime.lastError) {
      document.getElementById('interactionProbeStatus').textContent = '通信失败';
      announce('通信失败');
      setButtonsDisabled(false);
      return;
    }
    if (!response?.success) {
      document.getElementById('interactionProbeStatus').textContent = response?.error || '交互测试失败';
      announce('交互测试失败');
      setButtonsDisabled(false);
    }
  });
});

document.getElementById('exportBtn').addEventListener('click', handleExport);

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'SCAN_PROGRESS') {
    const labels = {
      collecting: '正在采集性能数据...',
      analyzing: '正在 AI 分析...',
      probing: '正在测试滚动交互响应...',
      opening: '正在打开报告...'
    };
    announce(labels[message.stage] || '扫描中...');
  }

  if (message.type === 'REPORT_REFRESH') {
    // Reload report
    chrome.runtime.sendMessage({ type: 'GET_REPORT' }).then(resp => {
      if (resp?.report) {
        render(resp.report);
        announce('报告已更新');
      }
    }).catch(() => {}).finally(() => {
      setButtonsDisabled(false);
    });
  }
});

// ---- Load initial data ---------------------------------------------------
(async function init() {
  try {
    // Read directly — extension pages have full chrome.storage access
    let data = await chrome.storage.session.get('lastReport');
    let report = data.lastReport;

    // Fallback to local with expiry (mirrors background GET_REPORT)
    if (!report) {
      const localData = await chrome.storage.local.get('lastReport');
      report = localData.lastReport;
      if (report && report._expiresAt && Date.now() > report._expiresAt) {
        await chrome.storage.local.remove('lastReport');
        report = null;
      }
    }

    render(report || null);
  } finally {
    // Always reveal — loading spinner hidden, report shown
    document.getElementById('initLoading').classList.add('hidden');
    document.getElementById('reportRoot').classList.remove('hidden');
  }
})();
