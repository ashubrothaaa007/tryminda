export type ProficiencyLevel = 'beginner' | 'basic' | 'intermediate' | 'advanced'

export interface NpcVoiceProfile {
  id: string
  role: string
  speaker: string
  gender: 'm' | 'f'
  description: string
}

/**
 * Verified Sarvam `bulbul:v4-flash` persona speakers mapped to MINDA characters.
 */
export const NPC_VOICE_PROFILES: Record<string, NpcVoiceProfile> = {
  raju: {
    id: 'raju',
    role: 'Auto driver',
    speaker: 'gokul_ta_narration',
    gender: 'm',
    description: 'Warm, grounded South Indian male voice for Raju Bhai at the auto stand',
  },
  ammini: {
    id: 'ammini',
    role: 'Tea shop owner',
    speaker: 'kavitha_te_conversation',
    gender: 'f',
    description: 'Friendly, welcoming South Indian female voice for Ammini Chechi',
  },
  kunjappan: {
    id: 'kunjappan',
    role: 'Fruit vendor',
    speaker: 'vijay_ta_narration',
    gender: 'm',
    description: 'Seasoned, lively market vendor voice for Kunjappan',
  },
  rafeeq: {
    id: 'rafeeq',
    role: 'Bus conductor',
    speaker: 'aravind_ta_ads',
    gender: 'm',
    description: 'Brisk, clear voice for Rafeeq on the KSRTC route',
  },
  thomas: {
    id: 'thomas',
    role: 'Station master',
    speaker: 'chetan_kn_conversation',
    gender: 'm',
    description: 'Calm, courteous official voice for Thomas Sir at Ernakulam Junction',
  },
  shaji: {
    id: 'shaji',
    role: 'Hotel owner',
    speaker: 'tarun_te_narration',
    gender: 'm',
    description: 'Hospitality-focused male voice for Shaji at Hotel Malabar',
  },
  mary: {
    id: 'mary',
    role: 'Nurse',
    speaker: 'chaitra_kn_conversation',
    gender: 'f',
    description: 'Gentle, reassuring female voice for Sister Mary at the clinic',
  },
  ammachi: {
    id: 'ammachi',
    role: 'Neighbour',
    speaker: 'pooja_te_conversation',
    gender: 'f',
    description: 'Warm elder-neighbour female voice for Ammachi',
  },
  minu: {
    id: 'minu',
    role: 'Fox companion & tutor',
    speaker: 'ishita_enhi_companion',
    gender: 'f',
    description: 'Encouraging, articulate companion tutor voice for Minu',
  },
}

const VALID_SPEAKERS = new Set<string>(Object.values(NPC_VOICE_PROFILES).map((p) => p.speaker))

export function resolveVoiceSpeaker(opts: {
  npcId?: string
  speaker?: string
  gender?: 'm' | 'f'
  languageCode?: string
}): string {
  if (opts.speaker && VALID_SPEAKERS.has(opts.speaker)) {
    return opts.speaker
  }
  if (opts.npcId) {
    const profile = NPC_VOICE_PROFILES[opts.npcId.toLowerCase()]
    if (profile) return profile.speaker
  }
  if (opts.languageCode === 'hi-IN') {
    return opts.gender === 'f' ? 'ritu_hi_conversation' : 'aditya_hi_conversational'
  }
  if (opts.languageCode === 'ta-IN') {
    return opts.gender === 'f' ? 'kavitha_te_conversation' : 'gokul_ta_narration'
  }
  if (opts.languageCode === 'kn-IN') {
    return opts.gender === 'f' ? 'chaitra_kn_conversation' : 'chetan_kn_conversation'
  }
  if (opts.languageCode === 'te-IN') {
    return opts.gender === 'f' ? 'kavitha_te_conversation' : 'tarun_te_narration'
  }
  return opts.gender === 'f' ? 'ishita_enhi_companion' : 'gokul_ta_narration'
}

export function resolvePace(opts: {
  pace?: number
  proficiency?: ProficiencyLevel
  slow?: boolean
}): number {
  if (opts.slow) return 0.65
  let base = opts.pace
  if (typeof base !== 'number' || !Number.isFinite(base)) {
    switch (opts.proficiency) {
      case 'beginner':
        base = 0.8
        break
      case 'basic':
        base = 0.85
        break
      case 'intermediate':
        base = 0.95
        break
      case 'advanced':
        base = 1.05
        break
      default:
        base = 0.9
    }
  }
  return Math.max(0.5, Math.min(2.0, Number(base.toFixed(2))))
}

const SARVAM_TTS_LANGS = [
  'bn-IN', 'en-IN', 'gu-IN', 'hi-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN',
]

const SARVAM_STT_LANGS = [
  'unknown', 'hi-IN', 'bn-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN',
  'en-IN', 'gu-IN', 'as-IN', 'ur-IN', 'ne-IN', 'kok-IN', 'ks-IN', 'sd-IN', 'sa-IN', 'sat-IN',
  'mni-IN', 'brx-IN', 'mai-IN', 'doi-IN',
]

export function resolveSarvamTtsLanguage(tag?: string): string | null {
  if (!tag) return 'ml-IN'
  if (SARVAM_TTS_LANGS.includes(tag)) return tag
  const short = tag.split('-')[0].toLowerCase()
  return SARVAM_TTS_LANGS.find((l) => l.toLowerCase().startsWith(`${short}-`)) ?? null
}

export function resolveSarvamSttLanguage(tag?: string): string {
  if (!tag || tag === 'auto' || tag === 'unknown') return 'unknown'
  if (SARVAM_STT_LANGS.includes(tag)) return tag
  const short = tag.split('-')[0].toLowerCase()
  return SARVAM_STT_LANGS.find((l) => l.toLowerCase().startsWith(`${short}-`)) ?? 'unknown'
}
