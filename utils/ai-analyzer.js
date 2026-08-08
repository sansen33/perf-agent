/**
 * AIAnalyzer — formats performance data into prompts, calls the AI API,
 * and validates / sanitizes the response.
 */
const AIAnalyzer = {
  // ---- Budget constants -------------------------------------------------
  ANALYSIS_TIMEOUT_MS: 300000,
  ANALYSIS_MAX_TOKENS: 4096,
  MAX_AI_ISSUES: 5,
  MAX_AI_OPTIMIZATIONS: 8,

  API_DEFAULTS: {
    endpoint: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    temperature: 0.3,
    maxTokens: 4096
  },

  // ---- Prompt builder ---------------------------------------------------
  buildPrompt(metrics) {
    const cwv = metrics.coreWebVitals || {};
    const scores = metrics.scores || {};

    let probeLine = '';
    if (metrics.interactionProbe && metrics.interactionProbe.status === 'completed') {
      const p = metrics.interactionProbe;
      probeLine = `\n## 滚动交互探针\n- 状态: ${p.status}\n- 完成步骤: ${p.stepsCompleted}/${p.stepsAttempted}\n- 中位绘制反馈: ${p.medianFrameResponseMs != null ? p.medianFrameResponseMs + 'ms' : 'N/A'}\n- 主线程阻塞时间: ${p.totalBlockingTimeMs != null ? p.totalBlockingTimeMs + 'ms' : 'N/A'}\n- 新增 DOM 节点: ${p.domNodesAdded != null ? p.domNodesAdded : 'N/A'}\n- 页面高度增量: ${p.heightGrowthPx != null ? p.heightGrowthPx + 'px' : 'N/A'}\n`;
    }

    return `你是一位 Web 性能专家。请分析以下 H5（移动端网页）页面的性能指标，提供自动化规则之外的其他性能问题和优化建议。

重要：不要生成评分、评级或分类。只提供：
1. **关键问题** — 最多 5 个性能问题，含严重性（critical/high/medium/low）、指标名称和详细描述。
2. **优化建议** — 最多 8 个可执行方案，含优先级（critical/high/medium/low）、分类（loading/server/stability/interactivity/resources/dom/memory）、工作量（low/medium/high）、影响（low/medium/high）、详细描述和操作步骤。

## 页面信息
- URL: ${metrics.url}
- 视口: ${metrics.dom?.viewportWidth}x${metrics.dom?.viewportHeight} @ ${metrics.dom?.devicePixelRatio}x
- 网络: ${metrics.connection ? `${metrics.connection.effectiveType} (RTT ${metrics.connection.rtt}ms, 下行 ${metrics.connection.downlink}Mbps)` : 'N/A'}

## 核心网页指标
| 指标 | 值 | 评级 |
|------|----|------|
| FCP（首次内容绘制） | ${cwv.fcp != null ? cwv.fcp + 'ms' : 'N/A'} | ${scores.fcp || 'N/A'} |
| LCP（最大内容绘制） | ${cwv.lcp != null ? cwv.lcp + 'ms' : 'N/A'} | ${scores.lcp || 'N/A'} |
| TTFB（首字节时间） | ${cwv.ttfb != null ? cwv.ttfb + 'ms' : 'N/A'} | ${scores.ttfb || 'N/A'} |
| CLS（累积布局偏移） | ${cwv.cls != null ? cwv.cls : 'N/A'} | ${scores.cls || 'N/A'} |
| INP（下次绘制交互延迟） | ${cwv.inp != null ? cwv.inp + 'ms' : 'N/A'} | ${scores.inp || 'N/A'} |

## 导航时序
| 阶段 | 耗时（ms） |
|------|-----------|
| DNS 解析 | ${metrics.navigation?.dns != null ? metrics.navigation.dns : 'N/A'} |
| TCP 连接 | ${metrics.navigation?.tcp != null ? metrics.navigation.tcp : 'N/A'} |
| TTFB | ${metrics.navigation?.ttfb != null ? metrics.navigation.ttfb : 'N/A'} |
| DOM 内容加载 | ${metrics.navigation?.domContentLoaded != null ? metrics.navigation.domContentLoaded : 'N/A'} |
| 完整页面加载 | ${metrics.navigation?.loadComplete != null ? metrics.navigation.loadComplete : 'N/A'} |

## 资源
- 总请求数: ${metrics.resources?.totalCount != null ? metrics.resources.totalCount : 'N/A'}
- 总大小: ${metrics.resources?.totalSizeBytes != null ? (metrics.resources.totalSizeBytes / 1024).toFixed(1) + ' KB' : 'N/A'}
- 慢资源（>1s）: ${metrics.resources?.slowResources ? metrics.resources.slowResources.length : 'N/A'}

## 资源分类
${(() => { const bt = metrics.resources?.byType; if (!bt || typeof bt !== 'object') return '- N/A'; return Object.entries(bt).map(([type, info]) => { const c = info?.count != null ? info.count : 'N/A'; const s = info?.sizeBytes != null ? (info.sizeBytes / 1024).toFixed(1) + ' KB' : 'N/A'; const sc = info?.slowCount != null ? info.slowCount : 'N/A'; return `- ${type}: ${c} 个，共 ${s}，慢资源 ${sc}`; }).join('\n') || '- N/A'; })()}


## 其他指标
- DOM 节点数: ${metrics.dom?.totalNodes != null ? metrics.dom.totalNodes : 'N/A'} ${metrics.dom?.largeDOM ? '(过多)' : ''}
- DOM 最大深度: ${metrics.dom?.maxDepth != null ? metrics.dom.maxDepth : 'N/A'}
- 缺少尺寸的图片: ${metrics.dom?.imagesWithoutSize != null ? metrics.dom.imagesWithoutSize : 'N/A'}
- 长任务: ${metrics.longTasks?.count != null ? metrics.longTasks.count : 'N/A'}（总阻塞: ${metrics.longTasks?.totalBlockingTimeMs != null ? metrics.longTasks.totalBlockingTimeMs + 'ms' : 'N/A'}）
- JS 堆内存: ${metrics.memory ? `${metrics.memory.usedJSHeapMB}MB / ${metrics.memory.totalJSHeapMB}MB (上限 ${metrics.memory.limitMB}MB)` : 'N/A'}${probeLine}
请按以下 JSON 格式回复（不要使用 markdown 代码块）：
{
  "keyIssues": [
    { "title": "...", "severity": "critical", "metric": "LCP", "detail": "..." }
  ],
  "optimizations": [
    {
      "title": "...",
      "priority": "critical",
      "category": "loading",
      "effort": "medium",
      "impact": "high",
      "detail": "详细的操作说明，说明为什么这样优化以及预期效果",
      "actionItems": ["步骤1: 具体操作", "步骤2: 具体操作", "步骤3: 具体操作"]
    }
  ]
}
每个优化方案必须包含 detail 描述和最多 5 个 actionItems，按实施顺序排列，每一项具体可执行。所有 title、detail、actionItems 必须使用简体中文。`;
  },

  // ---- API call ---------------------------------------------------------
  async analyze(metrics, config, { signal } = {}) {
    const endpoint = config?.endpoint || this.API_DEFAULTS.endpoint;
    const model = config?.model || this.API_DEFAULTS.model;
    const apiKey = config?.apiKey;
    const temperature = config?.temperature ?? this.API_DEFAULTS.temperature;
    const maxTokens = Math.min(config?.maxTokens ?? this.API_DEFAULTS.maxTokens, this.ANALYSIS_MAX_TOKENS);

    if (!apiKey) {
      throw new Error('未配置 API Key，请在扩展选项中设置。');
    }

    const prompt = this.buildPrompt(metrics);

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: '你是一位 Web 性能专家。始终只回复有效 JSON，不要使用 markdown 代码块。' },
          { role: 'user', content: prompt }
        ],
        temperature,
        max_tokens: maxTokens
      }),
      signal
    });

    if (!response.ok) {
      const statusText = `${response.status} ${response.statusText}`;
      throw new Error(`AI API 请求失败 (${statusText})。请检查 API 端点和密钥配置。`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    if (!content) throw new Error('AI 返回内容为空');

    return this._parseResponse(content);
  },

  // ---- Test connection --------------------------------------------------
  async testConnection(config, { signal } = {}) {
    const endpoint = config?.endpoint || this.API_DEFAULTS.endpoint;
    const model = config?.model || this.API_DEFAULTS.model;
    const apiKey = config?.apiKey;

    if (!apiKey) throw new Error('请先填写 API Key');

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Reply with just: {"ok":true}' }],
        max_tokens: 20,
        temperature: 0
      }),
      signal
    });

    if (!response.ok) {
      throw new Error(`API 连接失败 (${response.status})。请检查端点和密钥。`);
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';
    return { ok: true, model: data.model, content };
  },

  // ---- Parse AI response ------------------------------------------------
  _parseResponse(content) {
    let json = content.trim();

    // Strip markdown code fences
    const fenceMatch = json.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
    if (fenceMatch) json = fenceMatch[1].trim();

    try {
      return JSON.parse(json);
    } catch (e) {
      const objMatch = json.match(/\{[\s\S]*\}/);
      if (objMatch) {
        return JSON.parse(objMatch[0]);
      }
      throw new Error('AI 响应格式解析失败');
    }
  },

  // ---- Validate & sanitize AI result ------------------------------------
  VALID_SEVERITY: new Set(['critical', 'high', 'medium', 'low']),
  VALID_CATEGORY: new Set(['loading', 'server', 'stability', 'interactivity', 'resources', 'dom', 'memory']),
  VALID_EFFORT_IMPACT: new Set(['low', 'medium', 'high']),

  validateResult(value) {
    if (!value || typeof value !== 'object') return null;

    const issues = Array.isArray(value.keyIssues) ? value.keyIssues : [];
    const optimizations = Array.isArray(value.optimizations) ? value.optimizations : [];

    // Sanitize issues
    const validIssues = [];
    for (const item of issues.slice(0, this.MAX_AI_ISSUES)) {
      if (!item || typeof item !== 'object') continue;
      const severity = RuntimeUtils.normalizeEnum(item.severity, this.VALID_SEVERITY, 'medium');
      if (!this.VALID_SEVERITY.has(item.severity)) continue; // drop unknown

      validIssues.push({
        id: `ai-issue-${validIssues.length + 1}`,
        source: 'ai',
        title: String(item.title || '').substring(0, 160),
        severity,
        metric: item.metric ? String(item.metric).substring(0, 30) : undefined,
        category: RuntimeUtils.normalizeEnum(item.category, this.VALID_CATEGORY, 'loading'),
        detail: String(item.detail || '').substring(0, 1200)
      });
    }

    // Sanitize optimizations
    const validOpts = [];
    for (const item of optimizations.slice(0, this.MAX_AI_OPTIMIZATIONS)) {
      if (!item || typeof item !== 'object') continue;
      const priority = RuntimeUtils.normalizeEnum(item.priority, this.VALID_SEVERITY, 'medium');
      if (!this.VALID_SEVERITY.has(item.priority)) continue;

      const category = RuntimeUtils.normalizeEnum(item.category, this.VALID_CATEGORY, 'loading');
      if (!this.VALID_CATEGORY.has(item.category)) continue;

      const effort = RuntimeUtils.normalizeEnum(item.effort, this.VALID_EFFORT_IMPACT, 'medium');
      if (!this.VALID_EFFORT_IMPACT.has(item.effort)) continue;

      const impact = RuntimeUtils.normalizeEnum(item.impact, this.VALID_EFFORT_IMPACT, 'medium');
      if (!this.VALID_EFFORT_IMPACT.has(item.impact)) continue;

      let actionItems = Array.isArray(item.actionItems)
        ? item.actionItems.map(a => String(a || '').substring(0, 400)).filter(a => a.length > 0).slice(0, 5)
        : [];

      validOpts.push({
        id: `ai-optimization-${validOpts.length + 1}`,
        source: 'ai',
        title: String(item.title || '').substring(0, 160),
        priority,
        category,
        effort,
        impact,
        detail: String(item.detail || '').substring(0, 1200),
        actionItems
      });
    }

    if (validIssues.length === 0 && validOpts.length === 0) return null;

    return {
      keyIssues: validIssues,
      optimizations: validOpts
    };
  }
};
