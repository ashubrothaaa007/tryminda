# Development

## Prerequisites

- **Docker Desktop / Docker Compose v2+** (for one-command Demo Mode verification without local Node.js setup), **or**
- **Node.js 22** and **pnpm v10** (pinned in `.mise.toml` and `pnpm-lock.yaml`).

## Quick Start (Docker Compose — No API Keys Required)

```sh
docker compose up
```

Open `http://localhost:8080`. With no `.env` or API credentials, MINDA automatically starts in **Demo Mode** (`mode: "demo"`) using browser speech fallbacks, local Malayalam concept matching, and browser `localStorage` saves.

Stop cleanly with:

```sh
docker compose down
```

## Local Vite Development

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Vite runs on port `8443` by default (`PORT` overrides it) and mounts `server/middleware/local-adapter.ts` so `/functions/v1/*` executes `supabase/functions/*` locally during development (`pnpm dev:full` aliases `pnpm dev`).

## Environment Variables

Copy `.env.example` to `.env.local` only if configuring real APIs locally:

- `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` — Public Supabase project URL and publishable/anon key (safe for frontend builds; leave empty for Guest/Demo Mode).
- `SARVAM_API_KEY` — Server-only Sarvam AI subscription key (Saaras v4 STT & Bulbul v4 Flash TTS).
- `GEMINI_API_KEY` — Server-only Google Gemini API key.
- `SARVAM_STT_MODEL` (`saaras:v4`), `SARVAM_TTS_MODEL` (`bulbul:v4-flash`), `GEMINI_MODEL` (`gemini-3.5-flash-lite`), `GEMINI_FALLBACK_MODEL` (`gemini-3.1-flash-lite`).
- `MINDA_MAX_RECORDING_SECONDS` (`15`), `MINDA_MAX_AUDIO_BYTES` (`2000000`), `MINDA_TTS_MAX_CHARS` (`450`), `MINDA_ENABLE_BROWSER_FALLBACK` (`true`), `MINDA_ENABLE_LOCAL_EVALUATION` (`true`).

Never prefix `SARVAM_API_KEY`, `GEMINI_API_KEY`, or `SUPABASE_SERVICE_ROLE_KEY` with `VITE_`. Empty or example placeholder values in `.env` / `.env.local` are treated safely as unconfigured.

## Checks & Tests

```sh
# Strict TypeScript check across src/, server/, supabase/, and vite.config.ts
pnpm typecheck

# Unit & integration tests (Edge handlers, SQL/RLS checks, multi-turn conversation state machine, progress sync)
pnpm test

# Live Sarvam AI + Gemini integration tests (requires real keys in .env.local)
RUN_LIVE_TESTS=1 pnpm exec tsx --test tests/live-providers.test.ts

# Production SPA build
pnpm build
```

## Project Conventions

- Keep authored learning content in `src/data/` and store state transitions in `src/store/game.ts`.
- Keep frontend HTTP/Supabase clients in `src/services/`; never import `server/` or `supabase/` modules from `src/`.
- Keep all private provider calls, validation, and secret loading inside `supabase/functions/` and `server/`.
- Preserve Guest Mode (`minda-save-v1`) and automatic Demo Mode fallbacks whenever credentials or networks are unavailable.
- Run `pnpm typecheck`, `pnpm test`, `pnpm build`, and `docker compose up --build` checks before pushing changes.
