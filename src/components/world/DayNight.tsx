import { useEffect, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Sky, Stars } from '@react-three/drei'
import * as THREE from 'three'
import { useGame } from '@/store/game'
import { DAY_LENGTH, PRESET_HOURS, isNight, timeState } from '@/systems/time'
import { playerState } from '@/systems/playerState'

const c = (hex: string) => new THREE.Color(hex)
const FOG_DAY = c('#cfe2df')
const FOG_DUSK = c('#f0b48a')
const FOG_NIGHT = c('#121d33')
const SUN_LOW = c('#ffae63')
const SUN_HIGH = c('#fff3dc')
const MOON = c('#8fa8ff')
const SKY_DAY = c('#cfe8ff')
const SKY_NIGHT = c('#24345c')

// Reusable scratch vectors/colors to avoid per-frame allocations in useFrame
const _dir = new THREE.Vector3()
const _lightDir = new THREE.Vector3()
const _sunPos = new THREE.Vector3()
const _colorTmp = new THREE.Color()
const _fogTmp = new THREE.Color()

export function DayNight({ shadows, shadowSize }: { shadows: boolean; shadowSize: number }) {
  const sun = useRef<THREE.DirectionalLight>(null)
  const hemi = useRef<THREE.HemisphereLight>(null)
  const sky = useRef<THREE.Mesh>(null)
  const { scene } = useThree()
  const [night, setNight] = useState(isNight(timeState.hours))
  const timeMode = useGame((s) => s.settings.timeMode)

  useEffect(() => {
    scene.fog = new THREE.Fog(FOG_DAY.clone(), 45, 150)
    if (sun.current) scene.add(sun.current.target)
    return () => {
      scene.fog = null
    }
  }, [scene])

  useFrame((_, dt) => {
    if (timeMode === 'auto') timeState.hours = (timeState.hours + (dt * 24) / DAY_LENGTH) % 24
    else {
      const target = PRESET_HOURS[timeMode]
      timeState.hours += (target - timeState.hours) * Math.min(1, dt * 2)
    }
    const h = timeState.hours
    const elev = Math.sin(((h - 6) / 12) * Math.PI)
    const e = elev * 1.15
    const az = (h / 24) * Math.PI * 2 + 0.6
    _dir.set(Math.cos(az) * Math.cos(e), Math.sin(e), Math.sin(az) * Math.cos(e))
    const day = THREE.MathUtils.smoothstep(elev, -0.12, 0.3)
    const dusk = THREE.MathUtils.clamp(1 - Math.abs(elev - 0.08) / 0.28, 0, 1)

    if (sun.current) {
      const light = sun.current
      if (elev > -0.05) {
        _lightDir.copy(_dir)
      } else {
        _lightDir.copy(_dir).multiplyScalar(-1)
        _lightDir.y = Math.max(0.5, -_dir.y)
      }
      light.position.set(playerState.x + _lightDir.x * 60, Math.max(8, _lightDir.y * 60), playerState.z + _lightDir.z * 60)
      light.target.position.set(playerState.x, 0, playerState.z)
      light.target.updateMatrixWorld()
      light.intensity = elev > -0.05 ? 0.2 + day * 2.6 : 0.45
      if (elev > -0.05) {
        _colorTmp.copy(SUN_LOW).lerp(SUN_HIGH, THREE.MathUtils.smoothstep(elev, 0.05, 0.55))
        light.color.copy(_colorTmp)
      } else {
        light.color.copy(MOON)
      }
    }
    if (hemi.current) {
      hemi.current.intensity = 0.45 + day * 0.85
      _colorTmp.copy(SKY_NIGHT).lerp(SKY_DAY, day)
      hemi.current.color.copy(_colorTmp)
    }
    if (scene.fog instanceof THREE.Fog) {
      _fogTmp.copy(FOG_NIGHT).lerp(FOG_DAY, day).lerp(FOG_DUSK, dusk * 0.75)
      scene.fog.color.copy(_fogTmp)
    }
    if (sky.current) {
      const u = (sky.current.material as THREE.ShaderMaterial).uniforms
      _sunPos.copy(_dir).multiplyScalar(100)
      u.sunPosition.value.copy(_sunPos)
    }
    const n = isNight(h)
    if (n !== night) setNight(n)
  })

  return (
    <>
      <Sky ref={sky as never} distance={450000} turbidity={6} rayleigh={1.6} mieCoefficient={0.006} mieDirectionalG={0.85} />
      {night && <Stars radius={180} depth={40} count={2500} factor={5} fade speed={0.6} />}
      <hemisphereLight ref={hemi} args={['#cfe8ff', '#4a5a32', 1]} />
      <directionalLight
        ref={sun}
        castShadow={shadows}
        shadow-mapSize={[shadowSize, shadowSize]}
        shadow-camera-left={-40}
        shadow-camera-right={40}
        shadow-camera-top={40}
        shadow-camera-bottom={-40}
        shadow-camera-near={1}
        shadow-camera-far={160}
        shadow-bias={-0.0006}
        shadow-normalBias={0.04}
      />
    </>
  )
}
