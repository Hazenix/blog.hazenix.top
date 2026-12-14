import assert from 'node:assert/strict'
import test from 'node:test'
import { buildTripReplay, createTripMotion } from './trip-motion.js'

const trip = {
  days: [
    { id: 'day-1', date: '2026-11-03', stops: [
      { id: 'start', coordinates: [120, 30], photos: ['first.jpg', 'second.jpg'] },
      { id: 'park', coordinates: [120.02, 30.02] }
    ] },
    { id: 'day-2', date: '2026-11-04', stops: [
      { id: 'station', coordinates: [120.08, 30.08] }
    ] }
  ],
  legs: [
    { from: 'start', to: 'park', mode: 'walk', path: [[120, 30], [120.02, 30], [120.02, 30.02]] },
    { from: 'park', to: 'station', mode: 'transit', approximate: true }
  ]
}

test('links adjacent stops across days and keeps geographic cursor aligned with the drawn path', () => {
  const motion = createTripMotion(trip)
  assert.deepEqual(motion.stops.map((stop) => stop.number), [1, 2, 1])
  assert.deepEqual(motion.legs.map((leg) => [leg.from, leg.to, leg.dayId, leg.approximate]), [
    ['start', 'park', 'day-1', false], ['park', 'station', 'day-1', true]
  ])
  const atCorner = motion.cursorBetween('start', 0.4)
  assert.ok(Math.abs(atCorner.coordinates[1] - 30) < 1e-9)
  assert.equal(atCorner.mode, 'walk')
  assert.ok(atCorner.progress > 0 && atCorner.progress < motion.stopCursor('park').progress)
  assert.deepEqual(motion.cursorBetween('park', 1).coordinates, [120.08, 30.08])
  assert.equal(motion.stopCursor('station').progress, 1)
})

test('does not play through missing draft coordinates or carry old paths into a new stop order', () => {
  const draft = structuredClone(trip)
  draft.days[0].stops.reverse()
  draft.days[1].stops[0].coordinates = null

  const motion = createTripMotion(draft)
  assert.equal(motion.canReplay, false)
  assert.deepEqual(motion.legs.map((leg) => [leg.from, leg.to, leg.approximate]), [['park', 'start', true]])
  assert.equal(motion.stopCursor('station'), null)
  assert.equal(buildTripReplay(motion).frameAt(0), null)
})

test('replay introduces each day, eases travel, and seeking skips the intro', () => {
  const motion = createTripMotion(trip)
  const replay = buildTripReplay(motion)
  assert.equal(replay.frameAt(0).phase, 'day')
  assert.equal(replay.frameAt(replay.stops[0].startMs).phase, 'stop')
  assert.equal(replay.frameAt(replay.stops[0].startMs + 2499).cursor.mode, undefined)
  const departure = replay.frameAt(replay.stops[0].startMs + 2500 + 300)
  assert.equal(departure.phase, 'leg')
  assert.equal(departure.cursor.mode, 'walk')
  assert.ok(departure.cursor.progress < motion.cursorBetween('start', departure.phaseFraction).progress)
  assert.equal(replay.frameAt(replay.stops[2].startMs - 1).phase, 'day')
  assert.equal(replay.frameAt(replay.stops[2].startMs).phase, 'stop')
  assert.deepEqual(replay.frameAt(replay.duration), {
    stopId: 'station', dayId: 'day-2', phase: 'stop', phaseFraction: 1,
    cursor: { coordinates: [120.08, 30.08], progress: 1 }
  })
})
