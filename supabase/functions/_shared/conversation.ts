import { getEdgeConfig } from './env.ts'
import { EdgeAppError } from './errors.ts'
import { generateGeminiTurn } from './gemini.ts'
import { evaluateConceptsLocally, validateTurnOutcome } from './mission-validator.ts'
import { synthesizeWithSarvam, transcribeWithSarvam } from './sarvam.ts'
import type {
  ConceptInput,
  ConversationRequest,
  EvaluateRequest,
  ObjectiveStatus,
  ProviderStatus,
  UnifiedVoiceTurnResponse,
} from './types.ts'
import type { ProficiencyLevel } from './voices.ts'

function buildLocalEvaluationFeedback(req: {
  mode?: 'npc' | 'minu-hint'
  geminiConfigured?: boolean
  transcript: string
  expected?: { text: string; roman: string; intent: string }
  concepts: ConceptInput[]
  grammar: string
  context: string
  npcLine?: string
  nextNpcLineHint?: string
  missionId?: string
  currentObjectiveId?: string
  objectives?: ObjectiveStatus[]
  turnIndex: number
  totalTurns: number
}) {
  const local = evaluateConceptsLocally({
    transcript: req.transcript,
    concepts: req.concepts,
  })
  const outcome = validateTurnOutcome({
    transcript: req.transcript,
    missionId: req.missionId,
    currentObjectiveId: req.currentObjectiveId,
    objectives: req.objectives,
    turnIndex: req.turnIndex,
    totalTurns: req.totalTurns,
    concepts: req.concepts,
  })

  if (req.mode === 'minu-hint') {
    const gemMissing = !req.geminiConfigured
    const hintText = req.expected ? `${req.expected.text} (${req.expected.roman})` : 'Say the key phrase clearly.'
    return {
      outcome,
      meaning: req.expected?.intent ?? 'Goal phrasing',
      minuLine: gemMissing
        ? `Demo hint (Gemini API key not set): Try saying ${hintText}`
        : `Try saying: ${hintText}`,
      suggestedHint: hintText,
      grammarFeedback: req.grammar || 'Keep the main verb at the end of the sentence in Malayalam.',
      contextFeedback: req.context || 'Polite natural phrasing for this situation.',
      correctedSentence: req.expected?.text ?? '',
      correctedSentenceRoman: req.expected?.roman ?? '',
      npcReply: req.npcLine || req.expected?.text || 'ശരി.',
      npcReplyRoman: '',
      translatedReply: req.expected?.intent ?? '',
    }
  }

  const meaning = outcome.isCorrect
    ? `“${req.expected?.intent ?? 'Message understood'}”`
    : local.matchedLabels.length > 0
      ? `You expressed: ${local.matchedLabels.join(', ')}, though a key phrase is still missing.`
      : 'Local matcher could not match the target phrase yet.'

  const minuLine =
    outcome.score >= 90
      ? 'Brilliant! That sounded natural and clear.'
      : outcome.isCorrect
        ? 'Great job! You got your message across clearly.'
        : outcome.score >= 50
          ? 'Close! Include the key word and try once more.'
          : 'Listen closely to the example and give it another go!'

  const npcReply = outcome.currentObjectiveCompleted
    ? (req.nextNpcLineHint || 'ശരി, നന്നായി!')
    : (req.npcLine || req.expected?.text || 'ഒരിക്കൽ കൂടി പറയാമോ?')

  return {
    outcome,
    meaning,
    minuLine,
    suggestedHint: req.expected ? `Try: ${req.expected.text} (${req.expected.roman})` : '',
    grammarFeedback: req.grammar || 'Keep the main verb at the end of the sentence in Malayalam.',
    contextFeedback: outcome.isCorrect
      ? req.context || 'Natural phrasing for this local situation.'
      : 'Include the key request word so the shopkeeper knows how to respond.',
    correctedSentence: req.expected?.text ?? req.transcript,
    correctedSentenceRoman: req.expected?.roman ?? '',
    npcReply,
    npcReplyRoman: '',
    translatedReply: outcome.currentObjectiveCompleted ? '' : (req.expected?.intent ?? ''),
  }
}

export async function runEvaluate(req: EvaluateRequest) {
  const cfg = getEdgeConfig()
  const startedAt = Date.now()
  let llmStatus: ProviderStatus['llm'] = 'local-fallback'
  let fallbackUsed = false

  try {
    const gem = await generateGeminiTurn({
      mode: 'npc',
      transcript: req.transcript,
      npcName: req.npcName ?? 'Local',
      npcRole: req.npcRole ?? 'Local speaker',
      location: req.location ?? 'Kochi, Kerala',
      missionTitle: req.missionTitle ?? 'Conversation practice',
      missionObjective: req.missionObjective ?? req.expected.intent,
      targetLanguage: req.targetLanguage,
      proficiency: req.proficiency,
      npcLine: req.npcLine ?? '',
      expected: req.expected,
      concepts: req.concepts,
      grammar: req.grammar,
      context: req.context,
      history: req.history,
      turnIndex: 0,
      totalTurns: 1,
    })

    llmStatus = 'gemini'
    const outcome = validateTurnOutcome({
      transcript: req.transcript,
      missionId: req.missionId,
      turnIndex: 0,
      totalTurns: 1,
      concepts: req.concepts,
      gemini: gem.output,
    })

    return {
      score: outcome.score,
      semanticScore: outcome.semanticScore,
      grammarScore: outcome.grammarScore,
      passed: outcome.isCorrect,
      transcript: req.transcript,
      meaning: gem.output.meaning,
      matchedLabels: outcome.matchedConcepts,
      missingLabels: outcome.missingConcepts,
      grammar: gem.output.grammarFeedback,
      context: gem.output.contextFeedback,
      improved: gem.output.correctedSentence,
      improvedRoman: gem.output.correctedSentenceRoman,
      minuLine: gem.output.minuTip,
      suggestedHint: gem.output.suggestedHint,
      npcReply: gem.output.npcReply,
      npcReplyRoman: gem.output.npcReplyRoman,
      translatedReply: gem.output.translatedReply,
      suggestedXP: outcome.suggestedXP,
      engine: 'gemini' as const,
      model: gem.model,
      providerStatus: {
        stt: req.source === 'typed' ? 'typed' : 'browser',
        llm: llmStatus,
        tts: 'skipped',
      } satisfies ProviderStatus,
      fallbackUsed,
      latencyMs: { llm: gem.latencyMs, total: Date.now() - startedAt },
    }
  } catch (err) {
    if (!cfg.enableLocalEvaluation) throw err
    fallbackUsed = true
    const fb = buildLocalEvaluationFeedback({
      mode: 'npc',
      geminiConfigured: Boolean(cfg.geminiApiKey),
      transcript: req.transcript,
      expected: req.expected,
      concepts: req.concepts,
      grammar: req.grammar,
      context: req.context,
      npcLine: req.npcLine,
      missionId: req.missionId,
      turnIndex: 0,
      totalTurns: 1,
    })

    return {
      score: fb.outcome.score,
      semanticScore: fb.outcome.semanticScore,
      grammarScore: fb.outcome.grammarScore,
      passed: fb.outcome.isCorrect,
      transcript: req.transcript,
      meaning: fb.meaning,
      matchedLabels: fb.outcome.matchedConcepts,
      missingLabels: fb.outcome.missingConcepts,
      grammar: fb.grammarFeedback,
      context: fb.contextFeedback,
      improved: fb.correctedSentence,
      improvedRoman: fb.correctedSentenceRoman,
      minuLine: fb.minuLine,
      suggestedHint: fb.suggestedHint,
      npcReply: fb.npcReply,
      npcReplyRoman: fb.npcReplyRoman,
      translatedReply: fb.translatedReply,
      suggestedXP: fb.outcome.suggestedXP,
      engine: 'on-device' as const,
      model: 'local-concept-matcher',
      providerStatus: {
        stt: req.source === 'typed' ? 'typed' : 'browser',
        llm: 'local-fallback',
        tts: 'skipped',
      } satisfies ProviderStatus,
      fallbackUsed,
      latencyMs: { total: Date.now() - startedAt },
    }
  }
}

export async function runConversation(
  req: ConversationRequest,
  sttMeta?: {
    detectedLanguage: string
    sttLatencyMs?: number
    sttStatus: ProviderStatus['stt']
  },
): Promise<UnifiedVoiceTurnResponse> {
  const cfg = getEdgeConfig()
  const startedAt = Date.now()

  let llmStatus: ProviderStatus['llm'] = 'local-fallback'
  let ttsStatus: ProviderStatus['tts'] = 'skipped'
  let fallbackUsed = false
  let llmLatencyMs: number | undefined
  let ttsLatencyMs: number | undefined

  let npcReply = req.npcLine || req.expected?.text || 'ശരി.'
  let npcReplyRoman = ''
  let translatedReply = req.expected?.intent ?? ''
  let correctedSentence = req.expected?.text ?? req.transcript
  let correctedSentenceRoman = req.expected?.roman ?? ''
  let meaning = ''
  let grammarFeedback = req.grammar
  let contextFeedback = req.context
  let minuLine = ''
  let suggestedHint = ''

  let outcome = validateTurnOutcome({
    transcript: req.transcript,
    missionId: req.missionId,
    currentObjectiveId: req.currentObjectiveId,
    objectives: req.objectives,
    turnIndex: req.turnIndex,
    totalTurns: req.totalTurns,
    concepts: req.concepts,
  })

  const applyLocalFallback = () => {
    fallbackUsed = true
    llmStatus = 'local-fallback'
    const fb = buildLocalEvaluationFeedback({
      mode: req.mode,
      geminiConfigured: Boolean(cfg.geminiApiKey),
      transcript: req.transcript,
      expected: req.expected,
      concepts: req.concepts,
      grammar: req.grammar,
      context: req.context,
      npcLine: req.npcLine,
      nextNpcLineHint: req.nextNpcLineHint,
      missionId: req.missionId,
      currentObjectiveId: req.currentObjectiveId,
      objectives: req.objectives,
      turnIndex: req.turnIndex,
      totalTurns: req.totalTurns,
    })
    outcome = fb.outcome
    meaning = fb.meaning
    grammarFeedback = fb.grammarFeedback
    contextFeedback = fb.contextFeedback
    minuLine = fb.minuLine
    suggestedHint = fb.suggestedHint
    correctedSentence = fb.correctedSentence
    correctedSentenceRoman = fb.correctedSentenceRoman
    npcReply = fb.npcReply
    npcReplyRoman = fb.npcReplyRoman
    translatedReply = fb.translatedReply
  }

  if (!cfg.geminiApiKey) {
    if (!cfg.enableLocalEvaluation) {
      throw new EdgeAppError(503, 'PROVIDER_AUTH_ERROR', 'Gemini API key is not configured on the server.', false)
    }
    applyLocalFallback()
  } else {
    try {
      const gem = await generateGeminiTurn({
        mode: req.mode,
        transcript: req.transcript,
        npcName: req.mode === 'minu-hint' ? 'Minu' : req.npcName,
        npcRole: req.mode === 'minu-hint' ? 'Companion Tutor' : req.npcRole,
        location: req.location,
        missionTitle: req.missionTitle ?? 'Kochi Conversation',
        missionObjective: req.missionObjective ?? req.expected?.intent ?? 'Respond naturally',
        currentObjectiveId: req.currentObjectiveId,
        objectives: req.objectives,
        targetLanguage: req.targetLanguage,
        proficiency: req.proficiency,
        npcLine: req.npcLine,
        nextNpcLineHint: req.nextNpcLineHint,
        expected: req.expected,
        concepts: req.concepts,
        grammar: req.grammar,
        context: req.context,
        history: req.history,
        turnIndex: req.turnIndex,
        totalTurns: req.totalTurns,
      })
      llmLatencyMs = gem.latencyMs
      llmStatus = 'gemini'

      npcReply = gem.output.npcReply
      npcReplyRoman = gem.output.npcReplyRoman
      translatedReply = gem.output.translatedReply
      correctedSentence = gem.output.correctedSentence
      correctedSentenceRoman = gem.output.correctedSentenceRoman
      meaning = gem.output.meaning
      grammarFeedback = gem.output.grammarFeedback
      contextFeedback = gem.output.contextFeedback
      minuLine = gem.output.minuTip
      suggestedHint = gem.output.suggestedHint

      outcome = validateTurnOutcome({
        transcript: req.transcript,
        missionId: req.missionId,
        currentObjectiveId: req.currentObjectiveId,
        objectives: req.objectives,
        turnIndex: req.turnIndex,
        totalTurns: req.totalTurns,
        concepts: req.concepts,
        gemini: gem.output,
      })
    } catch (err) {
      if (!cfg.enableLocalEvaluation) throw err
      applyLocalFallback()
    }
  }

  let audio = ''
  let audioMimeType = ''
  let speaker = ''

  if (req.includeAudio && npcReply.trim()) {
    if (!cfg.sarvamApiKey) {
      fallbackUsed = true
      ttsStatus = cfg.enableBrowserFallback ? 'browser-fallback' : 'unavailable'
    } else {
      try {
        const tts = await synthesizeWithSarvam({
          text: npcReply,
          lang: req.targetLangTag,
          npcId: req.mode === 'minu-hint' ? 'minu' : req.npcId,
          gender: req.npcGender,
          pace: req.pace,
          proficiency: req.proficiency as ProficiencyLevel,
          codec: 'mp3',
        })
        audio = tts.audioBase64
        audioMimeType = tts.mimeType
        speaker = tts.speaker
        ttsLatencyMs = tts.latencyMs
        ttsStatus = tts.cached ? 'cached-sarvam-tts' : 'sarvam-bulbul-v4-flash'
      } catch {
        fallbackUsed = true
        ttsStatus = cfg.enableBrowserFallback ? 'browser-fallback' : 'unavailable'
      }
    }
  }

  return {
    transcript: req.transcript,
    detectedLanguage: sttMeta?.detectedLanguage ?? req.targetLangTag,
    npcReply,
    npcReplyRoman,
    translatedReply,
    correctedSentence,
    correctedSentenceRoman,
    meaning,
    feedback: minuLine,
    grammarFeedback,
    contextFeedback,
    minuLine,
    suggestedHint,
    matchedConcepts: outcome.matchedConcepts,
    missingConcepts: outcome.missingConcepts,
    semanticScore: outcome.semanticScore,
    grammarScore: outcome.grammarScore,
    score: outcome.score,
    isCorrect: outcome.isCorrect,
    currentObjectiveCompleted: outcome.currentObjectiveCompleted,
    expectsPlayerResponse: outcome.expectsPlayerResponse,
    conversationCompleted: outcome.conversationCompleted,
    missionCompletionRecommended: outcome.missionCompletionRecommended,
    nextObjectiveId: outcome.nextObjectiveId,
    suggestedXP: outcome.suggestedXP,
    audio,
    audioMimeType,
    speaker,
    providerStatus: {
      stt: sttMeta?.sttStatus ?? (req.source === 'typed' ? 'typed' : 'browser'),
      llm: llmStatus,
      tts: ttsStatus,
    },
    fallbackUsed,
    latencyMs: {
      ...(sttMeta?.sttLatencyMs !== undefined ? { stt: sttMeta.sttLatencyMs } : {}),
      ...(llmLatencyMs !== undefined ? { llm: llmLatencyMs } : {}),
      ...(ttsLatencyMs !== undefined ? { tts: ttsLatencyMs } : {}),
      total: Date.now() - startedAt,
    },
  }
}

export async function runVoiceTurn(opts: {
  audioBytes: Uint8Array
  mimeType?: string
  durationSeconds?: number
  keyterms?: string[]
  conversation: Omit<ConversationRequest, 'transcript' | 'source' | 'confidence'>
}): Promise<UnifiedVoiceTurnResponse> {
  const stt = await transcribeWithSarvam({
    bytes: opts.audioBytes,
    mimeType: opts.mimeType,
    lang: opts.conversation.targetLangTag,
    durationSeconds: opts.durationSeconds,
    keyterms: opts.keyterms,
  })

  if (!stt.transcript) {
    return {
      transcript: '',
      detectedLanguage: stt.detectedLanguage,
      npcReply: 'ക്ഷമിക്കണം, ശബ്ദം വ്യക്തമായില്ല. ഒരിക്കൽ കൂടി പറയാമോ?',
      npcReplyRoman: 'Kshamikkanam, shabdam vyakthamayilla. Orikkal koodi parayamo?',
      translatedReply: "Sorry, I didn't hear clearly. Could you say that again?",
      correctedSentence: opts.conversation.expected?.text ?? '',
      correctedSentenceRoman: opts.conversation.expected?.roman ?? '',
      meaning: 'No clear speech was detected in the recording.',
      feedback: 'I did not catch any words. Try speaking a bit closer to your microphone.',
      grammarFeedback: opts.conversation.grammar,
      contextFeedback: 'Speak clearly after tapping the mic button.',
      minuLine: 'I didn’t hear anything clearly—tap the mic and try once more!',
      suggestedHint: opts.conversation.expected
        ? `Try saying: ${opts.conversation.expected.text} (${opts.conversation.expected.roman})`
        : '',
      matchedConcepts: [],
      missingConcepts: opts.conversation.concepts.map((c) => c.label),
      semanticScore: 0,
      grammarScore: 0,
      score: 0,
      isCorrect: false,
      currentObjectiveCompleted: false,
      expectsPlayerResponse: true,
      conversationCompleted: false,
      missionCompletionRecommended: false,
      nextObjectiveId: opts.conversation.currentObjectiveId ?? '',
      suggestedXP: 0,
      audio: '',
      audioMimeType: '',
      speaker: '',
      providerStatus: {
        stt: 'sarvam-saaras-v4',
        llm: 'unavailable',
        tts: 'skipped',
      },
      fallbackUsed: false,
      latencyMs: {
        stt: stt.latencyMs,
        total: stt.latencyMs,
      },
    }
  }

  return runConversation(
    {
      ...opts.conversation,
      transcript: stt.transcript,
      source: 'speech',
      confidence: stt.languageProbability,
    },
    {
      detectedLanguage: stt.detectedLanguage,
      sttLatencyMs: stt.latencyMs,
      sttStatus: 'sarvam-saaras-v4',
    },
  )
}
