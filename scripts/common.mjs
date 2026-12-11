// Antigravity Wrapped: shared constants, argument unquoting, and scoring helpers.

export const GAP_CAP_MS = 10 * 60 * 1000; // idle gaps longer than this do not count as active time

// Use-case "genres", scored from the first prompts of each session.
export const CATEGORIES = [
  ['Building apps & sites', /\b(build|app|website|site|landing page|component|frontend|front-end|react|next\.?js|ui|page|feature|implement|dashboard|game|prototype|mvp|extension|fullstack|full-stack|mern)\b|开发|应用|网站|页面|组件|前端|功能|实现|仪表盘|小游戏|游戏|原型|插件|小程序/g],
  ['Fixing bugs', /\b(bug|bugs|error|errors|fix|fixing|broken|crash|crashing|failing|fails|doesn'?t work|not working|issue|traceback|exception|stack trace|debug)\b|报错|修复|故障|崩溃|失败|不工作|调试|排查|异常|卡死|闪退/g],
  ['Automation & agents', /\b(automate|automation|workflow|n8n|zapier|make\.com|agent|agents|cron|schedule|scheduled|webhook|integration|mcp|pipeline|bot|scrape|scraper|subagent)\b|自动化|工作流|定时|爬虫|脚本|集成|流水线|智能体|子代理/g],
  ['Writing & content', /\b(write|writing|rewrite|script|post|linkedin|email|copy|blog|article|caption|newsletter|youtube|outline|tweet|thread|hook|title|description|proposal|paper|humanize)\b|写一篇|撰写|改写|润色|推文|文章|文案|脚本|大纲|标题|简介|邮件|博客|串文|翻译|总结/g],
  ['Data & analysis', /\b(data|analy[sz]e|analysis|csv|spreadsheet|sheet|excel|chart|report|metrics|sql|database|numbers|stats|dashboard|forecast)\b|数据|分析|表格|图表|报表|指标|数据库|统计|预测/g],
  ['Research & learning', /\b(research|explain|what is|how does|how do|learn|compare|summari[sz]e|understand|teach|why does|find out|study|lecture|lectures|exam|syllabus|notes|topic|topics)\b|调研|解释|什么是|怎么用|如何|学习|对比|理解|原理|为什么|笔记|资料|研究/g],
  ['Design & media', /\b(design|logo|thumbnail|image|images|video|animation|animate|color|font|style|brand|branding|figma|render|edit|photo|music|pdf)\b|设计|配图|封面|图片|视频|动画|配色|字体|风格|渲染|海报|卡片|剪辑|音频|音乐/g],
  ['DevOps & setup', /\b(deploy|deployment|install|setup|set up|config|configure|server|docker|git|github|vercel|netlify|env|ssh|vps|aws|domain|dns|ci|cd)\b|部署|安装|配置|服务器|环境|域名|仓库|发布|打包/g],
  ['Refactoring & cleanup', /\b(refactor|clean ?up|organi[sz]e|rename|simplify|restructure|reorgani[sz]e|migrate|migration|tidy)\b|重构|清理|整理|重命名|简化|迁移|优化结构/g],
  ['Testing & review', /\b(test|tests|testing|review|audit|verify|check|qa|lint|coverage)\b|测试|审查|评审|校验|检查|验收|回归/g],
];

export function categorize(text) {
  if (!text) return 'Everything else';
  const t = text.toLowerCase();
  let cat = null, best = 0;
  for (const [name, re] of CATEGORIES) {
    const m = t.match(re);
    if (m && m.length > best) { best = m.length; cat = name; }
  }
  return cat || 'Everything else';
}

export const pad = n => (n < 10 ? '0' + n : '' + n);
export const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

export function wordCount(s) {
  if (!s) return 0;
  let n = 0, inWord = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    // Count CJK ideographs individually so Chinese/Japanese/Korean text is measured accurately.
    if ((c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF) || (c >= 0x3040 && c <= 0x30FF) || (c >= 0xAC00 && c <= 0xD7AF)) {
      n++;
      inWord = false;
      continue;
    }
    const ws = c === 32 || c === 10 || c === 9 || c === 13;
    if (!ws && !inWord) { n++; inWord = true; } else if (ws) inWord = false;
  }
  return n;
}

/**
 * Antigravity transcripts store tool_calls[].args values as JSON-encoded strings.
 * Unwraps one layer of JSON encoding when possible; returns raw value on failure.
 */
export function unquoteArg(val) {
  if (typeof val !== 'string') return val;
  try {
    return JSON.parse(val);
  } catch {
    return val;
  }
}

export function newAgg() {
  return {
    files: 0, bytes: 0, subagentFiles: 0,
    models: {},               // model -> { msgs, msgsWithTokens, input, output, cacheRead, cacheWrite }
    convModelMeta: [],
    tools: {}, skills: {}, slash: {}, mcp: {}, agentTypes: {}, langs: {},
    hours: new Array(24).fill(0), weekdays: new Array(7).fill(0),
    days: {},                 // YYYY-MM-DD -> { prompts, msgs, minutes, tokens, sessions, turnsTotal, turnsWithTokens }
    sessions: [],
    prompts: 0, promptWords: 0, slashPrompts: 0,
    turnsTotal: 0, turnsWithTokens: 0,
    please: 0, thanks: 0, sorry: 0, swears: 0, pushback: 0, allCaps: 0, questions: 0, wow: 0,
    swearWords: {}, receiptSamples: {},
    interrupts: 0, toolErrors: 0,
    absolutelyRight: 0, greatQuestion: 0, replyWords: 0, thinkingWords: 0, assistantTurns: 0,
    gitCommits: 0, gitPushes: 0, webSearches: 0, webFetches: 0,
    subagentsSpawned: 0, artifactsCreated: 0, planModeExits: 0, browserActions: 0,
    linesWritten: 0, filesTouched: 0,
    firstPrompt: null, longestPrompt: null, longestChat: null,
  };
}

/**
 * Scores one human prompt into the aggregate: word count, receipts, questions, and ALL CAPS.
 * Returns the prompt's word count.
 */
export function scorePrompt(A, prompt, ts = 0) {
  const words = wordCount(prompt);
  A.promptWords += words;
  const low = prompt.toLowerCase();
  const sample = prompt.replace(/\s+/g, ' ').trim().slice(0, 110);
  const saveSample = cat => {
    if (!sample) return;
    const prev = A.receiptSamples[cat];
    if (!prev || (prev.text.length < 18 && sample.length >= 18) || (ts && (!prev.ts || ts < prev.ts) && prev.text.length >= 18)) {
      A.receiptSamples[cat] = { text: sample, ts: ts || Date.now() };
    }
  };
  if (/\b(please|pls|plz)\b|麻烦|请帮|劳驾|拜托/.test(low)) { A.please++; saveSample('please'); }
  if (/\b(thank you|thanks|thx|ty|appreciate it)\b|谢谢|感谢|多谢|辛苦了/.test(low)) { A.thanks++; saveSample('thanks'); }
  if (/\b(sorry|my bad|apologies)\b|不好意思|抱歉|对不起|我的错/.test(low)) { A.sorry++; saveSample('sorry'); }
  const swMatches = low.match(/\b(wtf|wth|ffs|fuck\w*|shit\w*|bullshit|bs|damn\w*|goddamn|crap|hell|asshole|dumbass|stupid|ugh+|bruh)\b|卧槽|我靠|妈的|傻逼|离谱|崩溃/gi);
  if (swMatches) {
    A.swears += swMatches.length;
    for (const w of swMatches) inc(A.swearWords, w.toLowerCase());
    saveSample('swears');
  }
  if (/\b(that'?s wrong|still (not|broken|doesn'?t|isn'?t)|not what i (asked|wanted)|doesn'?t work|try again|you broke|nope)\b|不对|错了|还是不行|没用|改错了|重来|不是这个|没生效|不生效/.test(low)) { A.pushback++; saveSample('pushback'); }
  if (/\b(wow|amazing|incredible|perfect|beautiful|love it|nailed it|awesome|insane)\b|太棒了|牛逼|牛啊|完美|厉害|真香|好强|漂亮|很赞|太强了/.test(low)) { A.wow++; saveSample('wow'); }
  if (prompt.includes('?') || prompt.includes('？')) A.questions++;
  const letters = prompt.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 12 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.75) A.allCaps++;
  return words;
}

/**
 * Scores one model turn's reply and thinking text into the aggregate.
 */
export function scoreReply(A, text, thinking) {
  if (text) {
    A.replyWords += wordCount(text);
    if (/absolutely right/i.test(text)) A.absolutelyRight++;
    if (/great question/i.test(text)) A.greatQuestion++;
  }
  if (thinking) {
    A.thinkingWords += wordCount(thinking);
  }
}
