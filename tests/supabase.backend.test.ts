import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { handleHealth } from '../supabase/functions/health/index.ts'
import { handleTranscribe } from '../supabase/functions/transcribe/index.ts'
import { handleSynthesize } from '../supabase/functions/synthesize/index.ts'
import { handleEvaluate } from '../supabase/functions/evaluate/index.ts'
import { handleConversation } from '../supabase/functions/conversation/index.ts'
import { handleVoiceTurn } from '../supabase/functions/voice-turn/index.ts'
import { handleSyncProgress } from '../supabase/functions/sync-progress/index.ts'
import {
  clampTurnXpAward,
  computeAuthoritativeMissionGrant,
  mergeGuestAndCloudState,
  validateShopPurchase,
  type CloudPlayerState,
} from '../supabase/functions/_shared/progress-validator.ts'

function withTempEnv(vars: Record<string, string | undefined>, fn: () => Promise<void> | void) {
  const prev = new Map<string, string | undefined>()
  for (const [k, v] of Object.entries(vars)) {
    prev.set(k, process.env[k])
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of prev.entries()) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })
}

test('Supabase SQL migration enables RLS on all core tables and blocks direct client writes to reward tables', () => {
  const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/202611300001_initial_schema.sql')
  const sql = fs.readFileSync(sqlPath, 'utf8')

  const expectedTables = [
    'profiles',
    'language_preferences',
    'player_progress',
    'mission_progress',
    'player_inventory',
    'player_achievements',
    'learning_streaks',
    'learning_sessions',
    'conversation_history',
  ]

  for (const table of expectedTables) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${table}\\b`, 'i'), `Missing table ${table}`)
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, 'i'), `Missing RLS on ${table}`)
  }

  // Progression reward tables must not permit unvalidated client insert/update policies
  assert.doesNotMatch(sql, /on public\.player_progress for (insert|update|delete)/i)
  assert.doesNotMatch(sql, /on public\.mission_progress for (insert|update|delete)/i)
  assert.doesNotMatch(sql, /on public\.player_achievements for (insert|update|delete)/i)
  assert.doesNotMatch(sql, /on public\.learning_streaks for (insert|update|delete)/i)
})

test('Edge Function health and CORS preflight work cleanly in zero-secret Demo Mode and reject placeholder keys', async () => {
  await withTempEnv(
    {
      SARVAM_API_KEY: 'your_sarvam_api_key_here',
      GEMINI_API_KEY: 'your_gemini_api_key_here',
      SUPABASE_URL: 'https://your-project-ref.supabase.co',
    },
    async () => {
    const preflight = await handleHealth(
      new Request('http://localhost/functions/v1/health', {
        method: 'OPTIONS',
        headers: { Origin: 'https://tryminda.vercel.app' },
      }),
    )
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://tryminda.vercel.app')

    const res = await handleHealth(new Request('http://localhost/functions/v1/health', { method: 'GET' }))
    assert.equal(res.status, 200)
    const json = (await res.json()) as {
      ok: boolean
      runtime: string
      mode: string
      providers: { sarvamStt: { configured: boolean }; gemini: { configured: boolean } }
    }
    assert.equal(json.ok, true)
    assert.equal(json.runtime, 'supabase-edge')
    assert.equal(json.mode, 'demo')
    assert.equal(json.providers.sarvamStt.configured, false)
    assert.equal(json.providers.gemini.configured, false)
  })
})

test('Edge Functions validate input and fall back cleanly when provider secrets are absent', async () => {
  await withTempEnv({ SARVAM_API_KEY: '', GEMINI_API_KEY: '' }, async () => {
    // 1. transcribe missing API key or invalid audio
    const tBad = await handleTranscribe(
      new Request('http://localhost/functions/v1/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
    )
    assert.equal(tBad.status, 400)

    const tNoKey = await handleTranscribe(
      new Request('http://localhost/functions/v1/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64: Buffer.alloc(128).toString('base64'), mimeType: 'audio/webm' }),
      }),
    )
    assert.equal(tNoKey.status, 503)

    // 2. synthesize rejects empty text cleanly
    const sEmpty = await handleSynthesize(
      new Request('http://localhost/functions/v1/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '' }),
      }),
    )
    assert.equal(sEmpty.status, 400)

    // 3. evaluate falls back deterministically in Demo Mode when GEMINI_API_KEY is absent
    const evalRes = await handleEvaluate(
      new Request('http://localhost/functions/v1/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: 'എനിക്ക് ഒരു ചായ വേണം.',
          source: 'speech',
          expected: { text: 'എനിക്ക് ഒരു ചായ വേണം.', roman: 'Enikku oru chaaya venam.', intent: 'Order tea' },
          concepts: [
            { label: 'tea', target: 'ചായ', variants: ['ചായ', 'chaya'], required: true },
            { label: 'want', target: 'വേണം', variants: ['വേണം', 'venam'], required: true },
          ],
        }),
      }),
    )
    assert.equal(evalRes.status, 200)
    const evalJson = (await evalRes.json()) as { passed: boolean; engine: string; fallbackUsed: boolean }
    assert.equal(evalJson.passed, true)
    assert.equal(evalJson.engine, 'on-device')
    assert.equal(evalJson.fallbackUsed, true)

    // 4. conversation falls back deterministically while keeping expectsPlayerResponse=true for follow-ups
    const convRes = await handleConversation(
      new Request('http://localhost/functions/v1/conversation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: 'ഒരു ചായ വേണം.',
          mode: 'npc',
          missionId: 'tea',
          turnIndex: 0,
          totalTurns: 4,
          currentObjectiveId: 'step-0',
          objectives: [
            { id: 'step-0', intent: 'Order tea', completed: false },
            { id: 'step-1', intent: 'Answer sugar preference', completed: false },
          ],
          expected: { text: 'എനിക്ക് ഒരു ചായ വേണം.', roman: 'Enikku oru chaaya venam.', intent: 'Order tea' },
          nextNpcLineHint: 'പഞ്ചസാര വേണോ?',
          concepts: [
            { label: 'tea', target: 'ചായ', required: true },
            { label: 'want', target: 'വേണം', required: true },
          ],
        }),
      }),
    )
    assert.equal(convRes.status, 200)
    const convJson = (await convRes.json()) as {
      currentObjectiveCompleted: boolean
      expectsPlayerResponse: boolean
      conversationCompleted: boolean
      npcReply: string
    }
    assert.equal(convJson.currentObjectiveCompleted, true)
    assert.equal(convJson.expectsPlayerResponse, true)
    assert.equal(convJson.conversationCompleted, false)
    assert.equal(convJson.npcReply, 'പഞ്ചസാര വേണോ?')

    // 5. voice-turn rejects missing payload cleanly
    const vtBad = await handleVoiceTurn(
      new Request('http://localhost/functions/v1/voice-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
    )
    assert.equal(vtBad.status, 400)
  })
})

test('sync-progress requires authentication and enforces anti-duplicate rewards and conflict-safe guest merge', async () => {
  await withTempEnv({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' }, async () => {
    const unauth = await handleSyncProgress(
      new Request('http://localhost/functions/v1/sync-progress', { method: 'GET' }),
    )
    assert.equal(unauth.status, 401)
  })

  // Anti-duplicate mission reward check
  const rewarded = new Set(['auto'])
  assert.deepEqual(
    computeAuthoritativeMissionGrant({ alreadyRewardedMissionIds: rewarded, requestedMissionId: 'auto', passed: true }),
    { grantXp: 0, grantCoins: 0, newlyCompleted: false },
  )
  assert.deepEqual(
    computeAuthoritativeMissionGrant({ alreadyRewardedMissionIds: rewarded, requestedMissionId: 'tea', passed: true }),
    { grantXp: 120, grantCoins: 50, newlyCompleted: true },
  )

  // Turn XP cap prevents malicious inflation
  assert.equal(clampTurnXpAward('tea', 999999, true), 45)
  assert.equal(clampTurnXpAward('tea', 50, false), 0)

  // Shop purchase validation prevents insufficient funds or duplicate cosmetic purchases
  const badPurchase = validateShopPurchase({ itemId: 'outfit-royal', currentCoins: 20, ownedItems: new Set() })
  assert.equal(badPurchase.ok, false)
  const dupPurchase = validateShopPurchase({ itemId: 'outfit-royal', currentCoins: 200, ownedItems: new Set(['outfit-royal']) })
  assert.equal(dupPurchase.ok, false)
  const okPurchase = validateShopPurchase({ itemId: 'outfit-royal', currentCoins: 200, ownedItems: new Set() })
  assert.equal(okPurchase.ok, true)
  assert.equal(okPurchase.newCoins, 120)

  // Conflict-safe guest-to-cloud migration
  const makeState = (over: Partial<CloudPlayerState['progress']>): CloudPlayerState => ({
    profile: { name: 'Asha', nativeLang: 'en', targetLang: 'ml', difficulty: 'beginner', regionId: 'kerala', onboarded: true },
    settings: {
      volume: 0.8,
      voiceRate: 0.9,
      mouseSensitivity: 1,
      graphics: 'medium',
      timeMode: 'auto',
      mode: 'beginner',
      showTranslation: true,
      showRomanization: true,
    },
    progress: {
      xp: 0,
      coins: 40,
      streak: 0,
      bestStreak: 0,
      lastActiveDate: null,
      completedMissions: [],
      unitProgress: {},
      achievements: [],
      visited: [],
      learnedWords: [],
      vocabulary: {},
      scores: [],
      dailyLog: {},
      conversationPathDay: 1,
      conversationPathDate: '',
      conversationPathCount: 0,
      conversationPathLastCompletedDate: null,
      completedConversationDays: [],
      hintTokens: 3,
      owned: [],
      outfit: null,
      minuScarf: null,
      trackedMissionId: null,
      daily: { date: '2026-11-30', done: [] },
      ...over,
    },
  })

  const cloud = makeState({ xp: 150, coins: 90, completedMissions: ['auto'], visited: ['autostand'] })
  const guest = makeState({ xp: 50000, coins: 99999, completedMissions: ['auto', 'tea'], visited: ['teashop'] })
  const merged = mergeGuestAndCloudState(cloud, guest, new Set(['auto']))

  // Only `tea` (+120 XP, +50 coins) is awarded because `auto` was already rewarded!
  assert.deepEqual(merged.newlyEarnedFromGuestMissions.missionIds, ['tea'])
  assert.equal(merged.merged.progress.xp, 270)
  assert.equal(merged.merged.progress.coins, 140)
  assert.deepEqual(merged.merged.progress.visited, ['autostand', 'teashop'])
})
