import { MISSION_MAX_TURN_XP } from './mission-validator.ts'

export interface MissionRewardRule {
  id: string
  xp: number
  coins: number
  kind: 'story' | 'chat'
}

export const AUTHORITATIVE_MISSION_REWARDS: Record<string, MissionRewardRule> = {
  auto: { id: 'auto', xp: 120, coins: 50, kind: 'story' },
  tea: { id: 'tea', xp: 120, coins: 50, kind: 'story' },
  market: { id: 'market', xp: 140, coins: 50, kind: 'story' },
  bus: { id: 'bus', xp: 160, coins: 50, kind: 'story' },
  'chat-station': { id: 'chat-station', xp: 20, coins: 10, kind: 'chat' },
  'chat-restaurant': { id: 'chat-restaurant', xp: 20, coins: 10, kind: 'chat' },
  'chat-hospital': { id: 'chat-hospital', xp: 20, coins: 10, kind: 'chat' },
  'chat-home': { id: 'chat-home', xp: 20, coins: 10, kind: 'chat' },
}

export interface ShopPriceRule {
  id: string
  price: number
  kind: 'hint' | 'outfit' | 'minu'
}

export const AUTHORITATIVE_SHOP_ITEMS: Record<string, ShopPriceRule> = {
  'hint-pack': { id: 'hint-pack', price: 40, kind: 'hint' },
  'outfit-lime': { id: 'outfit-lime', price: 60, kind: 'outfit' },
  'outfit-sunset': { id: 'outfit-sunset', price: 60, kind: 'outfit' },
  'outfit-royal': { id: 'outfit-royal', price: 80, kind: 'outfit' },
  'minu-scarf-yellow': { id: 'minu-scarf-yellow', price: 50, kind: 'minu' },
  'minu-scarf-coral': { id: 'minu-scarf-coral', price: 50, kind: 'minu' },
  'minu-scarf-kasavu': { id: 'minu-scarf-kasavu', price: 120, kind: 'minu' },
}

export const KNOWN_ACHIEVEMENTS = new Set([
  'first-conversation',
  'first-mission',
  'streak-7',
  'confident-speaker',
  'city-explorer',
  'local-legend',
])

export const KNOWN_LOCATIONS = new Set([
  'autostand',
  'teashop',
  'market',
  'busstand',
  'station',
  'restaurant',
  'hospital',
  'residential',
])

export interface CloudPlayerState {
  profile: {
    name: string
    nativeLang: string
    targetLang: string
    difficulty: string
    regionId: string
    onboarded: boolean
  }
  settings: {
    volume: number
    voiceRate: number
    mouseSensitivity: number
    graphics: 'low' | 'medium' | 'high'
    timeMode: 'auto' | 'day' | 'dusk' | 'night'
    mode: 'beginner' | 'guided' | 'immersive'
    showTranslation: boolean
    showRomanization: boolean
  }
  progress: {
    xp: number
    coins: number
    streak: number
    bestStreak: number
    lastActiveDate: string | null
    completedMissions: string[]
    unitProgress: Record<string, Record<string, number>>
    achievements: string[]
    visited: string[]
    learnedWords: string[]
    vocabulary: Record<string, unknown>
    scores: { date: string; score: number }[]
    dailyLog: Record<string, number>
    conversationPathDay: number
    conversationPathDate: string
    conversationPathCount: number
    conversationPathLastCompletedDate: string | null
    completedConversationDays: number[]
    hintTokens: number
    owned: string[]
    outfit: string | null
    minuScarf: string | null
    trackedMissionId: string | null
    daily: { date: string; done: string[] }
  }
}

/**
 * Validates and bounds client-submitted turn/activity/mission events against
 * existing server state so compromised clients cannot inflate XP, coins, or
 * claim duplicate mission rewards.
 */
export function computeAuthoritativeMissionGrant(opts: {
  alreadyRewardedMissionIds: Set<string>
  requestedMissionId: string
  passed: boolean
}): { grantXp: number; grantCoins: number; newlyCompleted: boolean } {
  const rule = AUTHORITATIVE_MISSION_REWARDS[opts.requestedMissionId]
  if (!rule || !opts.passed) {
    return { grantXp: 0, grantCoins: 0, newlyCompleted: false }
  }
  if (opts.alreadyRewardedMissionIds.has(rule.id)) {
    return { grantXp: 0, grantCoins: 0, newlyCompleted: false }
  }
  return {
    grantXp: rule.xp,
    grantCoins: rule.coins,
    newlyCompleted: true,
  }
}

export function clampTurnXpAward(missionId: string | undefined, requestedXp: number, passed: boolean): number {
  if (!passed || requestedXp <= 0) return 0
  const cap = MISSION_MAX_TURN_XP[missionId ?? ''] ?? 35
  return Math.max(0, Math.min(cap, Math.round(requestedXp)))
}

export function validateShopPurchase(opts: {
  itemId: string
  currentCoins: number
  ownedItems: Set<string>
}): { ok: boolean; newCoins: number; reason?: string } {
  const item = AUTHORITATIVE_SHOP_ITEMS[opts.itemId]
  if (!item) {
    return { ok: false, newCoins: opts.currentCoins, reason: 'Unknown shop item.' }
  }
  if (item.kind !== 'hint' && opts.ownedItems.has(item.id)) {
    return { ok: false, newCoins: opts.currentCoins, reason: 'Item already owned.' }
  }
  if (opts.currentCoins < item.price) {
    return { ok: false, newCoins: opts.currentCoins, reason: 'Insufficient coins.' }
  }
  return { ok: true, newCoins: opts.currentCoins - item.price }
}

/**
 * Conflict-safe migration when a Guest learner signs into an authenticated account:
 * preserves the union of completed missions (with single server-side reward calculation
 * when the cloud profile is new/empty), visited places, learned words, achievements,
 * owned cosmetics, and highest streaks without dropping existing cloud progress.
 */
export function mergeGuestAndCloudState(
  cloud: CloudPlayerState,
  guest: CloudPlayerState,
  alreadyRewardedMissions: Set<string>,
): { merged: CloudPlayerState; newlyEarnedFromGuestMissions: { xp: number; coins: number; missionIds: string[] } } {
  const unionMissionIds = Array.from(
    new Set([...cloud.progress.completedMissions, ...guest.progress.completedMissions]),
  ).filter((id) => Boolean(AUTHORITATIVE_MISSION_REWARDS[id]))

  let guestMissionBonusXp = 0
  let guestMissionBonusCoins = 0
  const newlyRewarded: string[] = []
  for (const id of unionMissionIds) {
    if (!alreadyRewardedMissions.has(id)) {
      guestMissionBonusXp += AUTHORITATIVE_MISSION_REWARDS[id].xp
      guestMissionBonusCoins += AUTHORITATIVE_MISSION_REWARDS[id].coins
      newlyRewarded.push(id)
    }
  }

  const unionVisited = Array.from(
    new Set([...cloud.progress.visited, ...guest.progress.visited]),
  ).filter((id) => KNOWN_LOCATIONS.has(id))

  const unionAchievements = Array.from(
    new Set([...cloud.progress.achievements, ...guest.progress.achievements]),
  ).filter((id) => KNOWN_ACHIEVEMENTS.has(id))

  const unionLearnedWords = Array.from(
    new Set([...cloud.progress.learnedWords, ...guest.progress.learnedWords]),
  ).slice(0, 500)

  const unionOwned = Array.from(
    new Set([...cloud.progress.owned, ...guest.progress.owned]),
  ).filter((id) => Boolean(AUTHORITATIVE_SHOP_ITEMS[id]))

  const mergedUnits: Record<string, Record<string, number>> = { ...cloud.progress.unitProgress }
  for (const [unitId, acts] of Object.entries(guest.progress.unitProgress ?? {})) {
    const existing = mergedUnits[unitId] ?? {}
    const next: Record<string, number> = { ...existing }
    for (const [act, score] of Object.entries(acts ?? {})) {
      const clamped = Math.max(0, Math.min(100, Math.round(Number(score) || 0)))
      next[act] = Math.max(next[act] ?? 0, clamped)
    }
    mergedUnits[unitId] = next
  }

  // Conservative XP/coin merge: preserve cloud balances and add bounded guest progression
  // only for previously unrecorded missions/practice up to an anti-inflation ceiling.
  const cloudIsPristine =
    cloud.progress.xp === 0 &&
    cloud.progress.completedMissions.length === 0 &&
    cloud.progress.learnedWords.length === 0

  const safeGuestPracticeXp = cloudIsPristine
    ? Math.max(0, Math.min(600, Math.round(guest.progress.xp) - guestMissionBonusXp))
    : 0

  const mergedXp = Math.max(cloud.progress.xp, cloud.progress.xp + guestMissionBonusXp + safeGuestPracticeXp)
  const mergedCoins = cloud.progress.coins + guestMissionBonusCoins

  const merged: CloudPlayerState = {
    profile: cloud.profile.onboarded ? cloud.profile : { ...cloud.profile, ...guest.profile },
    settings: cloud.profile.onboarded ? cloud.settings : guest.settings,
    progress: {
      ...cloud.progress,
      xp: mergedXp,
      coins: mergedCoins,
      streak: Math.max(cloud.progress.streak, guest.progress.streak),
      bestStreak: Math.max(cloud.progress.bestStreak, guest.progress.bestStreak),
      lastActiveDate: cloud.progress.lastActiveDate ?? guest.progress.lastActiveDate,
      completedMissions: unionMissionIds,
      unitProgress: mergedUnits,
      achievements: unionAchievements,
      visited: unionVisited,
      learnedWords: unionLearnedWords,
      vocabulary: { ...guest.progress.vocabulary, ...cloud.progress.vocabulary },
      scores: [...cloud.progress.scores, ...guest.progress.scores].slice(-40),
      dailyLog: { ...guest.progress.dailyLog, ...cloud.progress.dailyLog },
      conversationPathDay: Math.max(cloud.progress.conversationPathDay, guest.progress.conversationPathDay),
      conversationPathDate: cloud.progress.conversationPathDate || guest.progress.conversationPathDate,
      conversationPathCount: Math.max(cloud.progress.conversationPathCount, guest.progress.conversationPathCount),
      conversationPathLastCompletedDate:
        cloud.progress.conversationPathLastCompletedDate ?? guest.progress.conversationPathLastCompletedDate,
      completedConversationDays: Array.from(
        new Set([...cloud.progress.completedConversationDays, ...guest.progress.completedConversationDays]),
      ).sort((a, b) => a - b),
      hintTokens: Math.max(cloud.progress.hintTokens, guest.progress.hintTokens),
      owned: unionOwned,
      outfit: cloud.progress.outfit ?? guest.progress.outfit,
      minuScarf: cloud.progress.minuScarf ?? guest.progress.minuScarf,
      trackedMissionId: cloud.progress.trackedMissionId ?? guest.progress.trackedMissionId,
      daily:
        cloud.progress.daily.date >= guest.progress.daily.date
          ? cloud.progress.daily
          : guest.progress.daily,
    },
  }

  return {
    merged,
    newlyEarnedFromGuestMissions: {
      xp: guestMissionBonusXp,
      coins: guestMissionBonusCoins,
      missionIds: newlyRewarded,
    },
  }
}
