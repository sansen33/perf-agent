# PerfAgent — H5 性能诊断 Agent

一键扫描 H5 页面，自动定位 Core Web Vitals 瓶颈，内置 13 条专家规则 + 可接入自有 AI 模型协同诊断，输出结构化优化方案与可导出报告。

## 功能

- **一键扫描** — 点击扩展图标，自动采集当前页面性能数据
- **Core Web Vitals 全覆盖** — FCP、LCP、TTFB、CLS、INP 五项核心指标，含评分与历史对比
- **13 条内置规则** — 覆盖加载、服务端、稳定性、交互、资源、DOM、内存七大维度
- **AI 协同诊断**（可选） — 接入自有 OpenAI / DeepSeek 等兼容 API，获取规则之外的深度分析
- **滚动交互探针** — 检测页面滚动流畅度、主线程阻塞与增量加载行为
- **资源分类审计** — 按类型统计请求数、体积与慢资源，可视化占比
- **导出 HTML 报告** — 一键下载独立报告文件，离线可打开，无外部依赖
- **隐私优先** — 本地分析无需联网；AI 数据仅发送到用户配置的端点

## 安装

### Chrome Web Store（推荐）

> 即将上架

### 开发者模式

```bash
git clone git@github.com:sansen33/perf-agent.git
```

1. 打开 Chrome，地址栏输入 `chrome://extensions`
2. 开启右上角「开发者模式」
3. 点击「加载已解压的扩展程序」，选择 `perf-agent` 目录

## 使用

### 基础扫描

1. 打开任意 H5 页面
2. 点击工具栏 PerfAgent 图标
3. 点击「扫描当前页面」
4. 自动跳转报告页，查看完整诊断结果

### 启用 AI 分析

1. 点击扩展弹窗右上角 ⚙ 进入设置
2. 填写 API Key、端点、模型（支持 OpenAI / DeepSeek / Azure 等兼容接口）
3. 保存后重新扫描，报告将包含「AI 增强」标记

### 导出报告

报告页右上角点击「导出 HTML」，下载独立报告文件。离线打开无脚本错误、无外部请求。

## 权限说明

| 权限 | 用途 |
|------|------|
| `activeTab` | 扫描当前标签页性能数据 |
| `storage` | 存储配置与报告缓存 |
| `<all_urls>` | 支持扫描任意域名页面 |

不采集浏览历史，不上传数据到第三方服务器。

## 技术栈

- Manifest V3
- Chrome DevTools Performance API
- Service Worker（后台扫描调度）
- Content Script（页面数据采集）
- OpenAI 兼容 API（可选 AI 增强）

## License

MIT
