"use client"

import { useEffect, useRef } from "react"
import { animateMobomLogo, DOT_GRID, SQUARE_GRID, type MobomLogoMotion } from "@/lib/mobom-logo-motion"

export type { MobomLogoMotion } from "@/lib/mobom-logo-motion"

interface MobomLogoProps {
  size?: number
  motion?: MobomLogoMotion
  playId?: number
  pause?: boolean
  className?: string
}

export function MobomLogo({ size = 36, motion = "orbit", playId = 0, pause = false, className }: MobomLogoProps) {
  // At this size individual dots still read clearly on a regular-density display.
  const square = size < 30
  const grid = square ? SQUARE_GRID : DOT_GRID
  const marks = useRef<SVGGElement>(null)
  const handledPlayId = useRef(playId)

  useEffect(() => {
    if (handledPlayId.current === playId) return
    handledPlayId.current = playId

    const group = marks.current
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)")
    if (pause || preference.matches || document.hidden || !group) return
    if (typeof group.animate !== "function") return

    const animations = animateMobomLogo(group, grid, motion)

    function stopWatching() {
      preference.removeEventListener("change", stopIfInactive)
      document.removeEventListener("visibilitychange", stopIfInactive)
    }

    function stop() {
      stopWatching()
      animations.forEach((animation) => animation.cancel())
    }

    function stopIfInactive() {
      if (document.hidden || preference.matches) stop()
    }

    preference.addEventListener("change", stopIfInactive)
    document.addEventListener("visibilitychange", stopIfInactive)
    void animations[0]?.finished.then(stopWatching, stopWatching)
    return stop
  }, [grid, motion, pause, playId])

  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size * 326 / 118}
      height={size * 120 / 118}
      viewBox="0 0 326 120"
      fill="currentColor"
      focusable="false"
    >
      <g ref={marks} transform="translate(1 1) scale(1.18)" data-mobom-mark={square ? "square" : "dots"}>
        {grid.tiles.map(({ column, row, color, zone }) => {
          const cx = (column + 0.5) * grid.unit
          const cy = (row + 0.5) * grid.unit
          const radius = grid.diameter / 2
          const props = { fill: color, opacity: zone === 4 ? 0 : 1, style: { transformBox: "fill-box", transformOrigin: "center" } as const }
          const key = row * grid.size + column
          return square
            ? <rect key={key} x={cx - radius} y={cy - radius} width={grid.diameter} height={grid.diameter} {...props} />
            : <circle key={key} cx={cx} cy={cy} r={radius} {...props} />
        })}
      </g>
      <g transform="translate(145 10)" fillRule="evenodd">
        <path d="M13 6H71Q76.5 6 76.5 11.5V49.5Q76.5 55 71 55H13Q7.5 55 7.5 49.5V11.5Q7.5 6 13 6ZM22 19V42H62V19ZM34.5 62H49.5V79H84V92H0V79H34.5Z" />
        <path d="M103 2H117.5V9.5H154.5V2H169V33Q169 38 164 38H143V44.5H181V56H91V44.5H129V38H108Q103 38 103 33ZM117.5 19.5V27.5H154.5V19.5Z M108 62H164Q169 62 169 67V94Q169 99 164 99H108Q103 99 103 94V67Q103 62 108 62ZM117.5 73.5V87.5H154.5V73.5Z" />
      </g>
    </svg>
  )
}
