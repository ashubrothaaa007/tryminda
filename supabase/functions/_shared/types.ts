import { EdgeAppError } from './errors.ts'
import type { ProficiencyLevel } from './voices.ts'

export interface ConceptInput {
  label: string
  target: string
  variants?: string[]
  required: boolean
}

export interface ExpectedReply {
  text: string
  roman: string
  intent: string
}

export interface HistoryTurn {
  role: 'npc' | 'player'
  text: string
}

export interface ObjectiveStatus {
  id: string
  intent: string
  completed: boolean
}

export interface SynthesizeRequest {
  text: string
  lang: string
  speaker?: string
  npcId?: string
  gender?: 'm' | 'f'
  pace?: number
  proficiency?: ProficiencyLevel
  slow?: boolean
  codec: 'mp3' | 'wav' | 'aac' | 'flac'
  format: 'binary' | 'json'
}

export interface EvaluateRequest {
  transcript: string
  source: 'speech' | 'typed'
  confidence?: number | null
  expected: ExpectedReply
  concepts: ConceptInput[]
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
  targetLanguage: string
  targetLangTag: string
  proficiency: ProficiencyLevel
  history: HistoryTurn[]
}

export interface ConversationRequest {
  transcript: string
  source: 'speech' | 'typed'
  confidence?: number | null
  mode: 'npc' | 'minu-hint'
  missionId?: string
  missionTitle?: string
  missionObjective?: string
  currentObjectiveId?: string
  objectives: ObjectiveStatus[]
  turnIndex: number
  totalTurns: number
  npcId: string
  npcName: string
  npcRole: string
  npcGender?: 'm' | 'f'
  location: string
  npcLine: string
  nextNpcLineHint?: string
  targetLanguage: string
  targetLangTag: string
  proficiency: ProficiencyLevel
  expected?: ExpectedReply
  concepts: ConceptInput[]
  grammar: string
  context: string
  history: HistoryTurn[]
  includeAudio: boolean
  pace?: number
}

export interface GeminiStructuredOutput {
  npcReply: string
  npcReplyRoman: string
  translatedReply: string
  correctedSentence: string
  correctedSentenceRoman: string
  meaning: string
  grammarFeedback: string
  contextFeedback: string
  minuTip: string
  suggestedHint: string
  matchedConceptLabels: string[]
  missingConceptLabels: string[]
  semanticScore: number
  grammarScore: number
  isCorrect: boolean
  currentObjectiveCompleted: boolean
  expectsPlayerResponse: boolean
  conversationCompleted: boolean
  missionCompletionRecommended: boolean
  nextObjectiveId: string
}

export interface ProviderStatus {
  stt: 'sarvam-saaras-v4' | 'browser' | 'typed' | 'unavailable' | 'skipped'
  llm: 'gemini' | 'local-fallback' | 'unavailable'
  tts: 'sarvam-bulbul-v4-flash' | 'cached-sarvam-tts' | 'browser-fallback' | 'skipped' | 'unavailable'
}

export interface UnifiedVoiceTurnResponse {
  transcript: string
  detectedLanguage: string
  npcReply: string
  npcReplyRoman: string
  translatedReply: string
  correctedSentence: string
  correctedSentenceRoman: string
  meaning: string
  feedback: string
  grammarFeedback: string
  contextFeedback: string
  minuLine: string
  suggestedHint: string
  matchedConcepts: string[]
  missingConcepts: string[]
  semanticScore: number
  grammarScore: number
  score: number
  isCorrect: boolean
  currentObjectiveCompleted: boolean
  expectsPlayerResponse: boolean
  conversationCompleted: boolean
  missionCompletionRecommended: boolean
  nextObjectiveId: string
  suggestedXP: number
  audio: string
  audioMimeType: string
  speaker: string
  providerStatus: ProviderStatus
  fallbackUsed: boolean
  latencyMs: {
    stt?: number
    llm?: number
    tts?: number
    total: number
  }
}

export function asRecord(val: unknown, errorMessage = 'Expected JSON object payload.'): Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new EdgeAppError(400, 'BAD_REQUEST', errorMessage, false)
  }
  return val as Record<string, unknown>
}

export async function parseJsonBody(req: Request): Promise<Record<string, unknown>> {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    throw new EdgeAppError(400, 'BAD_REQUEST', 'Invalid JSON request body.', false)
  }
  return asRecord(raw)
}

function asString(v: unknown, fallback = '', maxLen = 500): string {
  if (typeof v !== 'string') return fallback
  return v.trim().slice(0, maxLen)
}

function asNumber(v: unknown, fallback: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback
  return Math.max(min, Math.min(max, v))
}

function asProficiency(v: unknown): ProficiencyLevel {
  if (v === 'beginner' || v === 'basic' || v === 'intermediate' || v === 'advanced') return v
  return 'beginner'
}

function parseConcepts(raw: unknown): ConceptInput[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 12).flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const r = item as Record<string, unknown>
    const label = asString(r.label, '', 80)
    const target = asString(r.target, '', 120)
    if (!label || !target) return []
    const variants = Array.isArray(r.variants)
      ? r.variants.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 120)).slice(0, 30)
      : undefined
    return [{ label, target, variants, required: Boolean(r.required) }]
  })
}

function parseExpected(raw: unknown): ExpectedReply | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const text = asString(r.text, '', 300)
  const intent = asString(r.intent, '', 200)
  if (!text || !intent) return undefined
  return { text, roman: asString(r.roman, '', 300), intent }
}

function parseHistory(raw: unknown): HistoryTurn[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(-8).flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const r = item as Record<string, unknown>
    if (r.role !== 'npc' && r.role !== 'player') return []
    return [{ role: r.role, text: asString(r.text, '', 300) }]
  })
}

function parseObjectives(raw: unknown): ObjectiveStatus[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 10).flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const r = item as Record<string, unknown>
    const id = asString(r.id, '', 60)
    const intent = asString(r.intent, '', 200)
    if (!id || !intent) return []
    return [{ id, intent, completed: Boolean(r.completed) }]
  })
}

export function validateSynthesizeRequest(raw: Record<string, unknown>): SynthesizeRequest {
  const text = asString(raw.text, '', 500)
  if (!text) throw new EdgeAppError(400, 'BAD_REQUEST', 'Text to synthesize is required.', false)
  const codec = raw.codec === 'wav' || raw.codec === 'aac' || raw.codec === 'flac' ? raw.codec : 'mp3'
  const format = raw.format === 'json' ? 'json' : 'binary'
  return {
    text,
    lang: asString(raw.lang, 'ml-IN', 16) || 'ml-IN',
    speaker: typeof raw.speaker === 'string' ? raw.speaker.trim().slice(0, 64) : undefined,
    npcId: typeof raw.npcId === 'string' ? raw.npcId.trim().slice(0, 40) : undefined,
    gender: raw.gender === 'm' || raw.gender === 'f' ? raw.gender : undefined,
    pace: typeof raw.pace === 'number' ? asNumber(raw.pace, 0.9, 0.4, 2.0) : undefined,
    proficiency: raw.proficiency ? asProficiency(raw.proficiency) : undefined,
    slow: Boolean(raw.slow),
    codec,
    format,
  }
}

export function validateEvaluateRequest(raw: Record<string, unknown>): EvaluateRequest {
  const transcript = asString(raw.transcript, '', 500)
  if (!transcript) throw new EdgeAppError(400, 'BAD_REQUEST', 'Transcript is required.', false)
  const expected = parseExpected(raw.expected)
  if (!expected) throw new EdgeAppError(400, 'BAD_REQUEST', 'Expected reply context is required.', false)

  return {
    transcript,
    source: raw.source === 'typed' ? 'typed' : 'speech',
    confidence: typeof raw.confidence === 'number' ? asNumber(raw.confidence, 0, 0, 1) : null,
    expected,
    concepts: parseConcepts(raw.concepts),
    grammar: asString(raw.grammar, '', 400),
    context: asString(raw.context, '', 400),
    npcLine: typeof raw.npcLine === 'string' ? raw.npcLine.slice(0, 300) : undefined,
    npcId: typeof raw.npcId === 'string' ? raw.npcId.slice(0, 40) : undefined,
    npcName: typeof raw.npcName === 'string' ? raw.npcName.slice(0, 60) : undefined,
    npcRole: typeof raw.npcRole === 'string' ? raw.npcRole.slice(0, 60) : undefined,
    location: typeof raw.location === 'string' ? raw.location.slice(0, 80) : undefined,
    missionId: typeof raw.missionId === 'string' ? raw.missionId.slice(0, 40) : undefined,
    missionTitle: typeof raw.missionTitle === 'string' ? raw.missionTitle.slice(0, 80) : undefined,
    missionObjective: typeof raw.missionObjective === 'string' ? raw.missionObjective.slice(0, 240) : undefined,
    targetLanguage: asString(raw.targetLanguage, 'Malayalam', 32) || 'Malayalam',
    targetLangTag: asString(raw.targetLangTag, 'ml-IN', 16) || 'ml-IN',
    proficiency: asProficiency(raw.proficiency),
    history: parseHistory(raw.history),
  }
}

export function validateConversationRequest(raw: Record<string, unknown>): ConversationRequest {
  const mode = raw.mode === 'minu-hint' ? 'minu-hint' : 'npc'
  return {
    transcript: asString(raw.transcript, '', 500),
    source: raw.source === 'typed' ? 'typed' : 'speech',
    confidence: typeof raw.confidence === 'number' ? asNumber(raw.confidence, 0, 0, 1) : null,
    mode,
    missionId: typeof raw.missionId === 'string' ? raw.missionId.slice(0, 40) : undefined,
    missionTitle: typeof raw.missionTitle === 'string' ? raw.missionTitle.slice(0, 80) : undefined,
    missionObjective: typeof raw.missionObjective === 'string' ? raw.missionObjective.slice(0, 240) : undefined,
    currentObjectiveId: typeof raw.currentObjectiveId === 'string' ? raw.currentObjectiveId.slice(0, 60) : undefined,
    objectives: parseObjectives(raw.objectives),
    turnIndex: Math.floor(asNumber(raw.turnIndex, 0, 0, 20)),
    totalTurns: Math.floor(asNumber(raw.totalTurns, 3, 1, 20)),
    npcId: asString(raw.npcId, 'ammini', 40) || 'ammini',
    npcName: asString(raw.npcName, 'Ammini Chechi', 60) || 'Ammini Chechi',
    npcRole: asString(raw.npcRole, 'Tea shop owner', 60) || 'Tea shop owner',
    npcGender: raw.npcGender === 'm' || raw.npcGender === 'f' ? raw.npcGender : undefined,
    location: asString(raw.location, "Ammini's Tea Shop, Kochi", 80) || "Ammini's Tea Shop, Kochi",
    npcLine: asString(raw.npcLine, '', 300),
    nextNpcLineHint: typeof raw.nextNpcLineHint === 'string' ? raw.nextNpcLineHint.slice(0, 300) : undefined,
    targetLanguage: asString(raw.targetLanguage, 'Malayalam', 32) || 'Malayalam',
    targetLangTag: asString(raw.targetLangTag, 'ml-IN', 16) || 'ml-IN',
    proficiency: asProficiency(raw.proficiency),
    expected: parseExpected(raw.expected),
    concepts: parseConcepts(raw.concepts),
    grammar: asString(raw.grammar, '', 400),
    context: asString(raw.context, '', 400),
    history: parseHistory(raw.history),
    includeAudio: typeof raw.includeAudio === 'boolean' ? raw.includeAudio : true,
    pace: typeof raw.pace === 'number' ? asNumber(raw.pace, 0.9, 0.4, 2.0) : undefined,
  }
}

export function validateGeminiStructuredOutput(raw: unknown): GeminiStructuredOutput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const npcReply = asString(r.npcReply, '', 260)
  const translatedReply = asString(r.translatedReply, '', 260)
  const correctedSentence = asString(r.correctedSentence, '', 260)
  const meaning = asString(r.meaning, '', 260)
  const grammarFeedback = asString(r.grammarFeedback, '', 320)
  const contextFeedback = asString(r.contextFeedback, '', 280)
  const minuTip = asString(r.minuTip, '', 240)
  if (!npcReply || !translatedReply || !correctedSentence || !meaning || !grammarFeedback || !contextFeedback || !minuTip) {
    return null
  }
  if (typeof r.semanticScore !== 'number' || typeof r.isCorrect !== 'boolean') {
    return null
  }

  return {
    npcReply,
    npcReplyRoman: asString(r.npcReplyRoman, '', 260),
    translatedReply,
    correctedSentence,
    correctedSentenceRoman: asString(r.correctedSentenceRoman, '', 260),
    meaning,
    grammarFeedback,
    contextFeedback,
    minuTip,
    suggestedHint: asString(r.suggestedHint, '', 240),
    matchedConceptLabels: Array.isArray(r.matchedConceptLabels)
      ? r.matchedConceptLabels.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 80))
      : [],
    missingConceptLabels: Array.isArray(r.missingConceptLabels)
      ? r.missingConceptLabels.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 80))
      : [],
    semanticScore: asNumber(r.semanticScore, 0, 0, 100),
    grammarScore: asNumber(r.grammarScore, 80, 0, 100),
    isCorrect: r.isCorrect,
    currentObjectiveCompleted: Boolean(r.currentObjectiveCompleted),
    expectsPlayerResponse: typeof r.expectsPlayerResponse === 'boolean' ? r.expectsPlayerResponse : true,
    conversationCompleted: Boolean(r.conversationCompleted),
    missionCompletionRecommended: Boolean(r.missionCompletionRecommended),
    nextObjectiveId: asString(r.nextObjectiveId, '', 60),
  }
}
