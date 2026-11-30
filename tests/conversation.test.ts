import test from 'node:test'
import assert from 'node:assert/strict'
import { MISSIONS } from '../src/data/missions'
import { LOCATIONS, NPCS } from '../src/data/world'
import { NPC_VOICE_PROFILES } from '../supabase/functions/_shared/voices'
import { validateTurnOutcome } from '../supabase/functions/_shared/mission-validator'
import {
  conversationReducer,
  createInitialConversationContext,
  isPlayerInputAllowed,
} from '../src/services/ai/conversationMachine'
import type { Feedback } from '../src/services/ai/evaluate'

test('every NPC and mission has valid voice profile, location, and multi-turn objective integrity', () => {
  const locationIds = new Set(LOCATIONS.map((l) => l.id))

  for (const npc of NPCS) {
    assert.ok(NPC_VOICE_PROFILES[npc.id], `Missing Sarvam voice profile for NPC: ${npc.id}`)
    const mission = MISSIONS.find((m) => m.id === npc.missionId)
    assert.ok(mission, `Missing mission ${npc.missionId} for NPC ${npc.id}`)
    assert.ok(locationIds.has(mission.locationId), `Invalid locationId for mission ${mission.id}`)
    assert.ok(mission.turns.length >= 1, `Mission ${mission.id} must have at least 1 turn`)
    for (const [idx, turn] of mission.turns.entries()) {
      assert.ok(turn.npc.text.trim().length > 0, `Empty NPC text at ${mission.id}[${idx}]`)
      assert.ok(turn.reply.text.trim().length > 0, `Empty reply text at ${mission.id}[${idx}]`)
      assert.ok(turn.reply.concepts.some((c) => c.required), `Mission ${mission.id}[${idx}] needs >=1 required concept`)
    }
  }
  assert.ok(NPC_VOICE_PROFILES.minu, 'Missing Sarvam voice profile for Minu companion')
})

test('conversation state machine enables player mic after every NPC follow-up and prevents premature mission end', () => {
  const teaMission = MISSIONS.find((m) => m.id === 'tea')!
  assert.equal(teaMission.turns.length, 4)

  let ctx = createInitialConversationContext(teaMission)
  assert.equal(ctx.state, 'IDLE')

  // 1. Opening NPC greeting plays and finishes -> WAITING_FOR_PLAYER
  ctx = conversationReducer(ctx, { type: 'NPC_AUDIO_STARTED' })
  assert.equal(ctx.state, 'NPC_SPEAKING')
  assert.equal(isPlayerInputAllowed(ctx.state), false)

  ctx = conversationReducer(ctx, { type: 'NPC_AUDIO_FINISHED' })
  assert.equal(ctx.state, 'WAITING_FOR_PLAYER')
  assert.equal(isPlayerInputAllowed(ctx.state), true)

  // 2. Player speaks Turn 0 ("ഒരു ചായ വേണം.") -> NPC asks sugar follow-up ("പഞ്ചസാര വേണോ?")
  ctx = conversationReducer(ctx, { type: 'RECORDING_STARTED' })
  assert.equal(ctx.state, 'PLAYER_RECORDING')
  ctx = conversationReducer(ctx, { type: 'PROCESSING_TURN' })
  assert.equal(ctx.state, 'EVALUATING')

  const turn0Fb: Feedback = {
    score: 96,
    semanticScore: 100,
    grammarScore: 90,
    passed: true,
    transcript: 'ഒരു ചായ വേണം.',
    meaning: 'I want one tea.',
    matched: [],
    missing: [],
    grammar: 'Great order!',
    context: 'Natural at a Kerala tea stall.',
    pronunciation: null,
    improved: 'എനിക്ക് ഒരു ചായ വേണം.',
    improvedRoman: 'Enikku oru chaaya venam.',
    minuLine: 'Awesome!',
    engine: 'gemini',
    npcReply: 'പഞ്ചസാര വേണോ?',
    npcReplyRoman: 'Panchasaara veno?',
    translatedReply: 'Do you want sugar?',
    currentObjectiveCompleted: true,
    expectsPlayerResponse: true,
    conversationCompleted: false,
    missionCompletionRecommended: false,
    audio: 'AAAA',
    audioMimeType: 'audio/mpeg',
  }

  ctx = conversationReducer(ctx, {
    type: 'TURN_EVALUATED',
    mission: teaMission,
    result: { text: 'ഒരു ചായ വേണം.', confidence: null, source: 'speech' },
    feedback: turn0Fb,
  })
  assert.equal(ctx.turnIndex, 1)
  assert.equal(ctx.activeNpcLine.text, 'പഞ്ചസാര വേണോ?')
  assert.equal(ctx.state, 'NPC_SPEAKING')
  assert.equal(ctx.pendingCompletion, false)

  // Once follow-up NPC audio finishes, player mic MUST be reactivated!
  ctx = conversationReducer(ctx, { type: 'NPC_AUDIO_FINISHED' })
  assert.equal(ctx.state, 'WAITING_FOR_PLAYER')
  assert.equal(isPlayerInputAllowed(ctx.state), true)

  // 3. Player gives incorrect/off-topic reply on Turn 1 -> RETRY state, stays on Turn 1, mic stays active after audio!
  const badFb: Feedback = {
    score: 20,
    semanticScore: 10,
    grammarScore: 30,
    passed: false,
    transcript: 'hello world',
    meaning: 'Off-topic English',
    matched: [],
    missing: [],
    grammar: 'Answer in Malayalam about sugar.',
    context: 'Tell Chechi how much sugar you want.',
    pronunciation: null,
    improved: 'കുറച്ച് മതി.',
    improvedRoman: 'Kurachu mathi.',
    minuLine: 'Try saying കുറച്ച് മതി.',
    engine: 'gemini',
    npcReply: 'പഞ്ചസാര വേണോ, മോനേ?',
    npcReplyRoman: 'Panchasaara veno, mone?',
    translatedReply: 'Do you want sugar, dear?',
    currentObjectiveCompleted: false,
    expectsPlayerResponse: true,
    conversationCompleted: false,
    missionCompletionRecommended: false,
  }
  ctx = conversationReducer(ctx, {
    type: 'TURN_EVALUATED',
    mission: teaMission,
    result: { text: 'hello world', confidence: null, source: 'typed' },
    feedback: badFb,
  })
  assert.equal(ctx.turnIndex, 1)
  assert.equal(ctx.attemptsOnTurn, 1)
  ctx = conversationReducer(ctx, { type: 'NPC_AUDIO_FINISHED' })
  assert.equal(ctx.state, 'RETRY')
  assert.equal(isPlayerInputAllowed(ctx.state), true)

  // 4. Complete Turns 1, 2 (പഴംപൊരി), and 3 -> reaches MISSION_COMPLETED cleanly after closing audio
  for (const [idx, text] of [
    [1, 'കുറച്ച് പഞ്ചസാര മതി.'],
    [2, 'ഒരു പഴംപൊരി കൂടി വേണം.'],
    [3, 'ഇതാ, നന്ദി ചേച്ചി!'],
  ] as const) {
    const isLast = idx === 3
    ctx = conversationReducer(ctx, {
      type: 'TURN_EVALUATED',
      mission: teaMission,
      result: { text, confidence: null, source: 'speech' },
      feedback: {
        ...turn0Fb,
        transcript: text,
        npcReply: isLast ? 'ശരി, ഇപ്പോൾ തരാം!' : 'വേറെ എന്തെങ്കിലും വേണോ?',
        expectsPlayerResponse: !isLast,
        conversationCompleted: isLast,
        missionCompletionRecommended: isLast,
      },
    })
    ctx = conversationReducer(ctx, { type: 'NPC_AUDIO_FINISHED' })
  }

  assert.equal(ctx.state, 'MISSION_COMPLETED')
  assert.equal(ctx.completedObjectiveIds.length, 4)

  // Player can also choose "Keep chatting" from MISSION_COMPLETED
  ctx = conversationReducer(ctx, { type: 'CONTINUE_CHAT' })
  assert.equal(ctx.state, 'WAITING_FOR_PLAYER')
  assert.equal(isPlayerInputAllowed(ctx.state), true)
})

test('mission validator blocks premature completion across all multi-turn story missions', () => {
  for (const mission of MISSIONS.filter((m) => m.turns.length > 1)) {
    const objectives = mission.turns.map((t, i) => ({
      id: `turn-${i}`,
      intent: t.reply.intent,
      completed: false,
    }))
    const outcome = validateTurnOutcome({
      transcript: mission.turns[0].reply.text,
      missionId: mission.id,
      currentObjectiveId: 'turn-0',
      objectives,
      turnIndex: 0,
      totalTurns: mission.turns.length,
      concepts: mission.turns[0].reply.concepts,
      gemini: {
        npcReply: 'ശരി.',
        npcReplyRoman: 'Shari.',
        translatedReply: 'Okay.',
        correctedSentence: mission.turns[0].reply.text,
        correctedSentenceRoman: mission.turns[0].reply.roman,
        meaning: mission.turns[0].reply.intent,
        grammarFeedback: 'Good.',
        contextFeedback: 'Good.',
        minuTip: 'Nice!',
        suggestedHint: '',
        matchedConceptLabels: mission.turns[0].reply.concepts.map((c) => c.label),
        missingConceptLabels: [],
        semanticScore: 100,
        grammarScore: 100,
        isCorrect: true,
        currentObjectiveCompleted: true,
        // Even if Gemini erroneously tries to end the conversation on turn 0:
        expectsPlayerResponse: false,
        conversationCompleted: true,
        missionCompletionRecommended: true,
        nextObjectiveId: '',
      },
    })

    assert.equal(outcome.currentObjectiveCompleted, true)
    assert.equal(outcome.expectsPlayerResponse, true, `${mission.id} must still expect player response on turn 0`)
    assert.equal(outcome.conversationCompleted, false, `${mission.id} must NOT complete on turn 0`)
    assert.equal(outcome.missionCompletionRecommended, false)
    assert.equal(outcome.nextObjectiveId, 'turn-1')
  }
})
