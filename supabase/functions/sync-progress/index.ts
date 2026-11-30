import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { handleCorsPreflight } from '../_shared/cors.ts'
import { getEdgeConfig } from '../_shared/env.ts'
import { EdgeAppError, errorResponse, jsonResponse } from '../_shared/errors.ts'
import {
  AUTHORITATIVE_SHOP_ITEMS,
  KNOWN_ACHIEVEMENTS,
  KNOWN_LOCATIONS,
  clampTurnXpAward,
  computeAuthoritativeMissionGrant,
  mergeGuestAndCloudState,
  validateShopPurchase,
  type CloudPlayerState,
} from '../_shared/progress-validator.ts'
import { checkEdgeRateLimit } from '../_shared/rate-limit.ts'
import { parseJsonBody } from '../_shared/types.ts'

function extractBearerToken(req: Request): string {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.toLowerCase().startsWith('bearer ')) {
    throw new EdgeAppError(401, 'UNAUTHORIZED', 'Missing Bearer access token.', false)
  }
  const token = auth.slice(7).trim()
  if (!token) {
    throw new EdgeAppError(401, 'UNAUTHORIZED', 'Empty Bearer access token.', false)
  }
  return token
}

function getAdminClient(): SupabaseClient {
  const cfg = getEdgeConfig()
  if (!cfg.supabaseUrl || !cfg.supabaseServiceRoleKey) {
    throw new EdgeAppError(
      503,
      'PROVIDER_UNAVAILABLE',
      'Supabase database sync is not configured in this environment.',
      false,
    )
  }
  return createClient(cfg.supabaseUrl, cfg.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function authenticateUser(admin: SupabaseClient, req: Request) {
  const token = extractBearerToken(req)
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data?.user) {
    throw new EdgeAppError(401, 'UNAUTHORIZED', 'Invalid or expired Supabase session.', false)
  }
  return data.user
}

async function fetchFullCloudState(admin: SupabaseClient, userId: string): Promise<{
  state: CloudPlayerState
  rewardedMissionIds: Set<string>
  recentTurns: unknown[]
}> {
  const [
    profileRes,
    prefsRes,
    progressRes,
    missionsRes,
    inventoryRes,
    achievementsRes,
    streaksRes,
    historyRes,
  ] = await Promise.all([
    admin.from('profiles').select('*').eq('id', userId).maybeSingle(),
    admin.from('language_preferences').select('*').eq('user_id', userId).maybeSingle(),
    admin.from('player_progress').select('*').eq('user_id', userId).maybeSingle(),
    admin.from('mission_progress').select('*').eq('user_id', userId),
    admin.from('player_inventory').select('*').eq('user_id', userId),
    admin.from('player_achievements').select('achievement_id').eq('user_id', userId),
    admin.from('learning_streaks').select('*').eq('user_id', userId).maybeSingle(),
    admin
      .from('conversation_history')
      .select('client_turn_id,npc_id,npc_name,mission_id,npc_prompt,user_transcript,score,passed,created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(30),
  ])

  const p = profileRes.data ?? {}
  const pref = prefsRes.data ?? {}
  const prog = progressRes.data ?? {}
  const streakRow = streaksRes.data ?? {}
  const missionRows = (missionsRes.data ?? []) as { mission_id: string; status: string; reward_granted: boolean }[]
  const inventoryRows = (inventoryRes.data ?? []) as { item_id: string; equipped: boolean }[]
  const achievementRows = (achievementsRes.data ?? []) as { achievement_id: string }[]

  const rewardedMissionIds = new Set<string>(
    missionRows.filter((m) => m.reward_granted).map((m) => m.mission_id),
  )
  const completedMissions = missionRows
    .filter((m) => m.status === 'completed')
    .map((m) => m.mission_id)

  const state: CloudPlayerState = {
    profile: {
      name: typeof p.display_name === 'string' && p.display_name ? p.display_name : 'Traveler',
      nativeLang: (p.native_lang ?? pref.native_lang ?? 'en') as CloudPlayerState['profile']['nativeLang'],
      targetLang: (p.target_lang ?? pref.target_lang ?? 'ml') as CloudPlayerState['profile']['targetLang'],
      difficulty: (p.difficulty ?? pref.difficulty ?? 'beginner') as CloudPlayerState['profile']['difficulty'],
      regionId: typeof p.region_id === 'string' ? p.region_id : 'kerala',
      onboarded: Boolean(p.onboarded),
    },
    settings: {
      volume: Number(pref.volume ?? 0.85),
      voiceRate: Number(pref.voice_rate ?? 1),
      mouseSensitivity: Number(pref.mouse_sensitivity ?? 1),
      graphics: (pref.graphics_quality ?? 'high') as CloudPlayerState['settings']['graphics'],
      timeMode: (pref.time_mode ?? 'auto') as CloudPlayerState['settings']['timeMode'],
      mode: (pref.conversation_mode ?? 'guided') as CloudPlayerState['settings']['mode'],
      showTranslation: pref.show_translation !== false,
      showRomanization: pref.show_romanization !== false,
    },
    progress: {
      xp: Number(prog.xp ?? 0),
      coins: Number(prog.coins ?? 40),
      streak: Number(streakRow.current_streak ?? 0),
      bestStreak: Number(streakRow.best_streak ?? 0),
      lastActiveDate: streakRow.last_active_date ?? null,
      completedMissions,
      unitProgress: (prog.unit_progress as Record<string, Record<string, number>>) ?? {},
      achievements: achievementRows.map((a) => a.achievement_id),
      visited: Array.isArray(prog.visited_locations) ? prog.visited_locations : [],
      learnedWords: Array.isArray(prog.learned_words) ? prog.learned_words : [],
      vocabulary: (prog.vocabulary as Record<string, unknown>) ?? {},
      scores: Array.isArray(prog.scores) ? prog.scores : [],
      dailyLog: (streakRow.daily_log as Record<string, number>) ?? {},
      conversationPathDay: Number(prog.conversation_path_day ?? 1),
      conversationPathDate: prog.conversation_path_date ?? '',
      conversationPathCount: Number(prog.conversation_path_count ?? 0),
      conversationPathLastCompletedDate: prog.conversation_path_last_completed_date ?? null,
      completedConversationDays: Array.isArray(prog.completed_conversation_days) ? prog.completed_conversation_days : [],
      hintTokens: Number(prog.hint_tokens ?? 3),
      owned: inventoryRows.map((i) => i.item_id),
      outfit: prog.equipped_outfit ?? null,
      minuScarf: prog.equipped_minu_scarf ?? null,
      trackedMissionId: prog.tracked_mission_id ?? null,
      daily: {
        date: prog.daily_date ?? new Date().toISOString().slice(0, 10),
        done: Array.isArray(prog.daily_done) ? prog.daily_done : [],
      },
    },
  }

  return {
    state,
    rewardedMissionIds,
    recentTurns: historyRes.data ?? [],
  }
}

async function persistMergedState(
  admin: SupabaseClient,
  userId: string,
  state: CloudPlayerState,
  newlyRewardedMissions: string[] = [],
  markGuestMigrated = false,
): Promise<void> {
  await admin.from('profiles').upsert({
    id: userId,
    display_name: state.profile.name.slice(0, 80) || 'Traveler',
    native_lang: state.profile.nativeLang,
    target_lang: state.profile.targetLang,
    difficulty: state.profile.difficulty,
    region_id: state.profile.regionId || 'kerala',
    onboarded: state.profile.onboarded,
    ...(markGuestMigrated ? { guest_migrated_at: new Date().toISOString() } : {}),
  })

  await admin.from('language_preferences').upsert(
    {
      user_id: userId,
      native_lang: state.profile.nativeLang,
      target_lang: state.profile.targetLang,
      difficulty: state.profile.difficulty,
      conversation_mode: state.settings.mode,
      voice_rate: state.settings.voiceRate,
      volume: state.settings.volume,
      mouse_sensitivity: state.settings.mouseSensitivity,
      show_translation: state.settings.showTranslation,
      show_romanization: state.settings.showRomanization,
      graphics_quality: state.settings.graphics,
      time_mode: state.settings.timeMode,
    },
    { onConflict: 'user_id' },
  )

  await admin.from('player_progress').upsert({
    user_id: userId,
    xp: state.progress.xp,
    coins: state.progress.coins,
    hint_tokens: state.progress.hintTokens,
    visited_locations: state.progress.visited.filter((v) => KNOWN_LOCATIONS.has(v)),
    learned_words: state.progress.learnedWords.slice(0, 500),
    vocabulary: state.progress.vocabulary,
    unit_progress: state.progress.unitProgress,
    scores: state.progress.scores.slice(-40),
    tracked_mission_id: state.progress.trackedMissionId,
    equipped_outfit: state.progress.outfit,
    equipped_minu_scarf: state.progress.minuScarf,
    daily_date: state.progress.daily.date,
    daily_done: state.progress.daily.done,
    conversation_path_day: state.progress.conversationPathDay,
    conversation_path_date: state.progress.conversationPathDate,
    conversation_path_count: state.progress.conversationPathCount,
    conversation_path_last_completed_date: state.progress.conversationPathLastCompletedDate,
    completed_conversation_days: state.progress.completedConversationDays,
    client_updated_at: new Date().toISOString(),
  })

  await admin.from('learning_streaks').upsert({
    user_id: userId,
    current_streak: state.progress.streak,
    best_streak: state.progress.bestStreak,
    last_active_date: state.progress.lastActiveDate,
    daily_log: state.progress.dailyLog,
  })

  if (state.progress.owned.length > 0) {
    const items = state.progress.owned
      .filter((id) => Boolean(AUTHORITATIVE_SHOP_ITEMS[id]))
      .map((itemId) => ({
        user_id: userId,
        item_id: itemId,
        item_type: AUTHORITATIVE_SHOP_ITEMS[itemId].kind,
        equipped: itemId === state.progress.outfit || itemId === state.progress.minuScarf,
      }))
    if (items.length > 0) {
      await admin.from('player_inventory').upsert(items, { onConflict: 'user_id,item_id' })
    }
  }

  if (state.progress.achievements.length > 0) {
    const achs = state.progress.achievements
      .filter((id) => KNOWN_ACHIEVEMENTS.has(id))
      .map((achievementId) => ({ user_id: userId, achievement_id: achievementId }))
    if (achs.length > 0) {
      await admin.from('player_achievements').upsert(achs, { onConflict: 'user_id,achievement_id' })
    }
  }

  for (const missionId of newlyRewardedMissions) {
    await admin.from('mission_progress').upsert(
      {
        user_id: userId,
        mission_id: missionId,
        status: 'completed',
        reward_granted: true,
        completed_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,mission_id' },
    )
  }
}

export async function handleSyncProgress(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  try {
    checkEdgeRateLimit(req, 'sync-progress', 60, 60_000)

    const admin = getAdminClient()
    const user = await authenticateUser(admin, req)

    if (req.method === 'GET') {
      const { state, recentTurns } = await fetchFullCloudState(admin, user.id)
      return jsonResponse(req, 200, { ok: true, userId: user.id, state, recentTurns })
    }

    if (req.method !== 'POST') {
      throw new EdgeAppError(405, 'BAD_REQUEST', 'Method not allowed. Use GET or POST.', false)
    }

    const body = await parseJsonBody(req)
    const action = typeof body.action === 'string' ? body.action : 'pull'
    const current = await fetchFullCloudState(admin, user.id)

    if (action === 'pull') {
      return jsonResponse(req, 200, {
        ok: true,
        userId: user.id,
        state: current.state,
        recentTurns: current.recentTurns,
      })
    }

    if (action === 'migrate_guest' && body.guestState && typeof body.guestState === 'object') {
      const { merged, newlyEarnedFromGuestMissions } = mergeGuestAndCloudState(
        current.state,
        body.guestState as CloudPlayerState,
        current.rewardedMissionIds,
      )
      await persistMergedState(admin, user.id, merged, newlyEarnedFromGuestMissions.missionIds, true)
      return jsonResponse(req, 200, {
        ok: true,
        migrated: true,
        newlyGrantedMissions: newlyEarnedFromGuestMissions.missionIds,
        state: merged,
      })
    }

    if (action === 'record_turn') {
      const clientTurnId = typeof body.clientTurnId === 'string' ? body.clientTurnId.trim() : ''
      if (!clientTurnId) {
        throw new EdgeAppError(400, 'BAD_REQUEST', 'clientTurnId is required for idempotent turn logging.', false)
      }

      const { data: existingTurn } = await admin
        .from('conversation_history')
        .select('id')
        .eq('user_id', user.id)
        .eq('client_turn_id', clientTurnId)
        .maybeSingle()

      const passed = Boolean(body.passed)
      const score = Math.max(0, Math.min(100, Math.round(Number(body.score) || 0)))
      const missionId = typeof body.missionId === 'string' ? body.missionId : undefined
      const xpGrant = existingTurn
        ? 0
        : clampTurnXpAward(missionId, Number(body.xpDelta) || 0, passed)

      if (!existingTurn) {
        await admin.from('conversation_history').insert({
          user_id: user.id,
          client_turn_id: clientTurnId,
          npc_id: typeof body.npcId === 'string' ? body.npcId : 'npc',
          npc_name: typeof body.npcName === 'string' ? body.npcName : 'Local',
          mission_id: missionId ?? null,
          step_index: Math.max(0, Math.round(Number(body.stepIndex) || 0)),
          npc_prompt: typeof body.npcLine === 'string' ? body.npcLine : '',
          user_transcript: typeof body.userText === 'string' ? body.userText : '',
          expected_response: typeof body.expectedText === 'string' ? body.expectedText : null,
          score,
          xp_awarded: xpGrant,
          passed,
          provider: typeof body.provider === 'string' ? body.provider : 'gemini',
          feedback: typeof body.feedback === 'string' ? body.feedback : '',
        })
      }

      const nextState = structuredClone(current.state)
      nextState.progress.xp += xpGrant
      const today = new Date().toISOString().slice(0, 10)
      if (!nextState.progress.achievements.includes('first-conversation')) {
        nextState.progress.achievements.push('first-conversation')
      }
      nextState.progress.dailyLog[today] = (nextState.progress.dailyLog[today] ?? 0) + xpGrant

      await persistMergedState(admin, user.id, nextState)
      return jsonResponse(req, 200, { ok: true, xpGranted: xpGrant, deduplicated: Boolean(existingTurn), state: nextState })
    }

    if (action === 'complete_mission') {
      const missionId = typeof body.missionId === 'string' ? body.missionId : ''
      const bestScore = Math.max(0, Math.min(100, Math.round(Number(body.score) || 85)))
      const grant = computeAuthoritativeMissionGrant({
        alreadyRewardedMissionIds: current.rewardedMissionIds,
        requestedMissionId: missionId,
        passed: bestScore >= 60,
      })

      const nextState = structuredClone(current.state)
      if (grant.newlyCompleted) {
        nextState.progress.xp += grant.grantXp
        nextState.progress.coins += grant.grantCoins
        if (!nextState.progress.completedMissions.includes(missionId)) {
          nextState.progress.completedMissions.push(missionId)
        }
        if (!nextState.progress.achievements.includes('first-mission') && ['auto', 'tea', 'market', 'bus'].includes(missionId)) {
          nextState.progress.achievements.push('first-mission')
        }
        if (['auto', 'tea', 'market', 'bus'].every((id) => nextState.progress.completedMissions.includes(id))) {
          if (!nextState.progress.achievements.includes('local-legend')) {
            nextState.progress.achievements.push('local-legend')
          }
        }
        await persistMergedState(admin, user.id, nextState, [missionId])
      }

      return jsonResponse(req, 200, {
        ok: true,
        newlyGranted: grant.newlyCompleted,
        xpGranted: grant.grantXp,
        coinsGranted: grant.grantCoins,
        state: nextState,
      })
    }

    if (action === 'buy_item') {
      const itemId = typeof body.itemId === 'string' ? body.itemId : ''
      const check = validateShopPurchase({
        itemId,
        currentCoins: current.state.progress.coins,
        ownedItems: new Set(current.state.progress.owned),
      })
      if (!check.ok) {
        return jsonResponse(req, 400, { ok: false, error: check.reason, code: 'BAD_REQUEST', retryable: false })
      }
      const nextState = structuredClone(current.state)
      nextState.progress.coins = check.newCoins
      const item = AUTHORITATIVE_SHOP_ITEMS[itemId]
      if (item.kind === 'hint') {
        nextState.progress.hintTokens += 3
      } else {
        if (!nextState.progress.owned.includes(itemId)) nextState.progress.owned.push(itemId)
        if (item.kind === 'outfit') nextState.progress.outfit = itemId
        if (item.kind === 'minu') nextState.progress.minuScarf = itemId
      }
      await persistMergedState(admin, user.id, nextState)
      return jsonResponse(req, 200, { ok: true, state: nextState })
    }

    if (action === 'sync_snapshot' && body.snapshot && typeof body.snapshot === 'object') {
      const { merged, newlyEarnedFromGuestMissions } = mergeGuestAndCloudState(
        current.state,
        body.snapshot as CloudPlayerState,
        current.rewardedMissionIds,
      )
      await persistMergedState(admin, user.id, merged, newlyEarnedFromGuestMissions.missionIds)
      return jsonResponse(req, 200, { ok: true, state: merged })
    }

    throw new EdgeAppError(400, 'BAD_REQUEST', `Unsupported sync action "${action}".`, false)
  } catch (err) {
    return errorResponse(req, err)
  }
}

const denoRuntime = (globalThis as { Deno?: { serve?: (h: (req: Request) => Promise<Response>) => void } }).Deno
if (typeof denoRuntime?.serve === 'function') {
  denoRuntime.serve(handleSyncProgress)
}
