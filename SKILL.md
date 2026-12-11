---
name: antigravity-wrapped
description: >-
  Use when someone says "antigravity wrapped", "/antigravity-wrapped",
  "my Antigravity Wrapped", "my year with Antigravity", or asks for a
  Spotify Wrapped style recap of how they used Google Antigravity. Reads
  local Antigravity history on this computer (transcripts, models, skills,
  tools, projects, hours, agentic flow), then builds a Wrapped-style story
  page with music, a guess-the-number quiz, an Antigravity personality, and
  a shareable 1080x1920 summary card. Nothing is uploaded.
---

# Antigravity Wrapped

One command turns a person's Google Antigravity history into a Spotify Wrapped style story: up to 24 full-screen slides with a live-synthesized soundtrack, then a 1080x1920 share card they can save and post. Everything runs locally on their computer. No API key, no external npm dependencies, no upload.

## Run it

1. Check Node.js is available (Node 18+ required; Node 22.5+ recommended for built-in `node:sqlite`, or `sqlite3` CLI as fallback):

   ```bash
   node --version
   ```

2. Build the Wrapped. Pass any options the user gave (`--year`, `--name`, `--lang`, `--data`, `--out`, `--no-open`). The script prints progress to stderr and the finished HTML path to stdout, then opens the page in their default browser.

   ```bash
   node "<this skill folder>/scripts/wrapped.mjs"
   ```

   - `--lang zh|en` switches between Chinese (default, `zh`) and the original English (`en`) edition.
   - `--no-open` skips opening the browser.
   - `--out <dir>` changes the output folder (default `~/antigravity-wrapped/`).
   - `--data <dir>` overrides the Antigravity data folder (default `~/.gemini/antigravity` or `ANTIGRAVITY_DATA_DIR`).
   - `--year 2025` builds an earlier year if history reaches back that far.

3. Read the JSON written next to the page (`antigravity-wrapped-<year>.json`) and give the user a short teaser without spoiling the reveals: their active hours, top model, and that a personality is waiting at the end. Give the page path and tell them to turn sound on and tap through.

## What's in the story

Cover, intro, first prompt of the year (typed out), days active as twelve mini calendars with longest streak, a guess-the-hours quiz, hours with Antigravity (including parallel agent hours), prompts and words (reply + thinking words as a shelf of novels), top model reveal, top workspaces/projects, agentic flow (plans shipped, artifacts created, browser steps driven, subagents dispatched, deepest session), most-played skills (or commands), Antigravity's toolbox + top MCP connector, use-case genres, languages, your Antigravity clock, your biggest day, the receipts, token consumption (total tokens, input/cache/output breakdown, cache hit rate, top token model), estimated API value, top-percent rank estimate, Antigravity personality (12 archetypes + 4-letter code), and the 1080x1920 share card in 4 color themes.

Slides without data are skipped automatically.

Controls: tap the right side to advance, left side to go back, press and hold to pause. Arrow keys, Space, `p` (pause), and `m` (mute) work on desktop. `?mute=1` starts muted. `?demo=1` shows sample data.

## Privacy

- Reads `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript_full.jsonl` (falling back to `transcript.jsonl`), `conversation_summaries.db`, and `annotations/*.pbtxt` strictly read-only. Nothing leaves the machine.
- The HTML story shows the first prompt of the year, project folder names, and the longest session title. The exported PNG share card omits prompt text, project names, and conversation titles so it is safe to share publicly.
- Mention this if the user asks whether the share card is safe to post.
