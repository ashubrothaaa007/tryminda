import type { ConceptInput, GeminiStructuredOutput, ObjectiveStatus } from './types.ts'

const CHILLU: Record<string, string> = {
  'ൽ': 'ല്',
  'ൻ': 'ന്',
  'ർ': 'ര്',
  'ൾ': 'ള്',
  'ൺ': 'ണ്',
  'ൿ': 'ക്',
}

export function normalizeText(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[\u200c\u200d]/g, '')
    .replace(/[ൽൻർൾൺൿ]/g, (c) => CHILLU[c] ?? c)
    .toLowerCase()
    .replace(/[.,!?;:'"“”‘’()₹-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function lev(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
  }
  return dp[a.length][b.length]
}

const isMalayalam = (s: string) => /[\u0D00-\u0D7F]/.test(s)

function matchConceptLocally(concept: ConceptInput, normalizedText: string, tokens: string[]): boolean {
  const candidates = concept.variants?.length ? concept.variants : [concept.target]
  return candidates.some((raw) => {
    const v = normalizeText(raw)
    if (!v) return false
    if (isMalayalam(v)) {
      if (normalizedText.includes(v)) return true
      return (
        v.length >= 4 &&
        tokens.some(
          (t) => isMalayalam(t) && (t.includes(v.slice(0, -1)) || lev(t.slice(0, v.length), v) <= 1),
        )
      )
    }
    if (/^\d+$/.test(v)) return tokens.includes(v)
    if (normalizedText.includes(v) && v.length >= 3) return true
    const tol = v.length <= 4 ? 0 : v.length <= 7 ? 1 : 2
    return tokens.some(
      (t) =>
        t === v ||
        (tol > 0 && Math.abs(t.length - v.length) <= tol + 1 && lev(t, v) <= tol) ||
        (v.length >= 5 && t.startsWith(v.slice(0, v.length - 1))),
    )
  })
}

export interface DeterministicConceptResult {
  matchedLabels: string[]
  missingLabels: string[]
  requiredHitRatio: number
  localScore: number
  localPassed: boolean
}

export function evaluateConceptsLocally(opts: {
  transcript: string
  concepts: ConceptInput[]
}): DeterministicConceptResult {
  const normalized = normalizeText(opts.transcript)
  const tokens = normalized.split(' ').filter(Boolean)

  const matchedLabels: string[] = []
  const missingLabels: string[] = []

  for (const c of opts.concepts) {
    if (matchConceptLocally(c, normalized, tokens)) {
      matchedLabels.push(c.label)
    } else {
      missingLabels.push(c.label)
    }
  }

  const required = opts.concepts.filter((c) => c.required)
  const reqHit = required.filter((c) => matchedLabels.includes(c.label)).length
  const optional = opts.concepts.filter((c) => !c.required)
  const optHit = optional.filter((c) => matchedLabels.includes(c.label)).length

  const reqRatio = required.length ? reqHit / required.length : 1
  const optRatio = optional.length ? optHit / optional.length : 1
  const hasScript = isMalayalam(opts.transcript)

  let localScore = Math.round(30 + reqRatio * 50 + optRatio * 14 + (hasScript ? 6 : 0))
  if (required.length > 0 && reqHit === 0) {
    localScore = Math.min(localScore, tokens.length ? 35 : 0)
  }
  localScore = Math.max(0, Math.min(100, localScore))

  return {
    matchedLabels,
    missingLabels,
    requiredHitRatio: reqRatio,
    localScore,
    localPassed: tokens.length > 0 && reqRatio === 1,
  }
}

export const MISSION_MAX_TURN_XP: Record<string, number> = {
  auto: 45,
  tea: 45,
  market: 50,
  bus: 55,
  'chat-station': 20,
  'chat-restaurant': 20,
  'chat-hospital': 20,
  'chat-home': 20,
}

export interface ValidatedTurnOutcome {
  semanticScore: number
  grammarScore: number
  score: number
  isCorrect: boolean
  currentObjectiveCompleted: boolean
  expectsPlayerResponse: boolean
  conversationCompleted: boolean
  missionCompletionRecommended: boolean
  nextObjectiveId: string
  matchedConcepts: string[]
  missingConcepts: string[]
  suggestedXP: number
}

export function validateTurnOutcome(opts: {
  transcript: string
  missionId?: string
  currentObjectiveId?: string
  objectives?: ObjectiveStatus[]
  turnIndex: number
  totalTurns: number
  concepts: ConceptInput[]
  gemini?: GeminiStructuredOutput
}): ValidatedTurnOutcome {
  const local = evaluateConceptsLocally({
    transcript: opts.transcript,
    concepts: opts.concepts,
  })

  const remainingObjectives = (opts.objectives ?? []).filter(
    (o) => !o.completed && o.id !== opts.currentObjectiveId,
  )
  const hasRemainingByTurns = opts.turnIndex + 1 < opts.totalTurns
  const hasRemainingObjectives = remainingObjectives.length > 0 || (opts.objectives?.length ? false : hasRemainingByTurns)
  const fallbackNextObjectiveId = remainingObjectives[0]?.id ?? (hasRemainingByTurns ? `turn-${opts.turnIndex + 1}` : '')
  const turnCap = MISSION_MAX_TURN_XP[opts.missionId ?? ''] ?? 30

  if (!opts.gemini) {
    const passed = local.localPassed
    const conversationCompleted = passed && !hasRemainingObjectives
    return {
      semanticScore: local.localScore,
      grammarScore: passed ? Math.max(70, local.localScore - 5) : local.localScore,
      score: local.localScore,
      isCorrect: passed,
      currentObjectiveCompleted: passed,
      expectsPlayerResponse: !conversationCompleted,
      conversationCompleted,
      missionCompletionRecommended: conversationCompleted,
      nextObjectiveId: passed ? fallbackNextObjectiveId : (opts.currentObjectiveId ?? ''),
      matchedConcepts: local.matchedLabels,
      missingConcepts: local.missingLabels,
      suggestedXP: passed ? Math.min(turnCap, Math.round((local.localScore / 100) * turnCap)) : 0,
    }
  }

  const knownLabels = new Set(opts.concepts.map((c) => c.label))
  const geminiMatched = opts.gemini.matchedConceptLabels.filter((l) => knownLabels.has(l))
  const mergedMatched = Array.from(new Set([...local.matchedLabels, ...geminiMatched]))
  const mergedMissing = opts.concepts
    .map((c) => c.label)
    .filter((label) => !mergedMatched.includes(label))

  const requiredMissing = opts.concepts.filter(
    (c) => c.required && !mergedMatched.includes(c.label),
  )

  let semanticScore = Math.round(opts.gemini.semanticScore)
  let grammarScore = Math.round(opts.gemini.grammarScore ?? opts.gemini.semanticScore)
  let isCorrect = Boolean(opts.gemini.isCorrect)

  if (normalizeText(opts.transcript).length === 0) {
    semanticScore = 0
    grammarScore = 0
    isCorrect = false
  } else if (requiredMissing.length > 0 && !isCorrect) {
    semanticScore = Math.min(semanticScore, 64)
  } else if (isCorrect && requiredMissing.length === 0) {
    semanticScore = Math.max(semanticScore, 72)
  }

  semanticScore = Math.max(0, Math.min(100, semanticScore))
  grammarScore = Math.max(0, Math.min(100, grammarScore))
  const score = Math.round(semanticScore * 0.7 + grammarScore * 0.3)

  const currentObjectiveCompleted =
    Boolean(isCorrect && (opts.gemini.currentObjectiveCompleted || requiredMissing.length === 0))

  let expectsPlayerResponse = true
  let conversationCompleted = false

  if (currentObjectiveCompleted && !hasRemainingObjectives) {
    expectsPlayerResponse = Boolean(opts.gemini.expectsPlayerResponse && !opts.gemini.conversationCompleted)
    conversationCompleted = !expectsPlayerResponse
  } else {
    expectsPlayerResponse = true
    conversationCompleted = false
  }

  const nextObjectiveId = currentObjectiveCompleted
    ? (remainingObjectives.some((r) => r.id === opts.gemini?.nextObjectiveId)
        ? opts.gemini!.nextObjectiveId
        : fallbackNextObjectiveId)
    : (opts.currentObjectiveId ?? '')

  const suggestedXP = currentObjectiveCompleted
    ? Math.max(5, Math.min(turnCap, Math.round((score / 100) * turnCap)))
    : 0

  return {
    semanticScore,
    grammarScore,
    score,
    isCorrect,
    currentObjectiveCompleted,
    expectsPlayerResponse,
    conversationCompleted,
    missionCompletionRecommended: conversationCompleted,
    nextObjectiveId,
    matchedConcepts: mergedMatched,
    missingConcepts: mergedMissing,
    suggestedXP,
  }
}
