import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Captions,
  Languages,
  Lightbulb,
  MapPin,
  X,
  ArrowRight,
  Flag,
  Ticket,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  MessageSquare,
} from 'lucide-react'
import { missionById } from '@/data/missions'
import { LOCATIONS, npcById } from '@/data/world'
import { useGame } from '@/store/game'
import { useSpeak, engineNote } from '@/hooks/useSpeak'
import { useT } from '@/hooks/useT'
import { useBackendStatus } from '@/services/config'
import { runConversationTurn, type ConversationObjectiveStatus } from '@/services/ai/evaluate'
import {
  conversationReducer,
  createInitialConversationContext,
  isProcessingState,
} from '@/services/ai/conversationMachine'
import { blip } from '@/services/audio/ambience'
import { SpeakControls } from '../voice/SpeakControls'
import { VoiceInput, type VoiceResult } from '../voice/VoiceInput'
import { FeedbackPanel, ScoreRing } from '../voice/FeedbackPanel'
import { Minu } from '../mascot/Minu'
import type { ConversationMode } from '@/data/languages'
import { LANGUAGES } from '@/data/languages'

export function ConversationOverlay() {
  const missionId = useGame((s) => s.conversationMissionId)
  const nonce = useGame((s) => s.conversationNonce)
  return <AnimatePresence>{missionId && <Conversation key={`${missionId}-${nonce}`} missionId={missionId} />}</AnimatePresence>
}

const FARES: Record<number, string> = { 0: 'Not quoted yet', 1: 'Quoted ₹200', 2: 'Offered ₹140' }

function Conversation({ missionId }: { missionId: string }) {
  const t = useT()
  const mission = missionById(missionId)!
  const npc = npcById(mission.npcId)!
  const locationName = LOCATIONS.find((l) => l.id === mission.locationId)?.name ?? 'Kochi'
  const settings = useGame((s) => s.settings)
  const setSettings = useGame((s) => s.setSettings)
  const hintTokens = useGame((s) => s.progress.hintTokens)
  const targetLang = useGame((s) => s.profile.targetLang)
  const difficulty = useGame((s) => s.profile.difficulty)
  const close = useGame((s) => s.closeConversation)
  const recordTurn = useGame((s) => s.recordTurn)
  const completeMission = useGame((s) => s.completeMission)
  const consumeHint = useGame((s) => s.useHint)
  const speaker = useSpeak()
  const { health } = useBackendStatus()

  const [ctx, dispatch] = useReducer(conversationReducer, mission, createInitialConversationContext)
  const [revealed, setRevealed] = useState(false)
  const [listening, setListening] = useState(false)
  const [minuHint, setMinuHint] = useState<string | null>(null)
  const [loadingHint, setLoadingHint] = useState(false)
  const [showDetailedFeedback, setShowDetailedFeedback] = useState(false)

  const inFlight = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  const turn = mission.turns[ctx.turnIndex]
  const mode: ConversationMode = settings.mode
  const gender = npc.female ? 'f' : 'm'
  const showTranslation = settings.showTranslation && (mode !== 'immersive' || revealed)
  const showRoman = settings.showRomanization && (mode !== 'immersive' || revealed)

  const objectiveStatuses: ConversationObjectiveStatus[] = useMemo(
    () =>
      mission.turns.map((mTurn, idx) => ({
        id: `turn-${idx}`,
        intent: mTurn.reply.intent,
        completed: ctx.completedObjectiveIds.includes(`turn-${idx}`),
      })),
    [mission.turns, ctx.completedObjectiveIds],
  )

  const missionKeyterms = useMemo(() => {
    const terms = new Set<string>()
    for (const v of mission.vocab) terms.add(v.text)
    for (const c of turn.reply.concepts) {
      terms.add(c.target)
      for (const variant of c.variants.slice(0, 4)) terms.add(variant)
    }
    return Array.from(terms).filter((x) => x.length <= 64).slice(0, 50)
  }, [mission.vocab, turn.reply.concepts])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
      speaker.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Play initial NPC greeting cleanly and automatically transition to WAITING_FOR_PLAYER
  useEffect(() => {
    let active = true
    const playGreeting = async () => {
      dispatch({ type: 'NPC_AUDIO_STARTED' })
      try {
        await speaker.play(mission.turns[0].npc, { gender, npcId: npc.id })
      } finally {
        if (active && mountedRef.current) {
          dispatch({ type: 'NPC_AUDIO_FINISHED' })
        }
      }
    }
    const timer = setTimeout(playGreeting, 300)
    return () => {
      active = false
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const playNpcFollowUp = useCallback(
    async (audioBase64?: string, audioMimeType?: string, fallbackLine?: { text: string; roman: string }) => {
      dispatch({ type: 'NPC_AUDIO_STARTED' })
      try {
        if (audioBase64 && audioMimeType) {
          const played = await speaker.playGeneratedAudio(audioBase64, audioMimeType, fallbackLine?.text || 'npc-reply')
          if (!played && fallbackLine?.text) {
            await speaker.play(fallbackLine, { gender, npcId: npc.id })
          }
        } else if (fallbackLine?.text) {
          await speaker.play(fallbackLine, { gender, npcId: npc.id })
        }
      } finally {
        if (mountedRef.current) {
          dispatch({ type: 'NPC_AUDIO_FINISHED' })
        }
      }
    },
    [gender, npc.id, speaker],
  )

  const onResult = useCallback(
    async (r: VoiceResult) => {
      if (inFlight.current) return
      inFlight.current = true
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      dispatch({ type: 'PROCESSING_TURN' })
      setShowDetailedFeedback(false)
      setMinuHint(null)

      try {
        const langMeta = LANGUAGES[targetLang]
        const nextHintObj = mission.turns[ctx.turnIndex + 1]?.npc
        const fb = await runConversationTurn(
          {
            mode: 'npc',
            transcript: r.text,
            source: r.source,
            confidence: r.confidence,
            audioBlob: r.audioBlob,
            audioMimeType: r.mimeType,
            durationSeconds: r.durationSeconds,
            keyterms: missionKeyterms,
            missionId: mission.id,
            missionTitle: mission.title,
            missionObjective: mission.objective,
            currentObjectiveId: `turn-${ctx.turnIndex}`,
            objectives: objectiveStatuses,
            turnIndex: ctx.turnIndex,
            totalTurns: mission.turns.length,
            npcId: npc.id,
            npcName: npc.name,
            npcRole: npc.role,
            npcGender: gender,
            location: `${locationName}, Kochi`,
            npcLine: ctx.activeNpcLine.text,
            nextNpcLineHint: nextHintObj,
            targetLanguage: langMeta.name,
            targetLangTag: langMeta.speechTag,
            proficiency: difficulty,
            expected: { text: turn.reply.text, roman: turn.reply.roman, intent: turn.reply.intent },
            concepts: turn.reply.concepts,
            grammar: turn.reply.grammar,
            context: turn.reply.context,
            history: ctx.history,
            includeAudio: true,
            pace: settings.voiceRate,
          },
          controller.signal,
        )

        if (controller.signal.aborted || !mountedRef.current) return

        const effectiveResult: VoiceResult = {
          ...r,
          text: fb.transcript || r.text,
        }

        recordTurn({
          missionId,
          npcLine: ctx.activeNpcLine.text,
          said: effectiveResult.text,
          score: fb.score,
        })
        if (fb.passed) blip('success', useGame.getState().settings.volume)
        if (!fb.passed && mode === 'guided') setRevealed(true)
        if (fb.currentObjectiveCompleted) setRevealed(false)

        dispatch({ type: 'TURN_EVALUATED', result: effectiveResult, feedback: fb, mission })

        const lineToSpeak = fb.npcReply
          ? { text: fb.npcReply, roman: fb.npcReplyRoman || fb.npcReply }
          : undefined

        await playNpcFollowUp(fb.audio, fb.audioMimeType, lineToSpeak)
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || !mountedRef.current) return
        dispatch({
          type: 'TURN_ERROR',
          message: 'Could not reach the voice service. You can retry or type your reply below.',
        })
      } finally {
        inFlight.current = false
      }
    },
    [
      targetLang,
      mission,
      missionId,
      ctx.turnIndex,
      ctx.activeNpcLine.text,
      ctx.history,
      objectiveStatuses,
      missionKeyterms,
      npc.id,
      npc.name,
      npc.role,
      gender,
      locationName,
      difficulty,
      turn.reply,
      settings.voiceRate,
      recordTurn,
      mode,
      playNpcFollowUp,
    ],
  )

  const askMinuForHint = async () => {
    if (loadingHint) return
    setLoadingHint(true)
    try {
      const langMeta = LANGUAGES[targetLang]
      const res = await runConversationTurn({
        mode: 'minu-hint',
        transcript: '',
        source: 'typed',
        missionId: mission.id,
        missionTitle: mission.title,
        missionObjective: mission.objective,
        currentObjectiveId: `turn-${ctx.turnIndex}`,
        objectives: objectiveStatuses,
        turnIndex: ctx.turnIndex,
        totalTurns: mission.turns.length,
        npcId: 'minu',
        npcName: 'Minu',
        npcRole: 'Companion Tutor',
        npcGender: 'f',
        location: `${locationName}, Kochi`,
        npcLine: ctx.activeNpcLine.text,
        targetLanguage: langMeta.name,
        targetLangTag: langMeta.speechTag,
        proficiency: difficulty,
        expected: { text: turn.reply.text, roman: turn.reply.roman, intent: turn.reply.intent },
        concepts: turn.reply.concepts,
        grammar: turn.reply.grammar,
        context: turn.reply.context,
        history: ctx.history,
        includeAudio: false,
      })
      setMinuHint(res.suggestedHint ? `${res.minuLine} (${res.suggestedHint})` : res.minuLine)
    } catch {
      setMinuHint(turn.reply.grammar)
    } finally {
      setLoadingHint(false)
    }
  }

  const cancelProcessing = () => {
    abortRef.current?.abort()
    inFlight.current = false
    dispatch({ type: 'DISMISS_ERROR' })
  }

  const finish = () => {
    abortRef.current?.abort()
    const allScores = ctx.turnScores.length
      ? ctx.turnScores
      : ctx.evaluations.map((e) => e.score)
    const avg = allScores.length ? allScores.reduce((a, b) => a + b, 0) / allScores.length : 0
    speaker.stop()
    completeMission(missionId, avg)
  }

  const revealWithHint = () => {
    if (mode !== 'immersive' || revealed) return setRevealed(true)
    if (consumeHint()) setRevealed(true)
  }

  const isNpcAudioPlaying = Boolean(speaker.speakingKey) || ctx.state === 'NPC_SPEAKING'
  const isBusyProcessing = isProcessingState(ctx.state)
  const npcMood =
    ctx.state === 'MISSION_COMPLETED'
      ? 'celebrate'
      : listening
        ? 'listening'
        : isNpcAudioPlaying
          ? 'talking'
          : ctx.lastFeedback
            ? ctx.lastFeedback.passed
              ? 'excited'
              : 'thinking'
            : 'idle'

  const note = engineNote(speaker.engine)
  const progressDots = useMemo(
    () =>
      mission.turns.map((_, i) =>
        ctx.completedObjectiveIds.includes(`turn-${i}`) || ctx.state === 'MISSION_COMPLETED'
          ? 'done'
          : i === ctx.turnIndex
            ? 'now'
            : 'todo',
      ),
    [mission.turns, ctx.completedObjectiveIds, ctx.turnIndex, ctx.state],
  )

  const summaryStats = useMemo(() => {
    if (ctx.evaluations.length === 0) return { avgOverall: 0, avgSemantic: 0, avgGrammar: 0 }
    const sum = ctx.evaluations.reduce(
      (acc, e) => ({
        overall: acc.overall + e.score,
        semantic: acc.semantic + e.semanticScore,
        grammar: acc.grammar + e.grammarScore,
      }),
      { overall: 0, semantic: 0, grammar: 0 },
    )
    const n = ctx.evaluations.length
    return {
      avgOverall: Math.round(sum.overall / n),
      avgSemantic: Math.round(sum.semantic / n),
      avgGrammar: Math.round(sum.grammar / n),
    }
  }, [ctx.evaluations])

  return (
    <motion.div
      initial={{ y: 60, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 60, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 220, damping: 26 }}
      className="conversation-backdrop pointer-events-none absolute inset-x-0 bottom-0 z-40 flex justify-center px-6 pb-5"
    >
      <div
        className="conversation-shell card-cream pointer-events-auto w-full max-w-[1140px] overflow-hidden !rounded-[24px]"
        role="dialog"
        aria-modal="true"
        aria-label={`${mission.title} conversation`}
      >
        {/* Header */}
        <div className="flex items-center gap-4 border-b-2 border-forest/10 px-6 py-3.5">
          <div
            className="grid h-12 w-12 place-items-center rounded-2xl font-display text-lg font-bold text-forest ring-2 ring-forest"
            style={{ background: npc.shirt }}
          >
            {npc.name
              .split(' ')
              .map((w) => w[0])
              .join('')}
          </div>
          <div className="min-w-0">
            <div className="font-display text-[20px] font-semibold leading-tight">{npc.name}</div>
            <div className="text-[13px] font-semibold text-forest/60">
              {npc.role} · speaks <span className="ml">{LANGUAGES[targetLang].native}</span>
            </div>
          </div>
          <div className="ml-3 hidden items-center gap-1.5 rounded-full bg-forest px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-lime lg:flex">
            <Flag className="h-3.5 w-3.5" /> {mission.kind === 'story' ? 'Mission' : 'Chat'}: {mission.title}
          </div>
          <div className="flex-1" />
          <div className="flex items-center gap-1.5" aria-label="Conversation progress">
            {progressDots.map((d, i) => (
              <span
                key={i}
                className={`h-2.5 rounded-full transition-all ${
                  d === 'done' ? 'w-2.5 bg-lime-deep' : d === 'now' ? 'w-7 bg-forest' : 'w-2.5 bg-forest/15'
                }`}
              />
            ))}
          </div>
          <ModeSwitch mode={mode} onChange={(m) => setSettings({ mode: m })} />
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort()
              speaker.stop()
              close()
            }}
            className="grid h-10 w-10 place-items-center rounded-xl border-2 border-forest/15 hover:bg-forest/5"
            aria-label="Leave conversation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Objective bar */}
        <div className="flex items-center gap-4 bg-sun px-6 py-2.5">
          <span className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-forest/70">{t('objective')}</span>
          <span className="flex-1 text-[14px] font-semibold">{mission.objective}</span>
          {mission.id === 'auto' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-forest px-3 py-1 text-[12px] font-bold text-cream">
              <Ticket className="h-3.5 w-3.5 text-lime" />
              Fare: {ctx.state === 'MISSION_COMPLETED' ? 'Agreed ₹140 · under ₹150' : FARES[Math.min(2, ctx.turnIndex)]}
            </span>
          )}
          <span className="inline-flex items-center gap-1 text-[12px] font-bold text-forest/60">
            <MapPin className="h-3.5 w-3.5" /> {locationName}
          </span>
        </div>

        <div className="max-h-[72vh] overflow-y-auto px-6 py-5 scroll-thin">
          <AnimatePresence mode="wait">
            {ctx.state === 'MISSION_COMPLETED' ? (
              <motion.div
                key="completed"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="space-y-4 py-1"
              >
                <div className="flex flex-wrap items-center gap-6">
                  <Minu mood="celebrate" size={120} />
                  <div className="min-w-[260px] flex-1">
                    <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-forest/50">
                      {npc.name} says
                    </div>
                    <div className="ml mt-1 text-[28px] font-bold leading-tight">{ctx.activeNpcLine.text}</div>
                    {settings.showRomanization && ctx.activeNpcLine.roman && (
                      <div className="mt-0.5 text-[15px] italic text-forest/60">{ctx.activeNpcLine.roman}</div>
                    )}
                    {settings.showTranslation && ctx.activeNpcLine.meaning && (
                      <div className="mt-0.5 text-[14px] font-semibold text-forest/75">{ctx.activeNpcLine.meaning}</div>
                    )}
                    <div className="mt-3">
                      <SpeakControls line={ctx.activeNpcLine} speaker={speaker} gender={gender} npcId={npc.id} />
                    </div>
                  </div>
                  <div className="flex items-center gap-4 rounded-2xl bg-forest/[0.05] px-5 py-3">
                    <ScoreRing score={summaryStats.avgOverall} size={90} />
                    <div className="text-[12px] font-semibold text-forest/75">
                      <div>Semantic: <b>{summaryStats.avgSemantic}%</b></div>
                      <div>Grammar: <b>{summaryStats.avgGrammar}%</b></div>
                      <div>Objectives: <b>{ctx.completedObjectiveIds.length}/{mission.turns.length}</b></div>
                    </div>
                  </div>
                </div>

                {/* End-of-conversation learning summary */}
                {ctx.evaluations.length > 0 && (
                  <div className="rounded-2xl border-2 border-forest/10 bg-white/60 p-4">
                    <div className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.18em] text-forest/50">
                      Conversation Summary & Natural Phrasing
                    </div>
                    <div className="grid gap-2 md:grid-cols-2">
                      {ctx.evaluations.slice(-4).map((ev, idx) => (
                        <div key={idx} className="rounded-xl bg-forest/[0.04] px-3 py-2 text-[13px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="ml font-semibold text-forest">“{ev.transcript}”</span>
                            <span className={`font-display font-bold ${ev.passed ? 'text-lime-deep' : 'text-coral'}`}>
                              {ev.score}/100
                            </span>
                          </div>
                          {ev.correctedSentence && ev.correctedSentence !== ev.transcript && (
                            <div className="ml mt-0.5 text-[12px] text-forest/70">
                              Natural: <b>{ev.correctedSentence}</b>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'CONTINUE_CHAT' })}
                    className="inline-flex h-12 items-center gap-2 rounded-2xl border-2 border-forest/20 px-5 font-display font-semibold hover:bg-forest/5"
                  >
                    <MessageSquare className="h-4 w-4" /> Keep chatting
                  </button>
                  <button type="button" onClick={finish} className="btn-primary flex h-12 items-center gap-2 px-7 text-[17px]">
                    Complete {mission.kind === 'story' ? 'mission' : 'chat'} <ArrowRight className="h-5 w-5" />
                  </button>
                </div>
              </motion.div>
            ) : (
              <motion.div key="active-conversation" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <div className="grid grid-cols-2 gap-5">
                  {/* Live NPC Card (updates seamlessly with Gemini follow-up questions) */}
                  <div className="relative rounded-2xl border-2 border-forest bg-white/60 p-5 shadow-[4px_4px_0_#14361f]">
                    <div className="flex items-center justify-between">
                      <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-forest/50">
                        {npc.name} says
                      </div>
                      <div className="flex gap-1">
                        <Toggle
                          on={settings.showTranslation}
                          onClick={() => setSettings({ showTranslation: !settings.showTranslation })}
                          icon={<Languages className="h-3.5 w-3.5" />}
                          label={t('translation')}
                        />
                        <Toggle
                          on={settings.showRomanization}
                          onClick={() => setSettings({ showRomanization: !settings.showRomanization })}
                          icon={<Captions className="h-3.5 w-3.5" />}
                          label={t('pronunciation')}
                        />
                      </div>
                    </div>
                    <div className="ml mt-2 text-[30px] font-bold leading-tight">{ctx.activeNpcLine.text}</div>
                    {showRoman && ctx.activeNpcLine.roman && (
                      <div className="mt-0.5 text-[15px] italic text-forest/60">{ctx.activeNpcLine.roman}</div>
                    )}
                    {showTranslation && ctx.activeNpcLine.meaning && (
                      <div className="mt-1 text-[15px] font-semibold text-forest/75">{ctx.activeNpcLine.meaning}</div>
                    )}
                    {mode === 'immersive' && !revealed && (
                      <div className="mt-1 text-[12px] font-bold text-forest/45">Immersive mode: translation hidden</div>
                    )}
                    <div className="mt-4">
                      <SpeakControls line={ctx.activeNpcLine} speaker={speaker} gender={gender} npcId={npc.id} />
                    </div>
                    {note && <p className="mt-2 text-[11px] font-semibold leading-snug text-forest/50">{note}</p>}
                  </div>

                  {/* Current Turn Objective & Reply Assist */}
                  <div className="rounded-2xl bg-forest p-5 text-cream">
                    <div className="flex items-center justify-between">
                      <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-lime">
                        Step {ctx.turnIndex + 1} of {mission.turns.length} · Your turn
                      </div>
                      <div className="text-[11px] font-bold text-sage">
                        {mode === 'beginner'
                          ? 'Beginner · full support'
                          : mode === 'guided'
                            ? 'Guided · hints on request'
                            : 'Immersive · respond naturally'}
                      </div>
                    </div>
                    {mode !== 'immersive' || revealed ? (
                      <>
                        <div className="mt-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-sage">{t('yourIntention')}</div>
                        <div className="text-[17px] font-semibold">“{turn.reply.intent}”</div>
                      </>
                    ) : (
                      <div className="mt-3 text-[15px] text-cream/80">
                        Respond to {npc.name.split(' ')[0]} in Malayalam however you like. Use a hint if you get stuck.
                      </div>
                    )}
                    {mode === 'beginner' || revealed ? (
                      <div className="mt-3 rounded-xl bg-white/5 p-3 ring-1 ring-white/10">
                        <div className="ml text-[21px] font-bold leading-snug text-lime-bright">{turn.reply.text}</div>
                        {settings.showRomanization && <div className="text-[14px] italic text-cream/70">{turn.reply.roman}</div>}
                        <div className="mt-2.5">
                          <SpeakControls line={{ text: turn.reply.text, roman: turn.reply.roman }} speaker={speaker} npcId="minu" compact tone="dark" />
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3">
                        {mode === 'guided' && (
                          <div className="mb-3 flex flex-wrap gap-1.5">
                            {turn.reply.concepts.map((c) => (
                              <span key={c.label} className="ml rounded-lg bg-white/10 px-2 py-1 text-[13px] font-semibold">
                                {c.target} <span className="font-sans text-sage">· {c.label}</span>
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={revealWithHint}
                            disabled={mode === 'immersive' && hintTokens <= 0}
                            className="btn-ghost inline-flex h-10 items-center gap-2 px-4 text-[14px]"
                          >
                            <Lightbulb className="h-4 w-4 text-sun" />
                            {mode === 'immersive'
                              ? hintTokens > 0
                                ? `Use a hint (${hintTokens} left)`
                                : 'No hints left · get more in Inventory'
                              : 'Show the full sentence'}
                          </button>
                          <button
                            type="button"
                            onClick={askMinuForHint}
                            disabled={loadingHint}
                            className="btn-ghost inline-flex h-10 items-center gap-2 px-4 text-[14px]"
                          >
                            <Sparkles className="h-4 w-4 text-lime" />
                            {loadingHint ? 'Asking Minu…' : 'Ask Minu'}
                          </button>
                        </div>
                        {minuHint && (
                          <div className="mt-2.5 rounded-xl bg-white/10 px-3 py-2 text-[13px] text-lime-bright">
                            {minuHint}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Inline non-blocking feedback banner after a turn */}
                {ctx.lastFeedback && ctx.lastResult && (
                  <div className="mt-3 rounded-2xl border-2 border-forest/15 bg-white/75 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-3">
                      {ctx.lastFeedback.passed ? (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-lime-deep" />
                      ) : (
                        <AlertCircle className="h-5 w-5 shrink-0 text-coral" />
                      )}
                      <div className="min-w-[200px] flex-1 text-[13px]">
                        <span className="font-bold text-forest">You said: </span>
                        <span className="ml font-semibold text-forest">“{ctx.lastFeedback.transcript}”</span>
                        <span className="mx-2 text-forest/30">|</span>
                        <span className="font-semibold text-forest/75">{ctx.lastFeedback.minuLine}</span>
                        {ctx.lastFeedback.grammar && (
                          <span className="ml-2 text-forest/65">· {ctx.lastFeedback.grammar}</span>
                        )}
                      </div>
                      <span className="rounded-full bg-forest px-2.5 py-1 font-display text-[12px] font-bold text-lime">
                        {ctx.lastFeedback.score}/100
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowDetailedFeedback((v) => !v)}
                        className="text-[12px] font-bold text-forest/70 underline hover:text-forest"
                      >
                        {showDetailedFeedback ? 'Hide breakdown' : 'Details'}
                      </button>
                    </div>
                    {showDetailedFeedback && (
                      <div className="mt-3 border-t border-forest/10 pt-3">
                        <FeedbackPanel
                          fb={ctx.lastFeedback}
                          result={ctx.lastResult}
                          speaker={speaker}
                          npcName={npc.name}
                          npcId={npc.id}
                          npcGender={gender}
                        />
                      </div>
                    )}
                  </div>
                )}

                {ctx.errorMessage && (
                  <div className="mt-3 flex items-center gap-2 rounded-xl bg-coral/15 px-4 py-2 text-[13px] font-semibold text-[#b23a2b]">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{ctx.errorMessage}</span>
                  </div>
                )}

                {/* Always-available Microphone & Typed Input Area */}
                <div className="mt-4 flex items-center gap-6 rounded-2xl bg-cream-2/70 px-6 py-4">
                  <div className="w-44 shrink-0">
                    <Minu mood={npcMood === 'talking' ? 'listening' : npcMood} size={78} shadow={false} />
                  </div>
                  <div className="flex-1">
                    {isBusyProcessing ? (
                      <div className="flex flex-col items-center py-4">
                        <div className="flex gap-1.5">
                          {[0, 1, 2].map((i) => (
                            <motion.span
                              key={i}
                              className="h-3 w-3 rounded-full bg-forest"
                              animate={{ y: [0, -8, 0] }}
                              transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.15 }}
                            />
                          ))}
                        </div>
                        <div className="mt-3 font-display text-[15px] font-medium text-forest/70">
                          Minu & {npc.name.split(' ')[0]} are understanding your reply…
                        </div>
                        <button
                          type="button"
                          onClick={cancelProcessing}
                          className="mt-2 text-[12px] font-bold text-forest/55 underline hover:text-forest"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <VoiceInput
                        onResult={onResult}
                        onListeningChange={setListening}
                        onRecordingStart={() => dispatch({ type: 'RECORDING_STARTED' })}
                        onTranscribingStart={() => dispatch({ type: 'TRANSCRIBING_STARTED' })}
                        npcSpeaking={isNpcAudioPlaying}
                        deferTranscription
                        keyterms={missionKeyterms}
                        missionId={mission.id}
                      />
                    )}
                  </div>
                  <div className="w-44 shrink-0 text-right text-[12px] font-semibold leading-relaxed text-forest/55">
                    {ctx.state === 'RETRY' || ctx.attemptsOnTurn > 0
                      ? `Try again (Attempt ${ctx.attemptsOnTurn + 1})`
                      : isNpcAudioPlaying
                        ? 'Listening to NPC…'
                        : 'Your turn to reply!'}
                    <br />
                    Any natural phrasing with the key idea counts.
                    {(!health.sarvamConfigured || !health.geminiConfigured) && (
                      <div className="mt-1 text-[11px] font-bold text-[#9a5b13]">
                        Demo Mode (API key not set) · local/browser fallback
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </motion.div>
  )
}

function Toggle({ on, onClick, icon, label }: { on: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-bold transition ${
        on ? 'bg-forest text-lime' : 'bg-forest/8 text-forest/60 hover:bg-forest/15'
      }`}
      aria-pressed={on}
    >
      {icon} {label}
    </button>
  )
}

function ModeSwitch({ mode, onChange }: { mode: ConversationMode; onChange: (m: ConversationMode) => void }) {
  const modes: { id: ConversationMode; label: string }[] = [
    { id: 'beginner', label: 'Beginner' },
    { id: 'guided', label: 'Guided' },
    { id: 'immersive', label: 'Immersive' },
  ]
  return (
    <div className="flex rounded-xl bg-forest/8 p-1" role="group" aria-label="Conversation difficulty mode">
      {modes.map((m) => (
        <button
          type="button"
          key={m.id}
          aria-pressed={mode === m.id}
          onClick={() => onChange(m.id)}
          className={`h-8 rounded-lg px-3 font-display text-[13px] font-medium transition ${
            mode === m.id ? 'bg-forest text-lime' : 'text-forest/60 hover:text-forest'
          }`}
        >
          {m.label}
        </button>
      ))}
    </div>
  )
}
