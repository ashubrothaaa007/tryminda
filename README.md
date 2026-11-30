# MINDA — മിണ്ട്

**Don't just learn. Speak.**

MINDA is a voice-first, immersive 3D language-learning platform that transforms traditional language education into interactive, real-world conversational experiences. Instead of memorizing vocabulary in isolation, learners explore a virtual environment, communicate with AI-powered NPCs, complete contextual missions, and develop practical speaking confidence.

The initial playable experience is set in Kerala, with Malayalam as the primary learning language.

**[Launch MINDA →](https://tryminda.vercel.app)**

---

## The Problem

Traditional language-learning platforms emphasize vocabulary, memorization, and structured exercises while providing limited opportunity to practice natural, contextual conversation. Learners may understand a language but still hesitate when they need to speak in an everyday situation.

## The Solution

MINDA combines voice AI, conversational intelligence, and immersive 3D gameplay to create an environment where learners practice speaking through realistic scenarios. Users communicate with NPCs, receive contextual feedback, complete conversational missions, and progress through a gamified learning experience.

---

## Quick Start — Docker

Run MINDA locally from a clean checkout. No `.env` file, no API keys, and no cloud account are required:

```bash
git clone https://github.com/ashubrothaaa007/tryminda.git
cd tryminda
docker compose up
```

| URL                                         | Purpose      |
| ------------------------------------------- | ------------ |
| `http://localhost:8080`                     | Application  |
| `http://localhost:8080/functions/v1/health` | Health check |

MINDA starts in **Demo Mode** automatically when credentials are absent. The main screen, 3D world, NPC conversations, guest progression, and local feedback all work without any configuration.

```bash
docker compose down   # stop and remove the container
```

**Prerequisites:** Docker and Docker Compose v2+. No local Node.js or pnpm installation is needed.

---

## Key Features

- Immersive 3D open-world environment inspired by Kerala
- Voice-first NPC interactions (approach an NPC and speak)
- Malayalam speech recognition via Sarvam Saaras v4
- AI-powered conversational NPC responses via Gemini
- Natural NPC voice synthesis via Sarvam Bulbul v4 Flash
- Multi-turn contextual conversations with conversation history
- Grammar and semantic evaluation with contextual feedback
- Real-world conversational missions with progressive objectives
- Gamified progression — XP, coins, achievements, and streaks
- Interactive Minu companion with AI-generated hints
- Immediate guest access — no sign-up required
- Local progress persistence via `localStorage` (`minda-save-v1`)
- Demo Mode — browser speech fallback and local evaluation when credentials are unavailable

> **Note:** Browser speech recognition (`SpeechRecognition` API) requires an active internet connection on most browsers. Typed input is always available as a fallback inside every NPC conversation.

---

## Technology Stack

| Category              | Technology                                                        |
| --------------------- | ----------------------------------------------------------------- |
| **Frontend**          | React 19, TypeScript, Vite 8                                      |
| **Styling**           | Tailwind CSS v4, Framer Motion                                    |
| **State**             | Zustand                                                           |
| **3D Engine**         | Three.js, React Three Fiber, Drei                                 |
| **Speech-to-Text**    | Sarvam Saaras v4                                                  |
| **Text-to-Speech**    | Sarvam Bulbul v4 Flash                                            |
| **Conversational AI** | Gemini 3.5 Flash-Lite (primary), Gemini 3.1 Flash-Lite (fallback) |
| **Backend**           | Supabase Edge Functions (Deno)                                    |
| **Database**          | Supabase PostgreSQL with Row-Level Security                       |
| **Auth**              | Supabase Auth                                                     |
| **Containerization**  | Docker, Docker Compose                                            |
| **Frontend Hosting**  | Vercel                                                            |

---

## System Architecture

### Application Flow

```mermaid
flowchart TD
    U[Player] --> F[MINDA Frontend]
    F --> W[Three.js 3D World]
    F --> N[NPC Conversation Engine]
    F --> P[Progress and Game State]
    N --> M[Microphone Input]
    M --> B[Backend API]
    B --> S[Sarvam Saaras v4 STT]
    S --> G[Gemini Conversational Intelligence]
    G --> T[Sarvam Bulbul v4 Flash TTS]
    T --> A[NPC Audio Response]
    G --> E[Grammar and Semantic Feedback]
    A --> F
    E --> F
    P --> L[localStorage]
```

### Deployment Architecture

```mermaid
flowchart TD
    U[User] --> V[Vercel Frontend]
    V --> S[Supabase Edge Functions]
    S --> STT[Sarvam STT]
    S --> G[Gemini AI]
    S --> TTS[Sarvam TTS]

    J[Developer or Evaluator] --> D[Docker Compose]
    D --> FF[MINDA Frontend]
    D --> BA[Local Backend Adapter]
    BA --> BR[Browser Speech Fallback]
    BA --> LE[Local Dialogue and Evaluation]
    FF --> LS[localStorage]
```

---

## Voice Interaction Workflow

1. The player approaches an NPC in the 3D world.
2. The NPC initiates a conversation with a spoken greeting.
3. The player responds through microphone input (or typed input).
4. Sarvam Saaras v4 transcribes the player's speech.
5. Gemini evaluates the response against the mission objective and generates contextual dialogue.
6. Sarvam Bulbul v4 Flash generates the NPC's spoken reply.
7. The application displays grammar and semantic feedback.
8. The conversation continues until the mission's completion criteria are satisfied.
9. The game updates XP, coins, and mission progression.

---

## Demo Mode vs. Live Mode

Both environments represent the same MINDA prototype.

| Capability                         | Docker Demo Mode                | Vercel Live Mode               |
| ---------------------------------- | ------------------------------- | ------------------------------ |
| Main screen and 3D world           | Yes                             | Yes                            |
| Guest access and local progression | Yes                             | Yes                            |
| NPC conversations                  | Yes (local fallback)            | Yes (Gemini)                   |
| Speech recognition                 | Browser API (requires internet) | Sarvam Saaras v4               |
| Speech synthesis                   | Browser API                     | Sarvam Bulbul v4 Flash         |
| Grammar and semantic evaluation    | Local concept matcher           | Gemini structured evaluation   |
| Minu companion hints               | Pre-defined                     | AI-generated via Gemini        |
| Cloud progress sync                | No                              | Yes (Supabase, when signed in) |
| Private credentials required       | No                              | Yes (configured in Supabase)   |

---

## Project Structure

```
minda/
├── public/                   # Static assets (favicon)
├── src/
│   ├── components/           # React UI and 3D components
│   ├── data/                 # Missions, NPCs, world definitions, i18n
│   ├── hooks/                # Custom React hooks
│   ├── pages/                # Screen-level components
│   ├── scenes/               # Three.js scene roots
│   ├── services/             # API clients, voice, AI, Supabase
│   ├── store/                # Zustand game state
│   └── systems/              # Game engine systems (input, collision, travel)
├── server/
│   ├── config/               # Edge Function environment loader
│   ├── middleware/           # Vite dev-server API middleware
│   └── docker-server.ts      # Standalone HTTP server for Docker
├── supabase/
│   ├── functions/            # Edge Functions (health, transcribe, synthesize, etc.)
│   └── migrations/           # PostgreSQL schema migration
├── docs/                     # Architecture and development documentation
├── tests/                    # Unit, integration, and live provider tests
├── Dockerfile
├── compose.yaml
├── .dockerignore
├── .gitignore
├── .env.example
├── package.json
├── pnpm-lock.yaml
└── README.md
```

---

## Environment Variables

Copy `.env.example` to `.env.local` for local development. The full list of supported variables is documented in `.env.example`.

**Public frontend configuration** (safe for browser, include in Vercel):

```env
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your_supabase_publishable_key_here
```

**Private backend secrets** (never prefix with `VITE_`, never commit):

```env
SARVAM_API_KEY=your_sarvam_api_key_here
GEMINI_API_KEY=your_gemini_api_key_here
```

**AI model configuration** (with working defaults):

```env
SARVAM_STT_MODEL=saaras:v4
SARVAM_TTS_MODEL=bulbul:v4-flash
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_FALLBACK_MODEL=gemini-3.1-flash-lite
```

Private credentials are stored as Supabase Edge Function secrets and are never exposed through Vercel, frontend bundles, or Docker images.

---

## Local Development

**Prerequisites:** Node.js 22, pnpm 10.28+

```bash
# Install dependencies
pnpm install --frozen-lockfile

# Start the development server at http://localhost:8443
pnpm dev

# TypeScript check
pnpm typecheck

# Run tests
pnpm test

# Production build
pnpm build
```

---

## Supabase Edge Functions

| Endpoint                      | Method   | Purpose                                   |
| ----------------------------- | -------- | ----------------------------------------- |
| `/functions/v1/health`        | GET      | Runtime status and provider configuration |
| `/functions/v1/transcribe`    | POST     | Sarvam Saaras v4 speech-to-text           |
| `/functions/v1/synthesize`    | POST     | Sarvam Bulbul v4 Flash text-to-speech     |
| `/functions/v1/evaluate`      | POST     | Gemini grammar and semantic evaluation    |
| `/functions/v1/conversation`  | POST     | Multi-turn NPC dialogue                   |
| `/functions/v1/voice-turn`    | POST     | Unified STT → Gemini → TTS pipeline       |
| `/functions/v1/sync-progress` | GET/POST | Authenticated cloud progress sync         |

---

## Security

- Private API credentials (`SARVAM_API_KEY`, `GEMINI_API_KEY`) are stored exclusively as Supabase Edge Function secrets and are never included in frontend bundles, Vercel environment variables, Docker images, or public configuration.
- Database write access to reward tables is restricted via Row-Level Security; reward mutations flow through the authenticated `sync-progress` Edge Function with server-side duplicate-prevention checks.
- Audio recordings are processed in memory for transcription and are not stored permanently.
- Rate limiting is applied per-isolate within each Edge Function invocation.
- `.env.local` and all private environment files are excluded from Git and Docker build contexts.

---

## Known Limitations

- Browser-based `SpeechRecognition` (used in Docker Demo Mode when Sarvam credentials are absent) requires an internet connection on most browsers; typed input is always available as a fallback in every NPC conversation.
- Docker Demo Mode uses browser speech fallback and local concept evaluation instead of live Sarvam AI and Google Gemini APIs when credentials are not configured.
- Cloud progress sync requires Supabase authentication; without Supabase credentials, progress persists locally in `localStorage` (`minda-save-v1`).

---

## Hackathon

MINDA is submitted to the **Scaler × Wispr Flow India Runs on Voice Hackathon — Round 2** under the **Education** track.

Voice is MINDA's primary interaction mechanism. Every NPC conversation is driven by microphone input: the player speaks, the speech is transcribed by Sarvam Saaras v4, evaluated by Gemini, and the NPC replies using Sarvam Bulbul v4 Flash synthesis. Typed input is available as an accessibility fallback.

---

## License

No license file is currently present in this repository. All rights reserved until a license is explicitly added.

---

## Acknowledgements

- [Sarvam AI](https://sarvam.ai) — Saaras v4 STT and Bulbul v4 Flash TTS
- [Google Gemini](https://ai.google.dev) — Conversational intelligence and evaluation
- [Supabase](https://supabase.com) — Edge Functions, database, and authentication
- [Three.js](https://threejs.org) and [React Three Fiber](https://docs.pmnd.rs/react-three-fiber) — 3D environment
- [Vercel](https://vercel.com) — Frontend hosting
