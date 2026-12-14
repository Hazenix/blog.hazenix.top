export function validCoordinate(value) {
  return Array.isArray(value) && value.length === 2 &&
    value.every(Number.isFinite) && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90
}

export function reconcileTripLegs(days, legs) {
  const existing = new Map(legs.map(leg => [leg.from, leg]))
  const stops = days.flatMap(day => day.stops)
  return stops.slice(0, -1).map((stop, index) => {
    const next = stops[index + 1]
    const previous = existing.get(stop.id)
    // 改变路线两端或方向时，旧轨迹不能沿用。
    if (previous?.to === next.id) return previous
    return { from: stop.id, to: next.id, mode: 'walk', approximate: true }
  })
}
