# Architecture

## Application shape

MINDA is a voice-first 3D language-learning application composed of a React 19 + Three.js frontend (`src/`) connected to a **Supabase** backend (`supabase/`): Edge Functions, PostgreSQL with Row-Level Security (RLS), and Supabase Auth. Vercel (`vercel.json`) hosts only the static Vite SPA bundle in production, while a lightweight Node runtime (`server/docker-server.ts`) serves static assets and local Edge Function routes on port `8080` for single-container Docker Compose evaluation.

`src/main.tsx` mounts `src/App.tsx`; the app selects welcome, onboarding, world, learning-path, and profile screens from the Zustand game store (`src/store/game.ts`). Shared overlays (activities, missions, inventory, rewards, and Minu companion UI) are mounted by the app shell.

## Main areas

- `src/pages/` contains the top-level screens (`WelcomePage`, `OnboardingPage`, `WorldPage`, `LearningPathPage`, `ProfilePage`).
- `src/components/` contains game HUD, world objects, character/mascot (`Humanoid`, `Minu`, `Player`), learning overlays, voice controls (`VoiceInput`, `FeedbackPanel`, `SpeakControls`), rewards, and reusable UI (`CloudAccountPanel`, `Modal`, `SideNav`, `ErrorBoundary`).
- `src/scenes/` composes the welcome diorama and interactive 3D Kochi world.
- `src/systems/` contains movement/input, collision, travel, and dynamic day/night time behavior.
- `src/store/game.ts` owns screen, profile, settings, progression, rewards, and transient overlay state. Zustand `persist` stores local progress in `localStorage` under `minda-save-v1`, while `src/services/supabase/sync.ts` synchronizes progress when signed in.
- `src/data/` contains authored languages, UI translations, missions, learning units, world locations, and achievements.
- `src/services/` provides Supabase client/auth/sync (`supabase/`), Edge Function HTTP transport (`config.ts`, `ai/evaluate.ts`, `voice/stt.ts`, `voice/tts.ts`), multi-turn conversation state transitions (`ai/conversationMachine.ts`), and ambient Web Audio (`audio/ambience.ts`).
- `supabase/migrations/` defines the normalized 9-table PostgreSQL schema with triggers and Row-Level Security (`202611300001_initial_schema.sql`).
- `supabase/functions/` contains the 7 Edge Functions (`health`, `transcribe`, `synthesize`, `evaluate`, `conversation`, `voice-turn`, `sync-progress`) plus shared Web-standard modules in `supabase/functions/_shared/`.
- `server/` provides environment loading (`config/env.ts`), local Vite dev middleware (`middleware/local-adapter.ts`), and the zero-external-dependency Docker server (`docker-server.ts`) that executes `supabase/functions/*` locally when no remote Supabase project is configured.

## Learning, rewards, and security

Mission, unit, and activity definitions are authored in `src/data/`. Store actions update local progression (`minda-save-v1`) immediately so Guest Mode and offline gameplay remain seamless.

- **Server validation:** `supabase/functions/_shared/mission-validator.ts` evaluates concepts deterministically and caps per-turn XP awards, preventing prompt injection from mutating player rewards.
- **Database protection:** In `supabase/migrations/202611300001_initial_schema.sql`, progression reward tables (`player_progress`, `mission_progress`, `player_inventory`, `player_achievements`, `learning_streaks`, `conversation_history`) restrict client writes via RLS and route mutations through `sync-progress` with `AUTHORITATIVE_MISSION_REWARDS`, `AUTHORITATIVE_SHOP_ITEMS`, and conflict-safe `mergeGuestAndCloudState`.

## Voice and evaluation flow

1. `VoiceInput` captures microphone audio (`MediaRecorder` with `audio/webm;codecs=opus` preferred, capped at `15s` / `2 MB`) with real-time Web Audio metering and automatic recording cancellation whenever NPC speech plays.
2. When Sarvam credentials are configured, `ConversationOverlay` submits recorded audio in one hop to `POST /functions/v1/voice-turn` (or typed input to `POST /functions/v1/conversation`).
3. `supabase/functions/_shared/sarvam.ts` invokes **Sarvam Saaras v4** (`saaras:v4`) STT with mission keyterms and **Sarvam Bulbul v4 Flash** (`bulbul:v4-flash`) TTS with NPC persona speakers, proficiency pace, and LRU caching.
4. `supabase/functions/_shared/gemini.ts` invokes **Google Gemini** (`gemini-3.5-flash-lite` primary, `gemini-3.1-flash-lite` fallback) with structured JSON output and `<player_utterance>` prompt isolation.
5. Every stage degrades gracefully into **Demo Mode**: Browser `SpeechRecognition` or inline typing for STT; on-device concept matching (`mission-validator.ts`) and authored dialogue hints for evaluation; Browser `speechSynthesis` + on-screen romanization for TTS; and `localStorage` (`minda-save-v1`) for progression when Supabase is unconfigured.

Private credentials (`SARVAM_API_KEY`, `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) remain strictly on the server (Supabase Edge Function secrets or optional local `.env.local`) and are never included in `src/` or Vite client bundles.
