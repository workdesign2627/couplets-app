# AGENTS.md — Codex Update & Safety Guide for The Last Word (`couplets-app`)

Follow these rules on every update to this repository so the app stays safe, consistent, easy to verify on iPhone and Android, and simple for the owner to review and publish from Windows.

## 1. Project Overview
- **App:** *The Last Word* (Royal Renaissance design & player titles), a two-player couples vocabulary game.
- **Platforms:**
  - **iPhone (Free PWA):** Deployed automatically to `https://workdesign2627.github.io/couplets-app/` via `.github/workflows/deploy-pages.yml` on every push to `main`.
  - **Android (`.apk`):** Built via Capacitor + GitHub Actions (`TheLastWord-release.apk`) and tested via ADB on a Nokia G400 5G.
- **Live 2-Player Play:** `www/live.js` connects to the free Supabase project (`the-last-word`) using native `fetch()`, RLS (`x-room-hash`), client-side AES-256-GCM encryption, and 4-second polling.
- **Vocabulary Database (`www/words.json`):**
  - Format: `[metadataObject, ...wordRows]` where each word row is a 15-element array:
    `[id, word, pos, definition, sentence, cloze, clozeAnswer, synonymB1, synonymDistractors, definitionDistractorIds, family, antonym, say, tier, connotation]`.
  - Whenever `www/words.json` changes in length, keep `metadataObject.count` and `var DB_SIZE` in `www/engine.js` in exact sync (currently **10,001** words).
  - **Warning rule:** Player progress maps by numeric word `id`. Never reorder existing word IDs without explicitly warning the user first.

## 2. Non-Negotiable Safety, Security & Privacy Rules
Before finishing any update, verify every item below:
- **Zero hardcoded secrets:** Never put API keys, signing passwords, or private tokens in tracked files. Use `.env.example` or GitHub Actions Secrets.
- **XSS & Injection Protection:**
  - Keep a strict `Content-Security-Policy` in `www/index.html` (no remote scripts, no `eval()`, no `new Function()`).
  - Escape **every** dynamic string rendered into HTML (`esc(...)`), including names, colors, notes, and vocabulary text.
  - Validate and sanitize all loaded/restored state (`load()`, backup restore, and Live Play payloads): enforce size caps, whitelist enums (e.g. `coral`/`blue`), clamp numbers, and strip prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
- **Safe Chat & Partner Messages:**
  - Keep all partner messages / Micro-Story Swap entries **plain text only** (no HTML rendering, no file/image attachments, no auto-opened links).
- **Offline-Safe Voices & Minimal Permissions:**
  - Restrict Text-to-Speech to **on-device voices only** (`localService !== false`) so spoken words never leave the device.
  - Do not add unnecessary Android/iOS permissions (no contacts, SMS-read, location, microphone, or ad/tracking SDKs).
- **Release Hygiene:**
  - Keep `TEST_TOOLS = false` in production code.
  - Never leave third-party preview/sandbox hooks (`window.claude`, debug consoles, etc.) in `www/`.
  - Keep plain-language user data controls working: **Export/Backup** (with optional AES-256-GCM passphrase) and **Erase all progress**.
- **Content Safety:**
  - Filter profanity/slurs out of any new vocabulary words and keep example sentences warm and clean for couples.

## 3. Preserve Existing Features & Style
- Do **not** overwrite or drop the **Royal Renaissance** visual theme, player titles, **Review Words** (`www/review.js`), tappable **Today's learned word** cards, or **Live 2-Player Play** (`www/live.js`) unless explicitly asked.
- Prioritize **free hosting and tooling** (GitHub Pages, GitHub Actions, Supabase free tier, local JSON/SQLite). Never introduce paid services or subscriptions without asking first.

## 4. Required Verification Before Every Handoff
1. **Syntax check:** Run `node --check` on every modified JS file in `www/`.
2. **Automated tests:** Run any existing tests (e.g., `node tools/test_engine.js ...`) and a smoke test verifying `www/words.json` loads cleanly with `www/engine.js`.
3. **Visible version bump:** Whenever any file under `www/` changes, bump a short version label (e.g., `v1.4`) in **Settings → About** so the user can confirm at a glance that the iPhone PWA updated.
4. **No stray files:** Check `git status` so accidental files (like stray `0` files or temp logs) are never committed.

## 5. How to Communicate & Hand Off Updates to the User
- **Plain language first:** Summarize what changed, why it's safe, and any trade-offs in clear, everyday English (minimal jargon), followed by exact filenames changed for traceability.
- **Keep source & builds clear:** Separate human-readable source files from build outputs and include a concise changelog entry for every release.
- **Give copy-pasteable Windows Command Prompt (`cmd`) commands** targeting `C:\Users\Workd\Downloads\couplets-app` so the user can publish in one paste:
  ```cmd
  cd C:\Users\Workd\Downloads\couplets-app
  git add -A && git commit -m "<short clear message>" && git push
  ```
- **Include a 1-line iPhone & Android refresh reminder:**
  - *iPhone:* Wait 1–2 minutes for the green checkmark in GitHub Actions, then force-close and reopen the Home Screen app (or reload `https://workdesign2627.github.io/couplets-app/` in Safari) and check the version number in **Settings → About**.
  - *Android:* Download the new `TheLastWord-release.apk` from GitHub Actions and install via `install-apk.bat` / ADB.
