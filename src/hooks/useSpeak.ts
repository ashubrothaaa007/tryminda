import { useCallback, useEffect, useRef, useState } from 'react'
import { playBase64Audio, speak, stopSpeaking, type TtsResult } from '@/services/voice/tts'
import { useGame } from '@/store/game'
import { LANGUAGES } from '@/data/languages'

export function useSpeak() {
  const [speakingKey, setSpeakingKey] = useState<string | null>(null)
  const [loadingKey, setLoadingKey] = useState<string | null>(null)
  const [engine, setEngine] = useState<TtsResult['engine'] | null>(null)
  const mounted = useRef(true)
  const playSeq = useRef(0)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      playSeq.current += 1
      stopSpeaking()
    }
  }, [])

  const play = useCallback(
    async (
      line: { text: string; roman: string },
      opts: { slow?: boolean; key?: string; gender?: 'm' | 'f'; npcId?: string } = {},
    ): Promise<TtsResult> => {
      const seq = ++playSeq.current
      const { settings, profile } = useGame.getState()
      const key = opts.key ?? line.text + (opts.slow ? ':slow' : '')
      setLoadingKey(key)
      setSpeakingKey(key)
      try {
        const res = await speak({
          text: line.text,
          roman: line.roman,
          tag: LANGUAGES[profile.targetLang].speechTag,
          rate: settings.voiceRate * (opts.slow ? 0.65 : 1),
          volume: Math.max(0.05, settings.volume),
          gender: opts.gender,
          npcId: opts.npcId,
          proficiency: profile.difficulty,
          slow: opts.slow,
        })
        if (mounted.current && seq === playSeq.current) {
          setEngine(res.engine)
        }
        return res
      } finally {
        if (mounted.current && seq === playSeq.current) {
          setLoadingKey(null)
          setSpeakingKey(null)
        }
      }
    },
    [],
  )

  const playGeneratedAudio = useCallback(
    async (base64: string, mimeType: string, key = 'npc-reply'): Promise<boolean> => {
      if (!base64) return false
      const seq = ++playSeq.current
      const { settings } = useGame.getState()
      setSpeakingKey(key)
      try {
        const ok = await playBase64Audio(base64, mimeType, Math.max(0.05, settings.volume))
        if (mounted.current && seq === playSeq.current && ok) setEngine('sarvam')
        return ok
      } finally {
        if (mounted.current && seq === playSeq.current) {
          setSpeakingKey(null)
        }
      }
    },
    [],
  )

  const stop = useCallback(() => {
    playSeq.current += 1
    stopSpeaking()
    setLoadingKey(null)
    setSpeakingKey(null)
  }, [])

  return { play, playGeneratedAudio, speakingKey, loadingKey, engine, stop }
}

export const engineNote = (engine: TtsResult['engine'] | null) =>
  engine === 'browser-approx'
    ? 'Sarvam TTS was unavailable and no native Malayalam browser voice is installed, so audio uses the pronunciation guide.'
    : engine === 'browser-native'
      ? 'Using browser speech synthesis fallback.'
      : engine === 'none'
        ? 'Audio playback is unavailable in this browser. Use the pronunciation guide.'
        : null
