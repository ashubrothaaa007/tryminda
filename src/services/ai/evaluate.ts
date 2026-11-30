import type { Concept } from '@/data/missions'
import { API_BASE, getEdgeHeaders } from '../config'

export interface Feedback {
  score: number
  semanticScore?: number
  grammarScore?: number
  passed: boolean
  transcript: string
  meaning: string
  matched: Concept[]
  missing: Concept[]
  grammar: string
  context: string
  pronunciation: string | null
  improved: string
  improvedRoman: string
  minuLine: string
  suggestedHint?: string
  engine: 'gemini' | 'on-device'
  npcReply?: string
  npcReplyRoman?: string
  translatedReply?: string
  currentObjectiveCompleted?: boolean
  expectsPlayerResponse?: boolean
  conversationCompleted?: boolean
  missionCompletionRecommended?: boolean
  nextObjectiveId?: string
  audio?: string
  audioMimeType?: string
  suggestedXP?: number
  fallbackUsed?: boolean
  providerStatus?: {
    stt: string
    llm: string
    tts: string
  }
}

export interface EvalInput {
  transcript: string
  confidence: number | null
  source: 'speech' | 'typed'
  expected: { text: string; roman: string; intent: string }
  concepts: Concept[]
  grammar: string
  context: string
  npcLine?: string
  npcId?: string
  npcName?: string
  npcRole?: string
  location?: string
  missionId?: string
  missionTitle?: string
  missionObjective?: string
  targetLanguage?: string
  targetLangTag?: string
  proficiency?: 'beginner' | 'basic' | 'intermediate' | 'advanced'
  history?: { role: 'npc' | 'player'; text: string }[]
}

const CHILLU: Record<string, string> = { 'ൽ': 'ല്', 'ൻ': 'ന്', 'ർ': 'ര്', 'ൾ': 'ള്', 'ൺ': 'ണ്', 'ൿ': 'ക്' }

export function normalize(s: string) {
  return s
    .normalize('NFC')
    .replace(/[\u200c\u200d]/g, '')
    .replace(/[ൽൻർൾൺൿ]/g, (c) => CHILLU[c])
    .toLowerCase()
    .replace(/[.,!?;:'"“”‘’()₹-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function lev(a: string, b: string) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return dp[a.length][b.length]
}

const isMalayalam = (s: string) => /[\u0D00-\u0D7F]/.test(s)

function conceptMatched(concept: Concept, text: string, tokens: string[]) {
  return concept.variants.some((raw) => {
    const v = normalize(raw)
    if (!v) return false
    if (isMalayalam(v)) {
      if (text.includes(v)) return true
      return (
        v.length >= 4 &&
        tokens.some((t) => isMalayalam(t) && (t.includes(v.slice(0, -1)) || lev(t.slice(0, v.length), v) <= 1))
      )
    }
    if (/^\d+$/.test(v)) return tokens.includes(v)
    if (text.includes(v) && v.length >= 3) return true
    const tol = v.length <= 4 ? 0 : v.length <= 7 ? 1 : 2
    return tokens.some(
      (t) =>
        t === v ||
        (tol > 0 && Math.abs(t.length - v.length) <= tol + 1 && lev(t, v) <= tol) ||
        (v.length >= 5 && t.startsWith(v.slice(0, v.length - 1))),
    )
  })
}

/** On-device evaluator: semantic concept matching, not exact-sentence matching. */
export function evaluateLocally(input: EvalInput): Feedback {
  const text = normalize(input.transcript)
  const tokens = text.split(' ').filter(Boolean)
  const matched: Concept[] = []
  const missing: Concept[] = []
  for (const c of input.concepts) (conceptMatched(c, text, tokens) ? matched : missing).push(c)
  const req = input.concepts.filter((c) => c.required)
  const reqHit = req.filter((c) => matched.includes(c)).length
  const opt = input.concepts.filter((c) => !c.required)
  const optHit = opt.filter((c) => matched.includes(c)).length
  const reqRatio = req.length ? reqHit / req.length : 1
  const optRatio = opt.length ? optHit / opt.length : 1
  const script = isMalayalam(input.transcript)
  const englishOnly = !script && tokens.length > 0 && matched.length === 0

  let score = Math.round(30 + reqRatio * 50 + optRatio * 14 + (script ? 6 : 0))
  if (reqHit === 0) score = Math.min(score, tokens.length ? 35 : 0)
  if (input.source === 'speech' && input.confidence && input.confidence < 0.6) score -= 4
  score = Math.max(0, Math.min(100, score))
  const passed = tokens.length > 0 && reqRatio === 1

  const meaning = passed
    ? `“${input.expected.intent}”${optRatio < 1 ? ' (in a shorter form)' : ''}`
    : matched.length
      ? `You got across: ${matched.map((c) => c.label).join(', ')}, but the key idea is missing.`
      : englishOnly
        ? 'That sounded like English. Try the Malayalam phrase. Listen first, then repeat.'
        : 'I couldn’t match that to this situation yet.'

  let pronunciation: string | null = null
  if (input.source === 'speech' && input.confidence !== null && input.confidence > 0) {
    const pct = Math.round(input.confidence * 100)
    pronunciation =
      pct >= 85
        ? `Language match confidence: ${pct}% (not an acoustic pronunciation score).`
        : `Recognised at ${pct}% language probability. Try listening slowly and matching the cadence.`
  }

  const minuLine =
    score >= 90
      ? 'Brilliant! That sounded completely natural.'
      : passed
        ? 'Great job! You got your message across clearly.'
        : score >= 50
          ? 'So close! Add the missing word and you’ve got it.'
          : 'No worries, that’s how everyone learns. Listen once more and try again!'

  return {
    score,
    semanticScore: score,
    grammarScore: passed ? Math.max(70, score - 5) : score,
    passed,
    transcript: input.transcript,
    meaning,
    matched,
    missing,
    grammar: input.grammar,
    context: passed ? input.context : 'The other person needs the missing information to respond.',
    pronunciation,
    improved: input.expected.text,
    improvedRoman: input.expected.roman,
    minuLine,
    suggestedHint: `Try: ${input.expected.text} (${input.expected.roman})`,
    engine: 'on-device',
    fallbackUsed: true,
  }
}

function mapConceptLabels(
  all: Concept[],
  matchedLabels?: string[],
  fallback?: Feedback,
): { matched: Concept[]; missing: Concept[] } {
  if (!matchedLabels) {
    return {
      matched: fallback?.matched ?? [],
      missing: fallback?.missing ?? all,
    }
  }
  const set = new Set(matchedLabels)
  const matched = all.filter((c) => set.has(c.label))
  const missing = all.filter((c) => !set.has(c.label))
  return { matched, missing }
}

/** Evaluates a sentence via `/api/evaluate` (Gemini) with automatic on-device fallback. */
export async function evaluate(input: EvalInput, signal?: AbortSignal): Promise<Feedback> {
  const local = evaluateLocally(input)
  try {
    const res = await fetch(`${API_BASE}/evaluate`, {
      method: 'POST',
      headers: getEdgeHeaders({ 'Content-Type': 'application/json' }),
      signal,
      body: JSON.stringify({
        transcript: input.transcript,
        source: input.source,
        confidence: input.confidence,
        expected: input.expected,
        concepts: input.concepts.map((c) => ({
          label: c.label,
          target: c.target,
          variants: c.variants,
          required: c.required,
        })),
        grammar: input.grammar,
        context: input.context,
        npcLine: input.npcLine,
        npcId: input.npcId,
        npcName: input.npcName,
        npcRole: input.npcRole,
        location: input.location,
        missionId: input.missionId,
        missionTitle: input.missionTitle,
        missionObjective: input.missionObjective,
        targetLanguage: input.targetLanguage ?? 'Malayalam',
        targetLangTag: input.targetLangTag ?? 'ml-IN',
        proficiency: input.proficiency ?? 'beginner',
        history: input.history ?? [],
      }),
    })
    if (!res.ok) throw new Error(`evaluate ${res.status}`)
    const remote = (await res.json()) as {
      score: number
      semanticScore?: number
      grammarScore?: number
      passed: boolean
      transcript: string
      meaning: string
      matchedLabels?: string[]
      grammar: string
      context: string
      improved: string
      improvedRoman: string
      minuLine: string
      suggestedHint?: string
      npcReply?: string
      npcReplyRoman?: string
      translatedReply?: string
      suggestedXP?: number
      engine: 'gemini' | 'on-device'
      fallbackUsed?: boolean
      providerStatus?: Feedback['providerStatus']
    }
    const { matched, missing } = mapConceptLabels(input.concepts, remote.matchedLabels, local)
    return {
      ...local,
      score: remote.score,
      semanticScore: remote.semanticScore ?? remote.score,
      grammarScore: remote.grammarScore ?? remote.score,
      passed: remote.passed,
      transcript: remote.transcript || local.transcript,
      meaning: remote.meaning || local.meaning,
      matched,
      missing,
      grammar: remote.grammar || local.grammar,
      context: remote.context || local.context,
      improved: remote.improved || local.improved,
      improvedRoman: remote.improvedRoman || local.improvedRoman,
      minuLine: remote.minuLine || local.minuLine,
      suggestedHint: remote.suggestedHint || local.suggestedHint,
      npcReply: remote.npcReply,
      npcReplyRoman: remote.npcReplyRoman,
      translatedReply: remote.translatedReply,
      suggestedXP: remote.suggestedXP,
      engine: remote.engine,
      fallbackUsed: Boolean(remote.fallbackUsed),
      providerStatus: remote.providerStatus,
    }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    console.warn('[MINDA] Remote evaluation unavailable, using on-device evaluator', e)
    return local
  }
}

export interface ConversationObjectiveStatus {
  id: string
  intent: string
  completed: boolean
}

export interface ConversationTurnInput {
  mode?: 'npc' | 'minu-hint'
  transcript?: string
  source?: 'speech' | 'typed'
  confidence?: number | null
  audioBlob?: Blob
  audioMimeType?: string
  durationSeconds?: number
  keyterms?: string[]
  missionId: string
  missionTitle: string
  missionObjective: string
  currentObjectiveId?: string
  objectives?: ConversationObjectiveStatus[]
  turnIndex: number
  totalTurns: number
  npcId: string
  npcName: string
  npcRole: string
  npcGender?: 'm' | 'f'
  location: string
  npcLine: string
  nextNpcLineHint?: { text: string; roman: string; meaning: string }
  targetLanguage: string
  targetLangTag: string
  proficiency: 'beginner' | 'basic' | 'intermediate' | 'advanced'
  expected: { text: string; roman: string; intent: string }
  concepts: Concept[]
  grammar: string
  context: string
  history: { role: 'npc' | 'player'; text: string }[]
  includeAudio?: boolean
  pace?: number
}

/**
 * Orchestrates a conversational turn against `/api/voice-turn` (when audioBlob is supplied)
 * or `/api/conversation` (for typed / browser-STT / Minu hint requests), with full local fallback.
 */
export async function runConversationTurn(
  input: ConversationTurnInput,
  signal?: AbortSignal,
): Promise<Feedback> {
  const payload = {
    mode: input.mode ?? 'npc',
    missionId: input.missionId,
    missionTitle: input.missionTitle,
    missionObjective: input.missionObjective,
    currentObjectiveId: input.currentObjectiveId,
    objectives: input.objectives ?? [],
    turnIndex: input.turnIndex,
    totalTurns: input.totalTurns,
    npcId: input.npcId,
    npcName: input.npcName,
    npcRole: input.npcRole,
    npcGender: input.npcGender,
    location: input.location,
    npcLine: input.npcLine,
    nextNpcLineHint: input.nextNpcLineHint?.text,
    targetLanguage: input.targetLanguage,
    targetLangTag: input.targetLangTag,
    proficiency: input.proficiency,
    expected: input.expected,
    concepts: input.concepts.map((c) => ({
      label: c.label,
      target: c.target,
      variants: c.variants,
      required: c.required,
    })),
    grammar: input.grammar,
    context: input.context,
    history: input.history.slice(-8),
    includeAudio: input.includeAudio ?? true,
    pace: input.pace,
  }

  try {
    let res: Response
    if (input.audioBlob) {
      const form = new FormData()
      form.append('file', input.audioBlob, 'speech.webm')
      form.append(
        'payload',
        JSON.stringify({
          ...payload,
          lang: input.targetLangTag,
          durationSeconds: input.durationSeconds,
          keyterms: input.keyterms,
        }),
      )
      res = await fetch(`${API_BASE}/voice-turn`, {
        method: 'POST',
        headers: getEdgeHeaders(),
        body: form,
        signal,
      })
    } else {
      res = await fetch(`${API_BASE}/conversation`, {
        method: 'POST',
        headers: getEdgeHeaders({ 'Content-Type': 'application/json' }),
        signal,
        body: JSON.stringify({
          ...payload,
          transcript: input.transcript ?? '',
          source: input.source ?? 'typed',
          confidence: input.confidence ?? null,
        }),
      })
    }

    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as { error?: string }
      throw new Error(errJson.error || `conversation ${res.status}`)
    }

    const data = (await res.json()) as {
      transcript: string
      npcReply: string
      npcReplyRoman: string
      translatedReply: string
      correctedSentence: string
      correctedSentenceRoman: string
      meaning: string
      grammarFeedback: string
      contextFeedback: string
      minuLine: string
      suggestedHint?: string
      matchedConcepts: string[]
      semanticScore?: number
      grammarScore?: number
      score: number
      isCorrect: boolean
      currentObjectiveCompleted?: boolean
      expectsPlayerResponse?: boolean
      conversationCompleted?: boolean
      missionCompletionRecommended: boolean
      nextObjectiveId?: string
      suggestedXP: number
      audio: string
      audioMimeType: string
      fallbackUsed: boolean
      providerStatus: Feedback['providerStatus']
    }

    const local = evaluateLocally({
      transcript: data.transcript || input.transcript || '',
      confidence: input.confidence ?? null,
      source: input.audioBlob ? 'speech' : input.source ?? 'typed',
      expected: input.expected,
      concepts: input.concepts,
      grammar: input.grammar,
      context: input.context,
      npcLine: input.npcLine,
    })

    const { matched, missing } = mapConceptLabels(input.concepts, data.matchedConcepts, local)
    const engine: 'gemini' | 'on-device' =
      data.providerStatus?.llm === 'gemini' ? 'gemini' : 'on-device'

    return {
      score: data.score,
      semanticScore: data.semanticScore ?? data.score,
      grammarScore: data.grammarScore ?? data.score,
      passed: data.isCorrect,
      transcript: data.transcript || local.transcript,
      meaning: data.meaning || local.meaning,
      matched,
      missing,
      grammar: data.grammarFeedback || local.grammar,
      context: data.contextFeedback || local.context,
      pronunciation: input.audioBlob
        ? 'Transcribed via Sarvam Saaras v4. Evaluation checks semantic meaning and phrasing (not phoneme scoring).'
        : local.pronunciation,
      improved: data.correctedSentence || local.improved,
      improvedRoman: data.correctedSentenceRoman || local.improvedRoman,
      minuLine: data.minuLine || local.minuLine,
      suggestedHint: data.suggestedHint || local.suggestedHint,
      engine,
      npcReply: data.npcReply || (data.currentObjectiveCompleted ? input.nextNpcLineHint?.text : undefined),
      npcReplyRoman: data.npcReplyRoman || (data.currentObjectiveCompleted ? input.nextNpcLineHint?.roman ?? '' : ''),
      translatedReply: data.translatedReply || (data.currentObjectiveCompleted ? input.nextNpcLineHint?.meaning ?? '' : ''),
      currentObjectiveCompleted: data.currentObjectiveCompleted ?? data.isCorrect,
      expectsPlayerResponse: data.expectsPlayerResponse ?? true,
      conversationCompleted: data.conversationCompleted ?? data.missionCompletionRecommended,
      missionCompletionRecommended: data.missionCompletionRecommended,
      nextObjectiveId: data.nextObjectiveId ?? '',
      audio: data.audio,
      audioMimeType: data.audioMimeType,
      suggestedXP: data.suggestedXP,
      fallbackUsed: data.fallbackUsed,
      providerStatus: data.providerStatus,
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err
    console.warn('[MINDA] Conversation API failed, falling back locally', err)
    const local = evaluateLocally({
      transcript: input.transcript ?? '',
      confidence: input.confidence ?? null,
      source: input.audioBlob ? 'speech' : input.source ?? 'typed',
      expected: input.expected,
      concepts: input.concepts,
      grammar: input.grammar,
      context: input.context,
      npcLine: input.npcLine,
    })
    const hasMoreTurns = input.turnIndex + 1 < input.totalTurns
    const conversationCompleted = local.passed && !hasMoreTurns
    const nextHint = local.passed ? input.nextNpcLineHint : undefined
    return {
      ...local,
      npcReply: nextHint?.text ?? (local.passed ? undefined : input.npcLine),
      npcReplyRoman: nextHint?.roman ?? '',
      translatedReply: nextHint?.meaning ?? '',
      currentObjectiveCompleted: local.passed,
      expectsPlayerResponse: !conversationCompleted,
      conversationCompleted,
      missionCompletionRecommended: conversationCompleted,
      nextObjectiveId: local.passed && hasMoreTurns ? `turn-${input.turnIndex + 1}` : '',
    }
  }
}
