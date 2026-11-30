import { API_BASE, getActiveAccessToken, getEdgeHeaders, isSupabaseClientConfigured } from '../config'
import type { Profile, Progress, Settings } from '@/store/game'

export interface SyncablePlayerState {
  profile: Profile
  settings: Settings
  progress: Progress
}

type ApplyCloudStateFn = (cloud: Partial<SyncablePlayerState>) => void
type ReadLocalStateFn = () => SyncablePlayerState

let readLocalState: ReadLocalStateFn | null = null
let applyCloudState: ApplyCloudStateFn | null = null
let snapshotTimer: ReturnType<typeof setTimeout> | null = null

export function registerGameStoreSyncBridge(reader: ReadLocalStateFn, applier: ApplyCloudStateFn): void {
  readLocalState = reader
  applyCloudState = applier
}

function canSyncCloud(): boolean {
  return isSupabaseClientConfigured() && Boolean(getActiveAccessToken())
}

async function postSync(payload: Record<string, unknown>): Promise<{ ok?: boolean; state?: SyncablePlayerState } | null> {
  if (!canSyncCloud()) return null
  try {
    const res = await fetch(`${API_BASE}/sync-progress`, {
      method: 'POST',
      headers: getEdgeHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    })
    if (!res.ok) return null
    return (await res.json()) as { ok?: boolean; state?: SyncablePlayerState }
  } catch {
    return null
  }
}

/**
 * Conflict-safe migration invoked when a guest learner signs in or restores a session.
 * Merges local `minda-save-v1` progress with Supabase PostgreSQL without double-awarding
 * already completed missions.
 */
export async function reconcileCloudProgress(): Promise<{ ok: boolean; migrated: boolean }> {
  if (!canSyncCloud() || !readLocalState || !applyCloudState) {
    return { ok: false, migrated: false }
  }
  const guestState = readLocalState()
  const res = await postSync({
    action: 'migrate_guest',
    guestState,
  })
  if (res?.ok && res.state) {
    applyCloudState(res.state)
    return { ok: true, migrated: true }
  }
  return { ok: false, migrated: false }
}

export async function syncTurnEventToCloud(entry: {
  npcId?: string
  npcName?: string
  missionId: string
  stepIndex?: number
  npcLine: string
  said: string
  score: number
  passed?: boolean
  xpDelta?: number
}): Promise<void> {
  if (!canSyncCloud()) return
  const clientTurnId = `${entry.npcId ?? 'npc'}:${entry.missionId}:${entry.stepIndex ?? 0}:${entry.said.slice(0, 48)}:${Math.floor(Date.now() / 1000)}`
  await postSync({
    action: 'record_turn',
    clientTurnId,
    npcId: entry.npcId ?? 'npc',
    npcName: entry.npcName ?? 'Local',
    missionId: entry.missionId,
    stepIndex: entry.stepIndex ?? 0,
    npcLine: entry.npcLine,
    userText: entry.said,
    score: entry.score,
    passed: entry.passed ?? entry.score >= 60,
    xpDelta: entry.xpDelta ?? 0,
  })
}

export async function syncMissionCompletionToCloud(missionId: string, score: number): Promise<void> {
  if (!canSyncCloud()) return
  const res = await postSync({
    action: 'complete_mission',
    missionId,
    score,
  })
  if (res?.ok && res.state && applyCloudState) {
    applyCloudState(res.state)
  }
}

export async function syncShopPurchaseToCloud(itemId: string): Promise<void> {
  if (!canSyncCloud()) return
  const res = await postSync({
    action: 'buy_item',
    itemId,
  })
  if (res?.ok && res.state && applyCloudState) {
    applyCloudState(res.state)
  }
}

export function scheduleSnapshotSync(): void {
  if (!canSyncCloud() || !readLocalState) return
  if (snapshotTimer) clearTimeout(snapshotTimer)
  snapshotTimer = setTimeout(() => {
    snapshotTimer = null
    if (!canSyncCloud() || !readLocalState) return
    void postSync({
      action: 'sync_snapshot',
      snapshot: readLocalState(),
    })
  }, 1800)
}
