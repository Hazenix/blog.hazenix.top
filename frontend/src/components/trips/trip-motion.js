const RADIANS = Math.PI / 180
const MERCATOR_LATITUDE_LIMIT = 85.05112878
const DAY_INTRO_MS = 1400

const validCoordinates = (point) => Array.isArray(point) && point.length === 2
  && point.every(Number.isFinite) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90

const samePoint = (first, second) => first[0] === second?.[0] && first[1] === second?.[1]
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

function project([longitude, latitude]) {
  const clamped = clamp(latitude, -MERCATOR_LATITUDE_LIMIT, MERCATOR_LATITUDE_LIMIT)
  return [longitude, Math.asinh(Math.tan(clamped * RADIANS)) / RADIANS]
}

function geometryFor(path) {
  const projected = path.map(project)
  const distances = [0]

  for (let index = 1; index < projected.length; index++) {
    const previous = projected[index - 1]
    const current = projected[index]
    const length = Math.hypot(current[0] - previous[0], current[1] - previous[1])
    distances.push(distances[index - 1] + length)
  }

  return { projected, distances, length: distances.at(-1) }
}

function coordinatesAt(leg, fraction) {
  if (fraction <= 0 || leg.length === 0) return leg.path[0]
  if (fraction >= 1) return leg.path.at(-1)

  const distance = leg.length * fraction
  const end = leg.distances.findIndex((value) => value >= distance)
  const [startX, startY] = leg.projected[end - 1]
  const [endX, endY] = leg.projected[end]
  const segmentFraction = (distance - leg.distances[end - 1]) / (leg.distances[end] - leg.distances[end - 1])
  const longitude = startX + (endX - startX) * segmentFraction
  const projectedLatitude = startY + (endY - startY) * segmentFraction
  return [longitude, Math.atan(Math.sinh(projectedLatitude * RADIANS)) / RADIANS]
}

export function createTripMotion(trip) {
  const stops = (trip?.days ?? []).flatMap((day) => (day.stops ?? []).map((stop, index) => ({
    ...stop,
    dayId: day.id,
    dayDate: day.date,
    number: index + 1,
    coordinates: validCoordinates(stop.coordinates) ? stop.coordinates : null
  }))).map((stop, index) => ({ ...stop, index }))
  const savedLegs = new Map((trip?.legs ?? []).map((leg) => [leg.from, leg]))
  const outgoing = new Map()
  const stopPositions = new Map()
  const legs = []
  const path = []
  let totalLength = 0

  for (const stop of stops) {
    stopPositions.set(stop.id, { coordinates: stop.coordinates, distance: totalLength })
    const nextStop = stops[stop.index + 1]
    if (!stop.coordinates || !nextStop?.coordinates) continue

    // 一段路只跟随原本的两个相邻站点，调整顺序后旧轨迹不会串到别的站。
    const saved = savedLegs.get(stop.id)
    const savedLeg = saved?.to === nextStop.id ? saved : undefined
    const supplied = savedLeg?.path
    const hasPath = Array.isArray(supplied) && supplied.length >= 2 && supplied.every(validCoordinates)
    const points = [stop.coordinates, ...(hasPath ? supplied : []), nextStop.coordinates]
      .filter((point, index, values) => !samePoint(point, values[index - 1]))
    const geometry = geometryFor(points)
    const leg = {
      ...geometry,
      from: stop.id,
      to: nextStop.id,
      dayId: stop.dayId,
      mode: savedLeg?.mode,
      approximate: savedLeg?.approximate === true || !hasPath,
      path: points,
      startDistance: totalLength
    }

    legs.push(leg)
    outgoing.set(stop.id, leg)
    totalLength += leg.length
    for (const point of points) {
      if (!samePoint(point, path.at(-1))) path.push(point)
    }
  }

  // 标记位置和 MapLibre 的 line-progress 共用投影长度，动线不会落在图标前面。
  function stopCursor(stopId) {
    const stop = stopPositions.get(stopId)
    if (!stop?.coordinates) return null
    return { coordinates: stop.coordinates, progress: totalLength ? stop.distance / totalLength : 0 }
  }

  function cursorBetween(fromStopId, fraction) {
    const leg = outgoing.get(fromStopId)
    if (!leg?.length) return stopCursor(fromStopId)

    const progress = clamp(fraction, 0, 1)
    return {
      coordinates: coordinatesAt(leg, progress),
      mode: progress > 0 && progress < 1 ? leg.mode ?? 'move' : undefined,
      progress: (leg.startDistance + leg.length * progress) / totalLength
    }
  }

  return {
    stops,
    legs,
    path,
    canReplay: stops.length >= 2 && legs.length === stops.length - 1,
    cursorBetween,
    stopCursor
  }
}

export function buildTripReplay(motion) {
  const stages = []
  const visits = []
  const outgoing = new Map(motion.legs.map((leg) => [leg.from, leg]))
  let duration = 0
  let previousDayId

  for (const stop of motion.canReplay ? motion.stops : []) {
    if (stop.dayId !== previousDayId) {
      stages.push({ stop, start: duration, end: duration + DAY_INTRO_MS, phase: 'day' })
      duration += DAY_INTRO_MS
      previousDayId = stop.dayId
    }

    visits.push({ stopId: stop.id, startMs: duration })
    const dwellMs = clamp((stop.photos?.length ?? 0) * 1250, 2200, 5000)
    stages.push({ stop, start: duration, end: duration + dwellMs, phase: 'stop' })
    duration += dwellMs
    const leg = outgoing.get(stop.id)
    if (leg?.length) {
      const travelMs = clamp(leg.length * 60000, 1200, 4500)
      stages.push({ stop, start: duration, end: duration + travelMs, phase: 'leg' })
      duration += travelMs
    }
  }

  function frameAt(elapsedMs) {
    const elapsed = clamp(elapsedMs, 0, duration)
    const stage = stages.find(({ end }) => elapsed < end) ?? stages.at(-1)
    if (!stage) return null
    const fraction = (elapsed - stage.start) / (stage.end - stage.start)
    return {
      stopId: stage.stop.id,
      dayId: stage.stop.dayId,
      phase: stage.phase,
      phaseFraction: fraction,
      cursor: stage.phase === 'leg'
        ? motion.cursorBetween(stage.stop.id, fraction * fraction * (3 - 2 * fraction))
        : motion.stopCursor(stage.stop.id)
    }
  }

  return { duration, stops: visits, frameAt }
}
