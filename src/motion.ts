import { finite, vector, type Vec3 } from "./math.js"
import type { Track } from "./scene.js"

export interface MotionSample {
  /** Elapsed seconds from the start frame. */
  time: number
  position: readonly [number, number, number]
  /** Optional XYZ Euler rotation about +X in radians, for +Y forward motion. */
  pitch?: number
  /** Optional XYZ Euler rotation about +Y in radians. */
  roll?: number
  /** Rotation about +Z in radians. */
  yaw: number
}

export interface MotionOptions {
  /** Frames per second, matching the target scene. Defaults to 24. */
  fps?: number
  /** Frame for time zero. Defaults to 1. */
  start?: number
  /** Wrapped headings follow the shortest arc. Continuous angles retain full turns. */
  yawMode?: "wrapped" | "continuous"
}

/** Convert timestamped motion into independent location and Euler rotation tracks. */
export function bakeMotion(
  samples: readonly MotionSample[],
  { fps = 24, start = 1, yawMode = "wrapped" }: MotionOptions = {},
): { location: Track; rotation: Track } {
  finite(fps, "fps", 1, 32767)
  finite(start, "start", -1048574, 1048574)
  if (yawMode !== "wrapped" && yawMode !== "continuous") throw new RangeError("Unknown yaw mode")
  if (!Array.isArray(samples) || !samples.length) throw new TypeError("Expected at least one motion sample")
  const location: Track = { keys: [] }
  const rotation: Track = { keys: [] }
  let previous = -Infinity
  let yaw = 0
  let lastAngle = 0
  for (const sample of samples) {
    if (!sample) throw new TypeError("Expected a motion sample")
    const frame = finite(start + finite(sample.time, "sample time", 0) * fps, "keyframe", -1048574, 1048574)
    if (frame <= previous) throw new RangeError("Sample times must increase strictly")
    const angle = finite(sample.yaw, "sample yaw")
    const point = vector(sample.position as Vec3, "sample position")
    if (previous === -Infinity || yawMode === "continuous") yaw = angle
    else {
      const delta = finite(angle - lastAngle, "yaw change")
      yaw += Math.atan2(Math.sin(delta), Math.cos(delta))
    }
    location.keys.push({ frame, value: [...point] })
    const pitch = sample.pitch === undefined ? 0 : finite(sample.pitch, "sample pitch")
    const roll = sample.roll === undefined ? 0 : finite(sample.roll, "sample roll")
    rotation.keys.push({ frame, value: [pitch, roll, yaw] })
    previous = frame
    lastAngle = angle
  }
  return { location, rotation }
}
