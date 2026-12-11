#!/usr/bin/env node
// Antigravity Wrapped: reads your local Google Antigravity history and builds a
// Wrapped-style story page. Everything stays on this computer.
//
//   node wrapped.mjs [--year 2026] [--name Alex] [--lang zh|en] [--data <antigravity dir>] [--out <dir>] [--no-open]
//
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { execSync, spawn, spawnSync } from 'node:child_process';
import { loadMetadata } from './metadata.mjs';
import { dayKey } from './common.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

// ---------- args ----------
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`Antigravity Wrapped — Your year with Google Antigravity, told like Spotify Wrapped.

Usage:
  antigravity-wrapped [options]
  node scripts/wrapped.mjs [options]

Options:
  --year <YYYY>   Recap a specific year (default: current year)
  --name <Name>   Override the first name shown on the cover & share card
  --lang <zh|en>  Output language: zh (default) or en
  --data <path>   Override Antigravity data dir (default: ~/.gemini/antigravity)
  --out <dir>     Output directory (default: ~/antigravity-wrapped)
  --no-open       Generate HTML and JSON without launching the browser
  -h, --help      Show this help message`);
  process.exit(0);
}
const arg = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i === -1 ? def : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true);
};
const YEAR = Number(arg('year', new Date().getFullYear()));
const LANG = String(arg('lang', 'zh')).toLowerCase().startsWith('en') ? 'en' : 'zh';
const IS_ZH = LANG === 'zh';
const OPEN = !argv.includes('--no-open');
const AG_DIR = path.resolve(String(arg('data', process.env.ANTIGRAVITY_DATA_DIR || path.join(os.homedir(), '.gemini', 'antigravity'))));
const OUT_DIR = path.resolve(String(arg('out', path.join(os.homedir(), 'antigravity-wrapped'))));
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

// ---------- discover transcripts ----------
const brainDir = path.join(AG_DIR, 'brain');
if (!fs.existsSync(brainDir)) {
  log(`No Antigravity history found at ${brainDir}. Run some Antigravity sessions first, or pass --data <path>.`);
  process.exit(2);
}

const metaById = await loadMetadata(AG_DIR);
const items = [];
const hasTranscriptIds = new Set();
let totalBytes = 0;

for (const ent of fs.readdirSync(brainDir, { withFileTypes: true })) {
  if (!ent.isDirectory()) continue;
  const convId = ent.name;
  const logsDir = path.join(brainDir, convId, '.system_generated', 'logs');
  const fullPath = path.join(logsDir, 'transcript_full.jsonl');
  const compactPath = path.join(logsDir, 'transcript.jsonl');
  const file = fs.existsSync(fullPath) ? fullPath : (fs.existsSync(compactPath) ? compactPath : null);
  if (!file) continue;
  hasTranscriptIds.add(convId);
  try {
    const st = fs.statSync(file);
    if (new Date(st.mtimeMs).getFullYear() < YEAR) continue;
    items.push({ convId, file, size: st.size, meta: metaById[convId] || null });
    totalBytes += st.size;
  } catch {}
}

const totalFiles = items.length;
if (!totalFiles) {
  log(`\nNo Antigravity sessions from ${YEAR} were found in ${brainDir}, so there's nothing to wrap yet.`);
  log(`Use Antigravity for a few days and run this again. Older years: add --year ${YEAR - 1}.`);
  process.exit(2);
}

log(`Antigravity Wrapped ${YEAR}: reading ${totalFiles} conversation logs (${(totalBytes / 1e6).toFixed(1)} MB) from ${brainDir}`);

// ---------- scan in parallel ----------
const nWorkers = Math.max(1, Math.min(8, (os.cpus()?.length || 2) - 1, totalFiles));
const buckets = Array.from({ length: nWorkers }, () => ({ items: [], size: 0 }));
items.sort((a, b) => b.size - a.size);
for (const it of items) {
  const b = buckets.reduce((m, x) => (x.size < m.size ? x : m));
  b.items.push({ convId: it.convId, file: it.file, meta: it.meta });
  b.size += it.size;
}

const t0 = Date.now();
let doneFiles = 0, lastPct = 0;
const wall = new Uint8Array(367 * 1440);

const parts = await Promise.all(
  buckets
    .filter(b => b.items.length)
    .map(b => new Promise((resolve, reject) => {
      const w = new Worker(path.join(HERE, 'scan-worker.mjs'), { workerData: { items: b.items, year: YEAR } });
      w.on('message', m => {
        if (m.progress) {
          doneFiles++;
          const pct = Math.floor((doneFiles / totalFiles) * 10) * 10;
          if (pct > lastPct) { lastPct = pct; log(`  ${pct}%`); }
        } else if (m.done) {
          for (let i = 0; i < wall.length; i++) wall[i] |= m.minuteMap[i];
          resolve(m.done);
        }
      });
      w.on('error', reject);
    })),
);
log(`  scanned in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// ---------- merge ----------
function mergeAgg(acc, p) {
  for (const [k, v] of Object.entries(p)) {
    if (typeof v === 'number') acc[k] = (acc[k] || 0) + v;
    else if (Array.isArray(v) && (k === 'sessions' || k === 'convModelMeta')) acc[k] = (acc[k] || []).concat(v);
    else if (Array.isArray(v)) acc[k] = (acc[k] || new Array(v.length).fill(0)).map((x, i) => x + v[i]);
    else if (k === 'firstPrompt') { if (v && (!acc[k] || v.ts < acc[k].ts)) acc[k] = v; }
    else if (k === 'longestPrompt') { if (v && (!acc[k] || v.words > acc[k].words)) acc[k] = v; }
    else if (k === 'longestChat') { if (v && (!acc[k] || v.steps > acc[k].steps)) acc[k] = v; }
    else if (k === 'receiptSamples') {
      acc[k] ||= {};
      for (const [cat, s] of Object.entries(v || {})) {
        if (!s) continue;
        const cur = acc[k][cat];
        if (!cur || (cur.text.length < 18 && s.text.length >= 18) || (s.ts < cur.ts && s.text.length >= 18)) acc[k][cat] = s;
      }
    }
    else if (v && typeof v === 'object') {
      acc[k] ||= {};
      for (const [kk, vv] of Object.entries(v)) {
        if (typeof vv === 'number') acc[k][kk] = (acc[k][kk] || 0) + vv;
        else {
          const t = (acc[k][kk] ||= {});
          for (const [a, b] of Object.entries(vv)) t[a] = (t[a] || 0) + b;
        }
      }
    }
  }
  return acc;
}

const A = parts.reduce(mergeAgg, {});
A.hours ||= new Array(24).fill(0);
A.weekdays ||= new Array(7).fill(0);
A.prompts ||= 0;
A.sessions ||= [];
A.convModelMeta ||= [];
A.days ||= {};
A.models ||= {};

if (!A.prompts) {
  log(`\nNo Antigravity user prompts from ${YEAR} were found in ${brainDir}.`);
  log(`Older years: add --year ${YEAR - 1}.`);
  process.exit(2);
}

// ---------- cross-session model carry-forward ----------
function reattributeUnknown(targetModel, stats) {
  if (!targetModel || !stats) return;
  const unk = A.models.unknown;
  if (unk) {
    for (const f of ['msgs', 'msgsWithTokens', 'input', 'output', 'cacheRead', 'cacheWrite']) {
      unk[f] = Math.max(0, (unk[f] || 0) - (stats[f] || 0));
    }
  }
  const dst = (A.models[targetModel] ||= { msgs: 0, msgsWithTokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  for (const f of ['msgs', 'msgsWithTokens', 'input', 'output', 'cacheRead', 'cacheWrite']) {
    dst[f] = (dst[f] || 0) + (stats[f] || 0);
  }
}

{
  const modelByConvId = {};
  for (const e of A.convModelMeta) {
    if (e.lastKnownModel) modelByConvId[e.convId] = e.lastKnownModel;
  }
  // 1) Subagents inherit parent's model if unattributed
  for (const e of A.convModelMeta) {
    if (e.isSub && e.unknownStats && e.parentId && modelByConvId[e.parentId]) {
      reattributeUnknown(modelByConvId[e.parentId], e.unknownStats);
      e.unknownStats = null;
    }
  }
  // 2) Main sessions inherit recent prior session's model within 7 days
  const mainMeta = A.convModelMeta
    .filter(e => !e.isSub && e.start)
    .sort((a, b) => a.start - b.start);
  let lastMainModel = null, lastMainEnd = 0;
  for (const e of mainMeta) {
    if (e.unknownStats && lastMainModel && (e.start - lastMainEnd <= 7 * 864e5)) {
      reattributeUnknown(lastMainModel, e.unknownStats);
      e.unknownStats = null;
    }
    if (e.lastKnownModel) {
      lastMainModel = e.lastKnownModel;
      lastMainEnd = e.end || e.start;
    }
  }
}

// ---------- legacy pre-JSONL session discovery (.pb / .db / bare brain dirs) ----------
let legacySessions = 0;
{
  const convDir = path.join(AG_DIR, 'conversations');
  const legacyIds = new Set();
  if (fs.existsSync(convDir)) {
    try {
      for (const f of fs.readdirSync(convDir)) {
        if (f.endsWith('.pb') || f.endsWith('.db')) legacyIds.add(f.slice(0, -3));
      }
    } catch {}
  }
  try {
    for (const ent of fs.readdirSync(brainDir, { withFileTypes: true })) {
      if (ent.isDirectory() && ent.name !== 'tempmediaStorage') legacyIds.add(ent.name);
    }
  } catch {}
  for (const id of Object.keys(metaById)) legacyIds.add(id);

  const fileEarliestMs = p => {
    try {
      const st = fs.statSync(p);
      return (st.birthtimeMs && st.birthtimeMs > 0) ? Math.min(st.birthtimeMs, st.mtimeMs) : st.mtimeMs;
    } catch {
      return 0;
    }
  };

  for (const id of legacyIds) {
    if (hasTranscriptIds.has(id)) continue;
    const m = metaById[id];
    if (m?.isSubagent) continue;
    const ts = m?.lastUserInputMs || m?.lastModifiedMs || m?.lastViewMs
      || fileEarliestMs(path.join(convDir, id + '.pb'))
      || fileEarliestMs(path.join(convDir, id + '.db'))
      || fileEarliestMs(path.join(brainDir, id));
    if (!ts || new Date(ts).getFullYear() !== YEAR) continue;
    legacySessions++;
    const k = dayKey(new Date(ts));
    const dd = (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0, turnsTotal: 0, turnsWithTokens: 0 });
    dd.sessions++;
    dd.legacy = true;
  }
}

// ---------- models & value ----------
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

function prettyModel(raw) {
  if (!raw || raw === 'unknown') return { family: 'unknown', name: 'Unknown' };
  const s = String(raw).trim();

  // Human-readable names from <USER_SETTINGS_CHANGE>
  const cleanLabel = s
    .replace(/\s*\((?:High|Medium|Low|XHigh|Fast|Pro|Tiered)\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/^Orchestrator/i.test(cleanLabel)) {
    const paren = s.match(/Orchestrator\s*\(([^)]+)\)/i);
    return { family: 'gemini-pro', name: paren ? `Orchestrator ${cap(paren[1].trim())}` : 'Orchestrator' };
  }
  if (/^Gemini\s+/i.test(cleanLabel)) {
    const fam = /flash/i.test(cleanLabel) ? 'gemini-flash' : 'gemini-pro';
    return { family: fam, name: cleanLabel };
  }
  if (/^Claude\s+/i.test(cleanLabel)) {
    const fam = /opus/i.test(cleanLabel) ? 'claude-opus' : /haiku/i.test(cleanLabel) ? 'claude-haiku' : 'claude-sonnet';
    return { family: fam, name: cleanLabel };
  }
  if (/^GPT-OSS/i.test(cleanLabel)) {
    return { family: 'gpt-oss', name: cleanLabel };
  }
  if (/^(?:GPT-|o\d)/i.test(cleanLabel)) {
    return { family: 'gpt-oss', name: cleanLabel };
  }

  // Raw model IDs from PLANNER_RESPONSE.model
  const low = s.toLowerCase()
    .replace(/-(high|medium|low|xhigh|tiered)(?=-(high|medium|low|xhigh|tiered)|$)/g, '')
    .replace(/-(high|medium|low|xhigh|tiered)$/g, '')
    .replace(/-\d{8}$/, '');

  if (low === 'gemini-pro-orchestrator-neon' || low.includes('orchestrator')) {
    return { family: 'gemini-pro', name: low.includes('neon') ? 'Orchestrator Neon' : 'Orchestrator' };
  }
  if (low === 'gemini-flash-worker-agy' || low.includes('flash-worker')) {
    return { family: 'gemini-flash', name: 'Gemini Flash Worker' };
  }
  let m = low.match(/^gemini-(\d+(?:\.\d+)?)-(neon|hydrogen|carbon|flash|pro)(?:-|$)/);
  if (m) {
    const fam = m[2] === 'flash' ? 'gemini-flash' : 'gemini-pro';
    return { family: fam, name: `Gemini ${m[1]} ${cap(m[2])}` };
  }
  m = low.match(/^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-|$)/);
  if (m) {
    return { family: `claude-${m[1]}`, name: `Claude ${cap(m[1])} ${m[2]}${m[3] ? '.' + m[3] : ''}` };
  }
  m = low.match(/^gpt-oss-(\d+b?)/);
  if (m) {
    return { family: 'gpt-oss', name: `GPT-OSS ${m[1].toUpperCase()}` };
  }

  return { family: /flash/i.test(low) ? 'gemini-flash' : 'gemini-pro', name: s };
}

// Market API list prices per 1M tokens: [input, output, cacheRead]. Cache write billed at 1.25x input.
function price(family, name = '') {
  switch (family) {
    case 'gemini-pro':
      if (/2\.5\s+pro/i.test(name)) return [1.25, 10, 0.125];
      if (/3(?:\.\d+)?\s+pro/i.test(name)) return [2.0, 12, 0.2];
      return [2.5, 15, 0.25];
    case 'gemini-flash':
      if (/2\.0\s+flash|lite/i.test(name)) return [0.1, 0.4, 0.025];
      return [0.3, 2.5, 0.03];
    case 'claude-opus':
      if (/opus\s+4(?:\.0|\.1)?(?:\s|$)/i.test(name)) return [15, 75, 1.5];
      return [5, 25, 0.5];
    case 'claude-sonnet':
      return [3, 15, 0.3];
    case 'claude-haiku':
      if (/haiku\s+3/i.test(name)) return [0.8, 4, 0.08];
      return [1, 5, 0.1];
    case 'gpt-oss':
      if (/gpt-oss/i.test(name)) return [0.15, 0.6, 0.02];
      return [2, 8, 0.5];
    default:
      return [1.5, 10, 0.15];
  }
}

const modelRows = {};
let usd = 0, cacheSavedUsd = 0, tokIn = 0, tokOut = 0, tokCR = 0, tokCW = 0;
for (const [id, m] of Object.entries(A.models)) {
  const pm = prettyModel(id);
  const [pi, po, pr] = price(pm.family, pm.name);
  const costInput = (m.input * pi + m.cacheWrite * pi * 1.25) / 1e6;
  const costOutput = (m.output * po) / 1e6;
  const costCache = (m.cacheRead * pr) / 1e6;
  const cost = costInput + costOutput + costCache;
  const saved = (m.cacheRead * Math.max(0, pi - pr)) / 1e6;
  usd += cost;
  cacheSavedUsd += saved;
  tokIn += m.input;
  tokOut += m.output;
  tokCR += m.cacheRead;
  tokCW += m.cacheWrite;
  if (pm.family === 'unknown') continue; // included in totals & USD value, omitted from named model ranking
  const r = (modelRows[pm.name] ||= {
    name: pm.name, family: pm.family, msgs: 0, tokens: 0, input: 0, output: 0, cacheRead: 0,
    usd: 0, costInput: 0, costOutput: 0, costCache: 0, cacheSavedUsd: 0,
    rates: { input: pi, output: po, cacheRead: pr },
  });
  r.msgs += m.msgs;
  r.tokens += m.input + m.output + m.cacheRead + m.cacheWrite;
  r.input += m.input;
  r.output += m.output;
  r.cacheRead += m.cacheRead;
  r.usd += cost;
  r.costInput += costInput;
  r.costOutput += costOutput;
  r.costCache += costCache;
  r.cacheSavedUsd += saved;
}
const totalNamedMsgs = Object.values(modelRows).reduce((a, r) => a + r.msgs, 0) || 1;
const totalAllTokens = tokIn + tokOut + tokCR + tokCW;
const models = Object.values(modelRows)
  .sort((a, b) => b.msgs - a.msgs)
  .map(r => ({ name: r.name, family: r.family, msgs: r.msgs, tokens: r.tokens, output: r.output, share: r.msgs / totalNamedMsgs, usd: Math.round(r.usd) }));
const apiCosts = Object.values(modelRows)
  .filter(r => r.tokens > 0)
  .sort((a, b) => b.usd - a.usd)
  .slice(0, 6)
  .map(r => ({
    name: r.name,
    family: r.family,
    tokens: r.tokens,
    input: r.input,
    output: r.output,
    cacheRead: r.cacheRead,
    rates: r.rates,
    usd: Math.round(r.usd * 100) / 100,
    costInput: Math.round(r.costInput * 100) / 100,
    costOutput: Math.round(r.costOutput * 100) / 100,
    costCache: Math.round(r.costCache * 100) / 100,
    cacheSavedUsd: Math.round(r.cacheSavedUsd),
  }));
const topTokenModelRow = Object.values(modelRows).sort((a, b) => b.tokens - a.tokens)[0] || null;
const topTokenModel = topTokenModelRow && topTokenModelRow.tokens > 0
  ? { name: topTokenModelRow.name, tokens: topTokenModelRow.tokens, share: topTokenModelRow.tokens / Math.max(1, totalAllTokens) }
  : null;

// ---------- days, streaks, time ----------
const transcriptDayKeys = Object.keys(A.days).filter(k => A.days[k].prompts || A.days[k].msgs).sort();
const activeDayKeys = Object.keys(A.days).filter(k => A.days[k].prompts || A.days[k].msgs || A.days[k].legacy).sort();
let longest = 0, run = 0, prev = null, longestEnd = null;
for (const k of activeDayKeys) {
  const d = new Date(k + 'T12:00:00');
  run = prev && Math.round((d - prev) / 864e5) === 1 ? run + 1 : 1;
  if (run > longest) { longest = run; longestEnd = k; }
  prev = d;
}
const activeMinutes = A.sessions.reduce((a, s) => a + s.activeMin, 0);
let wallMinutes = 0;
const wallByDay = {};
const Y0 = new Date(YEAR, 0, 1).getTime();
for (let i = 0; i < wall.length; i++) {
  if (wall[i]) {
    wallMinutes++;
    const k = dayKey(new Date(Y0 + i * 60000));
    wallByDay[k] = (wallByDay[k] || 0) + 1;
  }
}
const tokenDayKeys = activeDayKeys.filter(k => (A.days[k].tokens || 0) > 0);
const tokenFirstDay = tokenDayKeys[0] || null;
const effectiveTokenDays = activeDayKeys.reduce((sum, k) => {
  const d = A.days[k];
  return sum + ((d.turnsTotal || 0) > 0 ? (d.turnsWithTokens || 0) / d.turnsTotal : 0);
}, 0);
const biggest = transcriptDayKeys.reduce((b, k) => (!b || A.days[k].prompts > A.days[b].prompts ? k : b), null);
const sessionsMain = A.sessions.filter(s => s.prompts > 0);
const sessionsWithTokens = sessionsMain.filter(s => s.tokens > 0).length;
const longestSession = sessionsMain.reduce((b, s) => (!b || s.activeMin > b.activeMin ? s : b), null);
const sortedLens = sessionsMain.map(s => s.activeMin).sort((a, b) => a - b);
const medianSession = sortedLens.length ? sortedLens[Math.floor(sortedLens.length / 2)] : 0;

// ---------- projects, use cases, tools ----------
const projMap = {};
for (const s of sessionsMain) {
  if (!s.project) continue;
  const p = (projMap[s.project] ||= { name: s.project, minutes: 0, sessions: 0, prompts: 0 });
  p.minutes += s.activeMin;
  p.sessions++;
  p.prompts += s.prompts;
}
const projects = Object.values(projMap).sort((a, b) => b.minutes - a.minutes || b.prompts - a.prompts);

const caseMap = {};
for (const s of sessionsMain) {
  const c = (caseMap[s.cat] ||= { name: s.cat, sessions: 0, prompts: 0 });
  c.sessions++;
  c.prompts += s.prompts;
}
const caseTotal = sessionsMain.reduce((a, s) => a + s.prompts, 0) || 1;
const useCases = Object.values(caseMap).sort((a, b) => b.prompts - a.prompts).map(c => ({ ...c, share: c.prompts / caseTotal }));

const top = (o, n = 10) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));
const toolTotal = Object.values(A.tools || {}).reduce((a, b) => a + b, 0);
const langTotal = Object.values(A.langs || {}).reduce((a, b) => a + b, 0) || 1;
const langs = top(A.langs, 8).map(l => ({ ...l, share: l.count / langTotal }));

// ---------- percentile (estimate) ----------
// Log-normal model (median $8.33/active day, sigma 1.0) against typical AI coding agent developer spend.
function phi(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}
const perDay = usd > 0 ? usd / Math.max(1, effectiveTokenDays || tokenDayKeys.length || 1) : 0;
const topRaw = perDay > 0 ? (1 - phi((Math.log(perDay) - Math.log(8.33)) / 1.0)) * 100 : 100;
const BUCKETS = [0.01, 0.1, 0.5, 1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 50];
const topPct = BUCKETS.find(b => topRaw <= b) ?? null;

// ---------- personality ----------
const T = A.tools || {};
const builds = (T.Edit || 0) + (T.Write || 0);
const reads = (T.Read || 0) + (T.Search || 0) + (T['Web Search'] || 0) + (T['Web Fetch'] || 0);
const hoursTotal = A.hours.reduce((a, b) => a + b, 0) || 1;
const share = (from, to) => {
  let n = 0;
  for (let h = from; h !== to; h = (h + 1) % 24) n += A.hours[h];
  return n / hoursTotal;
};
const sessionsN = Math.max(1, sessionsMain.length);
const activeDaysN = Math.max(1, activeDayKeys.length);
const clamp = x => Math.max(0, Math.min(1, x));
const caseShare = name => (caseMap[name]?.prompts || 0) / caseTotal;
const skillCount = Object.values(A.skills || {}).reduce((a, b) => a + b, 0);

const traits = {
  build: builds / Math.max(1, builds + reads),
  night: share(21, 4),
  early: share(5, 10),
  delegate: clamp((A.subagentsSpawned || 0) / sessionsN / 1.5),
  marathon: clamp(medianSession / 60),
  polite: clamp(((A.please || 0) + (A.thanks || 0)) / Math.max(1, A.prompts) / 0.25),
  toolsmith: clamp(((skillCount + (T.MCP || 0) + (T.Schedule || 0)) / Math.max(1, toolTotal)) / 0.05 + (A.slashPrompts || 0) / Math.max(1, A.prompts) * 2),
  shipper: clamp((A.gitCommits || 0) / activeDaysN / 3),
  research: reads / Math.max(1, builds + reads),
  variety: clamp(projects.length / 20),
  speed: clamp(sessionsN / activeDaysN / 6),
};

const ARCHETYPES = IS_ZH ? [
  { key: 'architect', name: '架构造物主', score: traits.build * 0.6 + traits.marathon * 0.4, colors: ['#FF6B35', '#FFD23F'],
    tagline: '你为创造而来，也真的造出了不少东西。', desc: '你把大部分 Antigravity 时间都投入在实打实的构建上：新建文件、大刀阔斧修改、搭建完整系统。你画蓝图，让 Antigravity 砌砖。' },
  { key: 'owl', name: '深夜猫头鹰', score: traits.night * 1.6, colors: ['#5B2EFF', '#00E5FF'],
    tagline: '你最好的灵感，总在夜幕降临后出现。', desc: '很大一部分提示词都在晚上 9 点之后发出。当别人入睡时，你和 Antigravity 正在上线新东西。' },
  { key: 'lark', name: '清晨早行者', score: traits.early * 1.4, colors: ['#FFB703', '#FF5D8F'],
    tagline: '一杯咖啡，然后打开 Antigravity。', desc: '在大多数人还没掀开电脑盖的时候，你已经完成了最高效的产出。清晨是你的主场。' },
  { key: 'delegator', name: '全局指挥官', score: traits.delegate * 1.1, colors: ['#00C2A8', '#B4FF39'],
    tagline: '能带队冲锋，何必单打独斗？', desc: '你像任务总指挥一样调度子代理、后台任务和浏览器自动化。你把 Antigravity 当作一支团队，而不只是聊天框。' },
  { key: 'shipper', name: '交付狂魔', score: traits.shipper, colors: ['#FF3D71', '#FFC93C'],
    tagline: '没提交上线，就等于没发生。', desc: '你的会话总以 commit 和 push 收尾。你把 Antigravity 当作并肩作战、必须按时交付的队友。' },
  { key: 'toolsmith', name: '工具锻造师', score: traits.toolsmith * 0.9, colors: ['#7B2FF7', '#F72585'],
    tagline: '你造工具，来造更多东西。', desc: 'Skills、斜杠命令与 MCP 连接器串联起了你的工作流。你已经把 Antigravity 改装成了专属利器。' },
  { key: 'marathoner', name: '深度马拉松', score: traits.marathon * 0.85, colors: ['#0EAD69', '#3BCEAC'],
    tagline: '你不是打开一次会话，你是直接住进去了。', desc: '你的会话既长又深。一旦盯上一个问题，不把它彻底啃下来绝不收手。' },
  { key: 'speedrunner', name: '极速速通手', score: (1 - traits.marathon) * 0.45 + traits.speed * 0.45, colors: ['#FF006E', '#3A86FF'],
    tagline: '进来、搞定、下一个。', desc: '高频、干脆、短平快。你清楚自己要什么，精准下指令，拿到结果立刻奔赴下一站。' },
  { key: 'wordsmith', name: '文字炼金师', score: caseShare('Writing & content') * 1.8, colors: ['#E63946', '#F1FAEE'],
    tagline: '你的键盘自带声音。', desc: '文档、文章、推文与大纲。对你来说，Antigravity 不止是写代码的助手，更是默契的创作搭档。' },
  { key: 'detective', name: '除虫神探', score: caseShare('Fixing bugs') * 1.8 + traits.research * 0.15, colors: ['#2EC4B6', '#CBF3F0'],
    tagline: '没有一个 Bug 能在你手下存活。', desc: '这一年你一直在追查根因、逐个击破。报错信息吓不倒你，它们只是指向真相的线索。' },
  { key: 'explorer', name: '好奇探索家', score: traits.variety * 0.6 + traits.research * 0.3, colors: ['#FB8500', '#8ECAE6'],
    tagline: '一眨眼，又钻进一个新领域。', desc: '你在不同项目、文档和深度研究主题间自由穿梭。好奇心就是你的操作系统。' },
  { key: 'diplomat', name: '礼貌外交官', score: traits.polite * 0.8, colors: ['#FF8FAB', '#FFE5EC'],
    tagline: '哪怕面对机器，依然保持风度。', desc: '你对 AI 说“请”和“谢谢”的次数超过了绝大多数人。真到 AI 接管世界那天，你一定在白名单上。' },
] : [
  { key: 'architect', name: 'The Architect', score: traits.build * 0.6 + traits.marathon * 0.4, colors: ['#FF6B35', '#FFD23F'],
    tagline: 'You came to build, and you built a lot.', desc: 'Most of your Antigravity time went into making things: new files, big edits, whole systems. You think in blueprints and let Antigravity lay the bricks.' },
  { key: 'owl', name: 'The Night Owl', score: traits.night * 1.6, colors: ['#5B2EFF', '#00E5FF'],
    tagline: 'Your best ideas show up after dark.', desc: 'A big share of your prompts landed after 9 PM. While everyone else slept, you and Antigravity were shipping.' },
  { key: 'lark', name: 'The Early Bird', score: traits.early * 1.4, colors: ['#FFB703', '#FF5D8F'],
    tagline: 'Coffee, then Antigravity.', desc: 'You get your best work done before most people open their laptops. Your mornings are where the magic happens.' },
  { key: 'delegator', name: 'The Commander', score: traits.delegate * 1.1, colors: ['#00C2A8', '#B4FF39'],
    tagline: 'Why do it alone when you can run a crew?', desc: 'You dispatched subagents, background tasks, and browser runs like a mission director. You run Antigravity like a team, not a chat.' },
  { key: 'shipper', name: 'The Shipper', score: traits.shipper, colors: ['#FF3D71', '#FFC93C'],
    tagline: 'If it is not committed, it did not happen.', desc: 'Your sessions end in commits and pushes. You treat Antigravity as a teammate who has to get things out the door.' },
  { key: 'toolsmith', name: 'The Toolsmith', score: traits.toolsmith * 0.9, colors: ['#7B2FF7', '#F72585'],
    tagline: 'You built the tools that build the things.', desc: 'Skills, slash commands, and MCP connectors run your workflow. You have turned Antigravity into your own custom machine.' },
  { key: 'marathoner', name: 'The Marathoner', score: traits.marathon * 0.85, colors: ['#0EAD69', '#3BCEAC'],
    tagline: 'You do not start a session. You move in.', desc: 'Your sessions run long and deep. Once you pick up a problem, you stay with it until it is done.' },
  { key: 'speedrunner', name: 'The Speedrunner', score: (1 - traits.marathon) * 0.45 + traits.speed * 0.45, colors: ['#FF006E', '#3A86FF'],
    tagline: 'In, done, next.', desc: 'Lots of short, sharp sessions. You know exactly what you want, you ask for it, and you move on.' },
  { key: 'wordsmith', name: 'The Wordsmith', score: caseShare('Writing & content') * 1.8, colors: ['#E63946', '#F1FAEE'],
    tagline: 'Your keyboard has a voice.', desc: 'Docs, papers, posts, and outlines. Antigravity was your writing partner more than just a coding tool.' },
  { key: 'detective', name: 'The Detective', score: caseShare('Fixing bugs') * 1.8 + traits.research * 0.15, colors: ['#2EC4B6', '#CBF3F0'],
    tagline: 'No bug survives you.', desc: 'You spent the year hunting down what was broken and why. Error messages do not scare you. They tell you where to look.' },
  { key: 'explorer', name: 'The Explorer', score: traits.variety * 0.6 + traits.research * 0.3, colors: ['#FB8500', '#8ECAE6'],
    tagline: 'A new rabbit hole every time you blink.', desc: 'You bounced across projects, docs, and deep research topics. Curiosity is your operating system.' },
  { key: 'diplomat', name: 'The Diplomat', score: traits.polite * 0.8, colors: ['#FF8FAB', '#FFE5EC'],
    tagline: 'Manners, even with machines.', desc: 'You said please and thank you more than almost anyone. When the AI takes over, you are on the safe list.' },
];

const persona = ARCHETYPES.reduce((b, a) => (a.score > b.score ? a : b));
const runnerUp = ARCHETYPES.filter(a => a !== persona).reduce((b, a) => (a.score > b.score ? a : b));
const meanHour = A.hours.reduce((a, n, h) => a + n * h, 0) / hoursTotal;
const code = [
  traits.build >= 0.3 ? 'B' : 'R',
  (A.subagentsSpawned || 0) / sessionsN >= 0.25 ? 'D' : 'S',
  traits.night > traits.early || meanHour >= 15 ? 'O' : 'L',
  medianSession >= 20 ? 'M' : 'Q',
].join('');
const codeLegend = IS_ZH ? {
  B: ['构建型', '写得比读得更多。'], R: ['阅读型', '动手前先摸清全貌。'],
  D: ['调度型', '派发子代理分而治之。'], S: ['单挑型', '你和 Antigravity 一对一。'],
  O: ['夜行型', '越晚越有状态。'], L: ['早起型', '清晨效率最高。'],
  M: ['持久型', '深入持久的会话。'], Q: ['速战型', '短平快精准出击。'],
} : {
  B: ['Builder', 'You write more than you read.'], R: ['Reader', 'You explore before you touch anything.'],
  D: ['Delegator', 'You dispatch subagents to divide and conquer.'], S: ['Solo', 'You and Antigravity, one on one.'],
  O: ['Owl', 'You peak late.'], L: ['Lark', 'You peak early.'],
  M: ['Marathon', 'Long, deep sessions.'], Q: ['Quick', 'Short, sharp sessions.'],
};

// ---------- name ----------
let name = arg('name', null);
if (!name || name === true) {
  try { name = execSync('git config --global user.name', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split(/\s+/)[0]; } catch {}
  if (!name) { try { name = os.userInfo().username; } catch { name = 'You'; } }
  name = cap(String(name));
}

// ---------- assemble ----------
const heat = {};
for (const k of activeDayKeys) {
  const d = A.days[k];
  heat[k] = d.prompts || Math.max(1, d.msgs ? Math.round(d.msgs / 4) : (d.sessions || 1));
}
const peakHour = A.hours.indexOf(Math.max(...A.hours));
const fmtHour = h => IS_ZH ? `${String(h).padStart(2, '0')}:00` : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
const clockLabel = IS_ZH
  ? (peakHour >= 21 || peakHour < 4 ? '深夜猫头鹰' : peakHour < 10 ? '清晨早行者' : peakHour < 13 ? '上午构建者' : peakHour < 18 ? '午后实干家' : '傍晚交付手')
  : (peakHour >= 21 || peakHour < 4 ? 'Night Owl' : peakHour < 10 ? 'Early Bird' : peakHour < 13 ? 'Morning Builder' : peakHour < 18 ? 'Afternoon Grinder' : 'Evening Shipper');
const firstDay = activeDayKeys[0] || null;
const transcriptFirstDay = transcriptDayKeys[0] || null;
const yearStart = `${YEAR}-01-01`;
const coverageGap = firstDay ? Math.round((new Date(firstDay) - new Date(yearStart)) / 864e5) : 0;
const turnsTotal = A.turnsTotal || 0;
const turnsWithTokens = A.turnsWithTokens || 0;
const tokenCoverage = turnsTotal > 0 ? turnsWithTokens / turnsTotal : 0;
const unknownMsgs = Math.max(0, A.models?.unknown?.msgs || 0);
const modelCoverage = (totalNamedMsgs + unknownMsgs) > 0 ? totalNamedMsgs / (totalNamedMsgs + unknownMsgs) : 1;

const topSwearEntry = Object.entries(A.swearWords || {}).sort((a, b) => b[1] - a[1])[0] || null;
const topSwear = topSwearEntry ? { word: topSwearEntry[0], count: topSwearEntry[1] } : null;
const niceCount = (A.please || 0) + (A.thanks || 0) + (A.sorry || 0) + (A.wow || 0);
const spicyCount = (A.swears || 0) + (A.pushback || 0) + (A.allCaps || 0);
const politenessPct = niceCount + spicyCount > 0 ? Math.round((niceCount / (niceCount + spicyCount)) * 100) : 50;
const [vibeLabel, vibeLine] = IS_ZH
  ? ((niceCount + spicyCount) === 0
    ? ['纯干活派', '零寒暄，全是干脆利落的指令。']
    : politenessPct >= 75
      ? ['五星礼貌大师', '等 AI 接管世界那天，你稳坐 VIP 席位。']
      : politenessPct >= 45
        ? ['恩威并施老板', '好用时夸得真诚，出锅时也不留情面。']
        : politenessPct >= 20
          ? ['严苛把关人', '时刻让 Agent 保持最高警觉。']
          : ['纯粹混沌派', '不讲客套，只讲进度和死线。'])
  : ((niceCount + spicyCount) === 0
    ? ['Strictly Business', 'Zero small talk. Pure commands.']
    : politenessPct >= 75
      ? ['Certified Polite', 'When AI takes over, you are on the VIP list.']
      : politenessPct >= 45
        ? ['Balanced Boss', 'Kind when it works. Real when it breaks.']
        : politenessPct >= 20
          ? ['Tough Critic', 'You keep the agent on its toes.']
          : ['Pure Chaos', 'No manners. Just vibes and deadlines.']);
const receiptSamples = {};
for (const [cat, s] of Object.entries(A.receiptSamples || {})) {
  if (s && s.text) receiptSamples[cat] = { text: s.text, date: s.ts ? dayKey(new Date(s.ts)) : null };
}

const data = {
  version: 1,
  lang: LANG,
  year: YEAR,
  name,
  generatedAt: new Date().toISOString(),
  coverage: {
    firstDay,
    lastDay: activeDayKeys.at(-1) || null,
    transcriptFirstDay,
    partial: coverageGap > 20,
    files: totalFiles,
    legacySessions,
    tokenCoverage,
    turnsWithTokens,
    turnsTotal,
    tokenFirstDay,
    effectiveTokenDays: Math.round(effectiveTokenDays * 10) / 10,
    modelCoverage,
    unattributedTurns: unknownMsgs,
  },
  totals: {
    sessions: sessionsMain.length + legacySessions,
    transcriptSessions: sessionsMain.length,
    legacySessions,
    sessionsWithTokens,
    prompts: A.prompts || 0,
    replies: A.assistantTurns || 0,
    activeHours: Math.round(wallMinutes / 60),
    minutes: Math.round(wallMinutes),
    agentHours: Math.round(activeMinutes / 60),
    activeDays: activeDayKeys.length,
    longestStreak: longest,
    streakEnd: longestEnd,
    tokens: tokIn + tokOut + tokCR + tokCW,
    input: tokIn,
    output: tokOut,
    cacheRead: tokCR,
    cacheWrite: tokCW,
    replyWords: A.replyWords || 0,
    thinkingWords: A.thinkingWords || 0,
    promptWords: A.promptWords || 0,
    linesWritten: A.linesWritten || 0,
    filesTouched: A.filesTouched || 0,
    subagents: A.subagentsSpawned || 0,
    artifacts: A.artifactsCreated || 0,
    planModeExits: A.planModeExits || 0,
    browserActions: A.browserActions || 0,
    commits: A.gitCommits || 0,
    pushes: A.gitPushes || 0,
    webSearches: A.webSearches || 0,
    webFetches: A.webFetches || 0,
    toolCalls: toolTotal,
    toolErrors: A.toolErrors || 0,
    projects: projects.length,
    medianSessionMin: medianSession,
  },
  value: {
    usd: Math.round(usd),
    cacheSavedUsd: Math.round(cacheSavedUsd),
    perActiveDay: Math.round(perDay * 100) / 100,
    topPct,
    benchmark: 'Estimated against typical AI coding agent daily API spend (~$13/day average, <$30/day for 90% of users)',
  },
  models: models.slice(0, 6),
  apiCosts,
  topTokenModel,
  projects: projects.slice(0, 5).map(p => ({
    name: p.name,
    hours: Math.round(p.minutes / 6) / 10,
    sessions: p.sessions,
    prompts: p.prompts,
  })),
  skills: top(A.skills, 5),
  slash: top(A.slash, 5),
  tools: top(A.tools, 8),
  mcp: top(A.mcp, 5),
  agentTypes: top(A.agentTypes, 5),
  langs,
  useCases: useCases.slice(0, 8),
  clock: { hours: A.hours, peakHour, peakLabel: fmtHour(peakHour), label: clockLabel },
  weekdays: A.weekdays,
  heat,
  biggestDay: biggest ? {
    date: biggest,
    prompts: A.days[biggest].prompts,
    hours: Math.round((wallByDay[biggest] || 0) / 6) / 10,
    agentHours: Math.round(A.days[biggest].minutes / 6) / 10,
    sessions: A.days[biggest].sessions,
  } : null,
  longestSession: longestSession ? {
    project: longestSession.project,
    minutes: longestSession.activeMin,
    date: dayKey(new Date(longestSession.start)),
    prompts: longestSession.prompts,
  } : null,
  longestChat: A.longestChat || null,
  receipts: {
    absolutelyRight: A.absolutelyRight || 0,
    greatQuestion: A.greatQuestion || 0,
    please: A.please || 0,
    thanks: A.thanks || 0,
    sorry: A.sorry || 0,
    swears: A.swears || 0,
    pushback: A.pushback || 0,
    interrupts: A.interrupts || 0,
    allCaps: A.allCaps || 0,
    questions: A.questions || 0,
    wow: A.wow || 0,
    topSwear,
    politenessPct,
    vibeLabel,
    vibeLine,
    samples: receiptSamples,
  },
  firstPrompt: A.firstPrompt ? {
    date: dayKey(new Date(A.firstPrompt.ts)),
    text: A.firstPrompt.text,
    project: A.firstPrompt.project,
  } : null,
  personality: {
    key: persona.key,
    name: persona.name,
    tagline: persona.tagline,
    desc: persona.desc,
    colors: persona.colors,
    runnerUp: runnerUp.name,
    code,
    legend: code.split('').map(c => ({ letter: c, word: codeLegend[c][0], line: codeLegend[c][1] })),
    traits: [
      { label: IS_ZH ? '构建倾向' : 'Builder', value: traits.build },
      { label: IS_ZH ? '夜猫指数' : 'Night owl', value: traits.night },
      { label: IS_ZH ? '调度指数' : 'Delegator', value: traits.delegate },
      { label: IS_ZH ? '持久指数' : 'Marathoner', value: traits.marathon },
    ],
  },
};

// ---------- render ----------
fs.mkdirSync(OUT_DIR, { recursive: true });
const jsonPath = path.join(OUT_DIR, `antigravity-wrapped-${YEAR}.json`);
fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2));
const tplFile = IS_ZH ? 'template.zh.html' : 'template.html';
const tpl = fs.readFileSync(path.join(ROOT, 'assets', tplFile), 'utf8');
const html = tpl.replace('/*__WRAPPED_DATA__*/null', JSON.stringify(data).replace(/</g, '\\u003c'));
const htmlPath = path.join(OUT_DIR, `antigravity-wrapped-${YEAR}.html`);
fs.writeFileSync(htmlPath, html);

const t = data.totals;
log('');
log(`Done. ${t.prompts.toLocaleString()} prompts, ${t.activeHours.toLocaleString()} hours, ${t.activeDays} active days, top model ${models[0]?.name || 'n/a'}, personality ${persona.name}.`);
if (legacySessions > 0) {
  log(`Note: detected ${legacySessions} pre-JSONL session(s) back to ${firstDay}; detailed prompt/token logs start ${transcriptFirstDay}.`);
}
if (turnsTotal > 0 && tokenCoverage < 0.9) {
  log(`Note: token telemetry was logged on ${Math.round(tokenCoverage * 100)}% of turns (${turnsWithTokens.toLocaleString()}/${turnsTotal.toLocaleString()}).`);
}
console.log(htmlPath);

function openInBrowser(targetPath) {
  try {
    if (process.platform === 'win32') {
      const escaped = targetPath.replace(/'/g, "''");
      const r = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${escaped}'`],
        { stdio: 'ignore', windowsHide: true },
      );
      if (r.error || r.status !== 0) {
        spawnSync('explorer.exe', [targetPath], { stdio: 'ignore', windowsHide: true });
      }
    } else if (process.platform === 'darwin') {
      spawnSync('open', [targetPath], { stdio: 'ignore' });
    } else {
      spawn('xdg-open', [targetPath], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {}
}

if (OPEN) openInBrowser(htmlPath);
