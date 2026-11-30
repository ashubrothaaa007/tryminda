import type { Line, Mission } from '@/data/missions'
import type { Feedback } from './evaluate'
import type { VoiceResult } from '@/components/voice/VoiceInput'

export type ConversationMachineState =
  | 'IDLE'
  | 'NPC_SPEAKING'
  | 'WAITING_FOR_PLAYER'
  | 'PLAYER_RECORDING'
  | 'TRANSCRIBING'
  | 'EVALUATING'
  | 'GENERATING_NPC_RESPONSE'
  | 'SYNTHESIZING_AUDIO'
  | 'SHOWING_FEEDBACK'
  | 'MISSION_COMPLETED'
  | 'ERROR'
  | 'RETRY'

export interface EvaluatedTurnSummary {
  turnIndex: number
  transcript: string
  correctedSentence: string
  semanticScore: number
  grammarScore: number
  score: number
  passed: boolean
  feedback: string
}

export interface ConversationContext {
  state: ConversationMachineState
  turnIndex: number
  completedObjectiveIds: string[]
  activeNpcLine: Line
  history: { role: 'npc' | 'player'; text: string }[]
  evaluations: EvaluatedTurnSummary[]
  lastFeedback: Feedback | null
  lastResult: VoiceResult | null
  attemptsOnTurn: number
  bestOnTurn: number
  turnScores: number[]
  pendingCompletion: boolean
  errorMessage: string | null
  lastUserReply: string | null
}

export type ConversationEvent =
  | { type: 'NPC_AUDIO_STARTED' }
  | { type: 'NPC_AUDIO_FINISHED' }
  | { type: 'RECORDING_STARTED' }
  | { type: 'TRANSCRIBING_STARTED' }
  | { type: 'PROCESSING_TURN' }
  | { type: 'TURN_EVALUATED'; result: VoiceResult; feedback: Feedback; mission: Mission }
  | { type: 'TURN_ERROR'; message: string }
  | { type: 'DISMISS_ERROR' }
  | { type: 'CONTINUE_CHAT' }

export function createInitialConversationContext(mission: Mission): ConversationContext {
  return {
    state: 'IDLE',
    turnIndex: 0,
    completedObjectiveIds: [],
    activeNpcLine: mission.turns[0].npc,
    history: [],
    evaluations: [],
    lastFeedback: null,
    lastResult: null,
    attemptsOnTurn: 0,
    bestOnTurn: 0,
    turnScores: [],
    pendingCompletion: false,
    errorMessage: null,
    lastUserReply: null,
  }
}

export function isPlayerInputAllowed(state: ConversationMachineState): boolean {
  return (
    state === 'IDLE' ||
    state === 'WAITING_FOR_PLAYER' ||
    state === 'SHOWING_FEEDBACK' ||
    state === 'RETRY' ||
    state === 'ERROR'
  )
}

export function isProcessingState(state: ConversationMachineState): boolean {
  return (
    state === 'TRANSCRIBING' ||
    state === 'EVALUATING' ||
    state === 'GENERATING_NPC_RESPONSE' ||
    state === 'SYNTHESIZING_AUDIO'
  )
}

export function conversationReducer(
  ctx: ConversationContext,
  event: ConversationEvent,
): ConversationContext {
  switch (event.type) {
    case 'NPC_AUDIO_STARTED':
      if (ctx.state === 'MISSION_COMPLETED') return ctx
      return { ...ctx, state: 'NPC_SPEAKING', errorMessage: null }

    case 'NPC_AUDIO_FINISHED': {
      if (ctx.state === 'MISSION_COMPLETED') return ctx
      if (ctx.pendingCompletion) {
        return { ...ctx, state: 'MISSION_COMPLETED', pendingCompletion: false }
      }
      // Always reactivate player input once NPC finishes speaking (or audio fails/times out)
      return {
        ...ctx,
        state: ctx.lastFeedback && !ctx.lastFeedback.passed ? 'RETRY' : 'WAITING_FOR_PLAYER',
      }
    }

    case 'RECORDING_STARTED':
      return { ...ctx, state: 'PLAYER_RECORDING', errorMessage: null }

    case 'TRANSCRIBING_STARTED':
      return { ...ctx, state: 'TRANSCRIBING', errorMessage: null }

    case 'PROCESSING_TURN':
      return { ...ctx, state: 'EVALUATING', errorMessage: null }

    case 'TURN_EVALUATED': {
      const { result, feedback, mission } = event
      const totalTurns = mission.turns.length
      const currentObjId = `turn-${ctx.turnIndex}`
      const objCompleted = Boolean(feedback.currentObjectiveCompleted ?? feedback.passed)
      const nextCompleted = objCompleted
        ? Array.from(new Set([...ctx.completedObjectiveIds, currentObjId]))
        : ctx.completedObjectiveIds

      const turnBest = Math.max(ctx.bestOnTurn, feedback.score)
      const nextScores = objCompleted ? [...ctx.turnScores, turnBest] : ctx.turnScores

      // Advance scripted objective pointer when current objective succeeded and more turns remain
      const canAdvanceTurn = objCompleted && ctx.turnIndex + 1 < totalTurns
      const nextTurnIndex = canAdvanceTurn ? ctx.turnIndex + 1 : ctx.turnIndex

      const allObjectivesComplete = nextCompleted.length >= totalTurns
      const expectsReply = Boolean(feedback.expectsPlayerResponse ?? !allObjectivesComplete)
      const completed = Boolean(allObjectivesComplete && (feedback.conversationCompleted || !expectsReply))

      // Use Gemini's live reply as the active NPC prompt when available so the player can respond to it directly!
      const nextNpcLine: Line = completed
        ? feedback.npcReply
          ? {
              text: feedback.npcReply,
              roman: feedback.npcReplyRoman || mission.outro.roman,
              meaning: feedback.translatedReply || mission.outro.meaning,
            }
          : mission.outro
        : feedback.npcReply
          ? {
              text: feedback.npcReply,
              roman: feedback.npcReplyRoman || (canAdvanceTurn ? mission.turns[nextTurnIndex].npc.roman : ctx.activeNpcLine.roman),
              meaning: feedback.translatedReply || (canAdvanceTurn ? mission.turns[nextTurnIndex].npc.meaning : ctx.activeNpcLine.meaning),
            }
          : canAdvanceTurn
            ? mission.turns[nextTurnIndex].npc
            : ctx.activeNpcLine

      const spokenText = feedback.transcript || result.text
      const nextHistory = [
        ...ctx.history,
        { role: 'npc' as const, text: ctx.activeNpcLine.text },
        ...(spokenText ? [{ role: 'player' as const, text: spokenText }] : []),
        ...(nextNpcLine.text ? [{ role: 'npc' as const, text: nextNpcLine.text }] : []),
      ].slice(-8)

      const summaryEntry: EvaluatedTurnSummary = {
        turnIndex: ctx.turnIndex,
        transcript: spokenText,
        correctedSentence: feedback.improved,
        semanticScore: feedback.semanticScore ?? feedback.score,
        grammarScore: feedback.grammarScore ?? feedback.score,
        score: feedback.score,
        passed: feedback.passed,
        feedback: feedback.grammar,
      }

      const willSpeakReply = Boolean(nextNpcLine.text && (feedback.audio || nextNpcLine.text !== ctx.activeNpcLine.text || completed))

      return {
        ...ctx,
        state: willSpeakReply ? 'NPC_SPEAKING' : completed ? 'MISSION_COMPLETED' : objCompleted ? 'SHOWING_FEEDBACK' : 'RETRY',
        turnIndex: nextTurnIndex,
        completedObjectiveIds: nextCompleted,
        activeNpcLine: nextNpcLine,
        history: nextHistory,
        evaluations: [...ctx.evaluations, summaryEntry],
        lastFeedback: feedback,
        lastResult: result,
        attemptsOnTurn: objCompleted ? 0 : ctx.attemptsOnTurn + 1,
        bestOnTurn: objCompleted ? 0 : turnBest,
        turnScores: nextScores,
        pendingCompletion: completed && willSpeakReply,
        errorMessage: null,
        lastUserReply: spokenText || ctx.lastUserReply,
      }
    }

    case 'TURN_ERROR':
      return {
        ...ctx,
        state: 'ERROR',
        errorMessage: event.message,
      }

    case 'DISMISS_ERROR':
      return {
        ...ctx,
        state: 'WAITING_FOR_PLAYER',
        errorMessage: null,
      }

    case 'CONTINUE_CHAT':
      return {
        ...ctx,
        state: 'WAITING_FOR_PLAYER',
        pendingCompletion: false,
      }

    default:
      return ctx
  }
}
