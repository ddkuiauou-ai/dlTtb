export type MobomLogoMotion =
  | "orbit"
  | "sequence-clockwise"
  | "sequence-reading"
  | "colors"
  | "slide"
  | "tile-orbit"

type GridSize = 3 | 8
type Point = readonly [column: number, row: number]

const MOBOM_SQUARE_COLORS = [
  "#FF504B", "#E87C20", "#5CD862",
  "#FF388E", "#FFCA18", "#26C173",
  "#AE49E7", "#404CF3", "#0997FF",
] as const

const DOT_COLORS = [
  "#FF504B", "#FF573E", "#FF672E", "#E45931", "#E87C20", "#F3B516", "#E4B318", "#5CD862",
  "#FF375B", "#FF4F4B", "#FF5C39", "#FF9D2C", "#FFBF1B", "#E8B018", "#75D64F", "#96C234",
  "#F3317F", "#E82F7A", "#E53164", "#FC682A", "#FFC815", "#66D75A", "#47D355", "#5FC149",
  "#FF388E", "#FF4480", "#F73185", "#F83551", "#9CD035", "#2FCB68", "#24C77C", "#26C173",
  "#E337B5", "#BB38C9", "#BE3BD2", "#7F3DE2", "#029AE0", "#0CAD9D", "#08B9B4", "#10B89A",
  "#A53BD8", "#8F3CDA", "#B04BE6", "#6C49EF", "#2B63FF", "#0498CD", "#11A6F8", "#11ACE5",
  "#B040E4", "#B74EE5", "#4E41E1", "#674FF1", "#285AFF", "#147FFF", "#019BF1", "#02A4E9",
  "#AE49E7", "#663EE4", "#5B42ED", "#404CF3", "#1F60F2", "#0981EA", "#0B8AFD", "#0997FF",
] as const

const CLOCKWISE = [0, 1, 2, 5, 8, 7, 6, 3]
const READING = [0, 1, 2, 3, 5, 6, 7, 8]
const DIRECTIONS: readonly Point[] = [[1, 0], [0, 1], [-1, 0], [0, -1]]
const CELL_EASING = "cubic-bezier(0.4, 0, 0.2, 1)"
const STOP = "steps(1, end)"
const MARK_SCALE = 0.958

interface Tile {
  column: number
  row: number
  zone: number
  color: string
}

function makeGrid(size: GridSize, colors: readonly string[]) {
  const opening = size === 3 ? 1 : 2
  const middle = (size - opening) / 2
  const zone = (cell: number) => cell < middle ? 0 : cell < middle + opening ? 1 : 2
  const tiles = colors.map((color, index) => {
    const column = index % size
    const row = Math.floor(index / size)
    return { column, row, color, zone: zone(row) * 3 + zone(column) }
  })
  return { size, middle, opening, tiles, unit: 100 / size, diameter: MARK_SCALE * 100 / size }
}

export const SQUARE_GRID = makeGrid(3, MOBOM_SQUARE_COLORS)
export const DOT_GRID = makeGrid(8, DOT_COLORS)
type Grid = typeof SQUARE_GRID

function perimeter(start: number, end: number): Point[] {
  const path: Point[] = []
  for (let cell = start; cell < end; cell++) path.push([cell, start])
  for (let cell = start; cell < end; cell++) path.push([end, cell])
  for (let cell = end; cell > start; cell--) path.push([cell, end])
  for (let cell = end; cell > start; cell--) path.push([start, cell])
  return path
}

function openingPath(grid: Grid): Point[] {
  const positions = perimeter(0, grid.size - grid.opening)
  // The opening leaves the left edge halfway up and moves to the center.
  positions.length -= grid.middle - 1
  for (let column = 1; column < grid.middle; column++) {
    positions.push([column, grid.middle])
  }
  return positions
}

function orbitFrames(tile: Tile, grid: Grid, path: Point[]): Keyframe[] {
  const frames: Keyframe[] = [{ offset: 0, opacity: 1, easing: STOP }]
  let lastOpacity = 1
  path.forEach(([left, top], index) => {
    const inOpening = tile.column >= left && tile.column < left + grid.opening
      && tile.row >= top && tile.row < top + grid.opening
    const opacity = inOpening ? 0 : 1
    if (opacity !== lastOpacity) {
      frames.push({ offset: 0.1 + 0.8 * index / path.length, opacity, easing: STOP })
      lastOpacity = opacity
    }
  })
  const restingOpacity = tile.zone === 4 ? 0 : 1
  frames.push({ offset: 0.9, opacity: restingOpacity, easing: STOP })
  frames.push({ offset: 1, opacity: restingOpacity })
  return frames
}

function sequenceFrames(tile: Tile, order: number[]): Keyframe[] {
  const start = 0.1 + order.indexOf(tile.zone) * 0.1
  const muted = 0.36
  return [
    { offset: 0, opacity: 1 },
    { offset: 0.07, opacity: muted },
    { offset: start, opacity: muted },
    { offset: start + 0.025, opacity: 1 },
    { offset: start + 0.075, opacity: 1 },
    { offset: start + 0.1, opacity: muted },
    { offset: 0.93, opacity: muted },
    { offset: 1, opacity: 1 },
  ]
}

function mixColor(original: string, target: string, amount: number): string {
  const channels = [1, 3, 5].map((index) => {
    const from = parseInt(original.slice(index, index + 2), 16)
    const to = parseInt(target.slice(index, index + 2), 16)
    return Math.round(from + (to - from) * amount).toString(16).padStart(2, "0")
  })
  return `#${channels.join("")}`
}

function colorFrames(tile: Tile, grid: Grid): Keyframe[] {
  const index = CLOCKWISE.indexOf(tile.zone)
  return [
    { offset: 0, fill: tile.color, easing: CELL_EASING },
    ...CLOCKWISE.slice(1).map((_, indexAfterStart) => {
      const step = indexAfterStart + 1
      const incomingZone = CLOCKWISE[(index - step + CLOCKWISE.length) % CLOCKWISE.length]
      return {
        offset: step / CLOCKWISE.length,
        fill: mixColor(tile.color, MOBOM_SQUARE_COLORS[incomingZone], grid.size === 3 ? 1 : 0.88),
        easing: CELL_EASING,
      }
    }),
    { offset: 1, fill: tile.color },
  ]
}

function translation(x: number, y: number): string {
  return `translate(${x}px, ${y}px)`
}

function slideFrames(tile: Tile, grid: Grid): Keyframe[] {
  const start = grid.middle
  const end = start + grid.opening
  const insideColumn = tile.column >= start && tile.column < end
  const insideRow = tile.row >= start && tile.row < end
  const edge = [
    insideRow && tile.column === end,
    insideColumn && tile.row === end,
    insideRow && tile.column === start - 1,
    insideColumn && tile.row === start - 1,
  ].indexOf(true)
  if (edge < 0) return []

  const [dx, dy] = DIRECTIONS[edge]
  const distance = grid.opening * grid.unit
  const rest = "translate(0px, 0px)"
  return [
    { offset: 0, transform: rest },
    { offset: edge / 4, transform: rest, easing: CELL_EASING },
    { offset: (edge + 0.5) / 4, transform: translation(-dx * distance, -dy * distance), easing: CELL_EASING },
    { offset: (edge + 1) / 4, transform: rest },
    { offset: 1, transform: rest },
  ]
}

function tileOrbitFrames(tile: Tile, grid: Grid, paths: Point[][]): Keyframe[] {
  const layer = Math.min(tile.column, tile.row, grid.size - 1 - tile.column, grid.size - 1 - tile.row)
  const path = paths[layer]
  const start = path.findIndex(([column, row]) => column === tile.column && row === tile.row)
  const frames: Keyframe[] = []
  const transform = (column: number, row: number) => translation(
    (column - tile.column) * grid.unit, (row - tile.row) * grid.unit,
  )

  for (let step = 0; step < path.length; step++) {
    const index = (start + step) % path.length
    const [x, y] = path[index]
    const [nextX, nextY] = path[(index + 1) % path.length]
    frames.push({ offset: step / path.length, transform: transform(x, y), easing: CELL_EASING })
    // Slightly shrink the tiles on the two edges that share a corner.
    const edgeLength = path.length / 4
    if (index % edgeLength === 0 || (index + 1) % edgeLength === 0) {
      const middle = transform((x + nextX) / 2, (y + nextY) / 2)
      frames.push({ offset: (step + 0.5) / path.length, transform: `${middle} scale(0.5)`, easing: CELL_EASING })
    }
  }
  frames.push({ offset: 1, transform: transform(tile.column, tile.row) })
  return frames
}

export function animateMobomLogo(group: SVGGElement, grid: Grid, motion: MobomLogoMotion): Animation[] {
  const path = motion === "orbit" ? openingPath(grid) : []
  const layers = motion === "tile-orbit"
    ? Array.from({ length: grid.middle }, (_, layer) => perimeter(layer, grid.size - 1 - layer))
    : []
  const duration = {
    orbit: 1500,
    "sequence-clockwise": 1100,
    "sequence-reading": 1100,
    colors: 1250,
    slide: 1400,
    "tile-orbit": grid.size === 3 ? 2200 : 3200,
  }[motion]

  return Array.from(group.children).flatMap((mark, index) => {
    const tile = grid.tiles[index]
    if (tile.zone === 4 && motion !== "orbit") return []

    let frames: Keyframe[]
    switch (motion) {
      case "orbit":
        frames = orbitFrames(tile, grid, path)
        break
      case "sequence-clockwise":
        frames = sequenceFrames(tile, CLOCKWISE)
        break
      case "sequence-reading":
        frames = sequenceFrames(tile, READING)
        break
      case "colors":
        frames = colorFrames(tile, grid)
        break
      case "slide":
        frames = slideFrames(tile, grid)
        break
      case "tile-orbit":
        frames = tileOrbitFrames(tile, grid, layers)
        break
    }
    return frames.length ? [mark.animate(frames, { duration })] : []
  })
}
