# Antigravity Wrapped（中文汉化版）

把你在 **Google Antigravity** 的一整年，做成一份像 Spotify Wrapped 一样的年度回顾。

**Antigravity Wrapped** 读取你本机已有的会话历史（`~/.gemini/antigravity`），零依赖、100% 本地生成 24 页交互式故事卡片：活跃时长、年度主力模型、Token 消耗与 API 账单折算、高频 Skills、Agent 自主工作流、最高能的一天、对话画风摘录，以及你的 **Antigravity 专属人格**——附带 Web Audio 实时合成配乐和一张可保存的 1080×1920 隐私安全分享卡。

> 基于 [h0674/antigravity-wrapped](https://github.com/h0674/antigravity-wrapped) 汉化，保留原版英文可选，并优化了中文 CJK 字数统计、中文任务分类与中文对话画风识别。非官方社区项目，与 Google 或 Spotify 无关。

## 快速开始（100% 本地运行，零数据上传）

仅需 [Node.js](https://nodejs.org) **18 及以上版本**（推荐 22.5+），无需安装任何 npm 依赖。

### 方式一：使用 `npx` 一键运行（推荐）

```bash
npx -y github:ohayou0725/antigravity-wrapped
```

默认生成**中文版**，扫描本机 `~/.gemini/antigravity` 日志并输出到 `~/antigravity-wrapped/antigravity-wrapped-<year>.html`，随后自动在浏览器打开。

需要切换回**英文原版**时，加上 `--lang en`：

```bash
npx -y github:ohayou0725/antigravity-wrapped --lang en
```

### 方式二：安装为 Antigravity Skill

**macOS / Linux：**

```bash
git clone https://github.com/ohayou0725/antigravity-wrapped ~/.gemini/config/skills/antigravity-wrapped
```

安装后在任意对话中直接输入：

```text
Run /antigravity-wrapped
```

### 方式三：克隆到本地运行

```bash
git clone https://github.com/ohayou0725/antigravity-wrapped
cd antigravity-wrapped
node scripts/wrapped.mjs
```

## 常用参数

| 参数 | 说明 |
| --- | --- |
| `--lang <zh\|en>` | 输出语言：默认 `zh`（中文），传 `en` 切换为英文原版 |
| `--year <YYYY>` | 指定回顾年份（默认当前年份） |
| `--name <Name>` | 自定义封面和分享卡上显示的名字 |
| `--data <path>` | 自定义 Antigravity 数据目录（默认 `~/.gemini/antigravity`） |
| `--out <dir>` | 自定义输出目录（默认 `~/antigravity-wrapped`） |
| `--no-open` | 仅生成 HTML 与 JSON，不自动打开浏览器 |

## 隐私说明

- 所有日志解析与网页生成均在本机离线完成，不会向任何服务器上传数据。
- 网页故事页包含你的首条提示词、项目名与最长会话标题；最终导出的 **1080×1920 PNG 分享卡** 已自动隐藏提示词、项目名与会话标题，可直接公开发布。
