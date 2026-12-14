<template>
  <section
    class="trip-map"
    aria-label="行程地图"
    :data-trip-map-ready="ready ? 'true' : 'false'"
    :style="controlPosition"
  >
    <div ref="canvas" class="trip-map__canvas" :class="{ 'trip-map__canvas--picking': pickMode }" />
    <p v-if="status" class="trip-map__status" role="status">{{ status }}</p>
  </section>
</template>

<script setup>
import { computed, h, onBeforeUnmount, onMounted, ref, render, watch } from 'vue'
import { Bicycle, Guide, Position, Promotion, Ship, Van } from '@element-plus/icons-vue'
import { LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useThemeStore } from '@/stores/theme'
import { getThumbnailUrl } from '@/utils/apiConfig'
import { createTripMotion } from './trip-motion'

const props = defineProps({
  trip: { type: Object, default: null },
  activeDayId: { type: String, default: null },
  activeStopId: { type: String, default: null },
  cursor: { type: Object, default: null },
  overview: Boolean,
  replaying: Boolean,
  padding: { type: Object, default: () => ({}) },
  pickMode: Boolean,
  style: { type: [String, Object], default: null }
})
const emit = defineEmits(['select-stop', 'pick', 'ready'])

const theme = useThemeStore()
const canvas = ref(null)
const ready = ref(false)
const status = ref('正在加载地图')
const motion = computed(() => createTripMotion(props.trip))
const mapStyle = computed(() => props.style ?? `https://tiles.openfreemap.org/styles/${theme.isDark ? 'dark' : 'liberty'}`)
const controlPosition = computed(() => {
  const { bottom = 0, left = 0, right = 0 } = props.padding
  return {
    '--trip-map-zoom-bottom': `${bottom > 80 ? bottom - 16 : 0}px`,
    '--trip-map-zoom-left': `${props.replaying && left > 120 ? left - 16 : 0}px`,
    '--trip-map-right': `${Math.max(0, right - 42)}px`
  }
})

const routeColor = '#3b82f6'
const replayColor = '#2563eb'
const routesSource = 'trip-routes'
const routeLayers = ['trip-route-solid', 'trip-route-approximate']
const replayLayer = 'trip-replay-line'
const travelModes = {
  walk: ['步行', Guide], drive: ['自驾', Van], taxi: ['打车', Van], transit: ['公交 / 地铁', Van],
  train: ['火车', Van], flight: ['飞行', Promotion], bike: ['骑行', Bicycle], ferry: ['轮渡', Ship]
}
const preferredName = ['coalesce', ['get', 'name:zh-Hans'], ['get', 'name:zh'], ['get', 'name'], ['get', 'name:nonlatin'], ['get', 'name_en'], ['get', 'name:latin']]

const stopMarkers = new Map()
let map
let cursorMarker
let cursorElement
let cursorIcon
let cursorCaption
let displayedIcon
let resizeObserver
let styleTimeout
let fallbackActive = false
let nextCameraMove
let previousProgress
let replayZoom

function displaysPlaceName(field) {
  if (typeof field === 'string') return /\{name(?:[_:][\w:-]+)?\}/.test(field)
  if (!Array.isArray(field)) return false
  if (field[0] === 'get') return typeof field[1] === 'string' && /^name(?:[_:]|$)/.test(field[1])
  return field.some(displaysPlaceName)
}

function preferChineseLabels() {
  if (props.style || fallbackActive) return
  for (const layer of map.getStyle().layers) {
    if (layer.type === 'symbol' && displaysPlaceName(layer.layout?.['text-field'])) {
      map.setLayoutProperty(layer.id, 'text-field', preferredName)
    }
  }
}

function routesData() {
  return {
    type: 'FeatureCollection',
    features: motion.value.legs.filter((leg) => leg.path.length >= 2).map((leg) => ({
      type: 'Feature',
      properties: { dayId: leg.dayId, dashed: leg.approximate || leg.mode === 'flight' },
      geometry: { type: 'LineString', coordinates: leg.path }
    }))
  }
}

function replayData() {
  const { path, canReplay } = motion.value
  return {
    type: 'FeatureCollection',
    features: canReplay && path.length >= 2
      ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path } }]
      : []
  }
}

function addRouteLayers() {
  map.addSource(routesSource, { type: 'geojson', data: routesData() })
  for (const [index, id] of routeLayers.entries()) {
    map.addLayer({
      id,
      source: routesSource,
      type: 'line',
      filter: ['==', ['get', 'dashed'], index === 1],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': routeColor,
        'line-width': 3.5,
        ...(index === 1 && { 'line-dasharray': [1.5, 1.8] })
      }
    })
  }
  map.addSource(replayLayer, { type: 'geojson', data: replayData(), lineMetrics: true, tolerance: 0 })
  map.addLayer({
    id: replayLayer,
    source: replayLayer,
    type: 'line',
    layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
    paint: { 'line-width': 4.5, 'line-gradient': 'transparent' }
  })
  previousProgress = undefined
}

function syncRouteFocus() {
  if (!ready.value) return
  const opacity = props.replaying ? 0.34 : props.activeDayId
    ? ['case', ['==', ['get', 'dayId'], props.activeDayId], 0.95, 0.2]
    : 0.9
  for (const layer of routeLayers) map.setPaintProperty(layer, 'line-opacity', opacity)
  map.setLayoutProperty(replayLayer, 'visibility', props.replaying ? 'visible' : 'none')
}

function syncStops() {
  if (!map) return
  const present = new Set()
  const reached = motion.value.stops.find((stop) => stop.id === props.activeStopId)?.index ?? -1
  for (const stop of motion.value.stops) {
    if (!stop.coordinates) continue
    present.add(stop.id)

    let marker = stopMarkers.get(stop.id)
    if (!marker) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'trip-map__stop'
      button.dataset.tripMapStop = stop.id
      const number = document.createElement('span')
      number.className = 'trip-map__stop-number'
      number.setAttribute('aria-hidden', 'true')
      const caption = document.createElement('span')
      caption.className = 'trip-map__stop-caption'
      caption.setAttribute('aria-hidden', 'true')
      button.append(number, caption)
      button.addEventListener('click', (event) => {
        event.stopPropagation()
        if (!props.pickMode) emit('select-stop', stop.id)
      })
      marker = new Marker({ element: button }).setLngLat(stop.coordinates).addTo(map)
      stopMarkers.set(stop.id, marker)
    }

    const center = marker.getLngLat()
    if (center.lng !== stop.coordinates[0] || center.lat !== stop.coordinates[1]) marker.setLngLat(stop.coordinates)
    const button = marker.getElement()
    const active = stop.id === props.activeStopId
    button.querySelector('.trip-map__stop-number').textContent = stop.number
    const caption = button.querySelector('.trip-map__stop-caption')
    caption.textContent = stop.name || ''
    caption.hidden = !active || !stop.name || props.overview || !!props.cursor?.mode || props.pickMode
    syncStopPhoto(button, props.overview ? stop.photos?.[0] : undefined)
    button.setAttribute('aria-label', stop.name || `第 ${stop.number} 站`)
    button.setAttribute('aria-pressed', String(active))
    button.classList.toggle('trip-map__stop--overview', props.overview)
    button.classList.toggle('trip-map__stop--replay', props.replaying)
    button.classList.toggle('trip-map__stop--unreached', props.replaying && stop.index > reached)
    button.classList.toggle('trip-map__stop--hidden', !props.overview && !props.replaying && !!props.activeDayId && stop.dayId !== props.activeDayId)
    button.disabled = props.pickMode || props.replaying
  }

  for (const [id, marker] of stopMarkers) {
    if (!present.has(id)) {
      marker.remove()
      stopMarkers.delete(id)
    }
  }
}

function syncStopPhoto(button, photo) {
  const src = photo ? getThumbnailUrl(photo, 180) : ''
  if ((button.dataset.photoSrc ?? '') === src) return
  button.dataset.photoSrc = src
  button.querySelector('.trip-map__stop-photo')?.remove()
  button.classList.toggle('trip-map__stop--photo', !!src)
  if (!src) return

  const image = document.createElement('img')
  image.className = 'trip-map__stop-photo'
  image.alt = ''
  image.loading = 'lazy'
  image.decoding = 'async'
  image.addEventListener('error', () => {
    if (!image.isConnected) return
    image.remove()
    button.classList.remove('trip-map__stop--photo')
  })
  image.src = src
  button.append(image)
}

function travelCaption(stop, mode) {
  const [, month, day] = (stop?.dayDate ?? '').split('-')
  const date = month && day ? `${Number(month)} 月 ${Number(day)} 日` : ''
  return [date, stop?.time, mode].filter(Boolean).join(' · ')
}

function syncCursor() {
  if (!ready.value) return
  const progress = props.replaying ? Math.min(1, Math.max(0, props.cursor?.progress ?? 0)) : 0
  if (progress !== previousProgress) {
    const gradient = progress === 0 ? 'transparent' : progress === 1 ? replayColor
      : ['step', ['line-progress'], replayColor, progress, 'transparent']
    map.setPaintProperty(replayLayer, 'line-gradient', gradient)
    previousProgress = progress
  }

  if (!props.cursor?.coordinates || !props.cursor.mode) {
    cursorMarker?.remove()
    return
  }
  if (!cursorMarker) {
    cursorElement = document.createElement('div')
    cursorElement.className = 'trip-map__cursor'
    cursorElement.dataset.tripMapCursor = ''
    cursorElement.setAttribute('aria-hidden', 'true')
    cursorIcon = document.createElement('span')
    cursorIcon.className = 'trip-map__cursor-icon'
    cursorCaption = document.createElement('span')
    cursorCaption.className = 'trip-map__cursor-caption'
    cursorElement.append(cursorIcon, cursorCaption)
    cursorMarker = new Marker({ element: cursorElement })
  }
  const [mode, icon] = travelModes[props.cursor.mode] ?? ['前往下一站', Position]
  if (displayedIcon !== icon) {
    render(h(icon), cursorIcon)
    displayedIcon = icon
  }
  const stop = motion.value.stops.find((item) => item.id === props.activeStopId)
  const caption = travelCaption(stop, mode)
  if (cursorCaption.textContent !== caption) cursorCaption.textContent = caption
  cursorMarker.setLngLat(props.cursor.coordinates)
  if (!cursorElement.isConnected) cursorMarker.addTo(map)
}

function cameraPadding() {
  const { clientWidth, clientHeight } = canvas.value
  const top = props.padding.top ?? 48
  const right = props.padding.right ?? 48
  const bottom = props.padding.bottom ?? 48
  const left = props.padding.left ?? 48
  const horizontal = Math.min(1, clientWidth * 0.9 / Math.max(1, left + right))
  const vertical = Math.min(1, clientHeight * 0.9 / Math.max(1, top + bottom))
  return { top: top * vertical, right: right * horizontal, bottom: bottom * vertical, left: left * horizontal }
}

function runCameraMove() {
  if (!map || !ready.value || !canvas.value.clientWidth || !canvas.value.clientHeight || !nextCameraMove) return
  const move = nextCameraMove
  nextCameraMove = undefined
  move(cameraPadding())
}

const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
const animateMs = () => motionPreference.matches ? 0 : 750

function detailPitch(zoom) {
  if (props.overview || props.pickMode || motionPreference.matches) return 0
  return Math.min(42, map.getMaxPitch(), Math.max(0, (zoom - 9.8) * 11))
}

function focusDay(dayId) {
  nextCameraMove = (padding) => {
    const { stops, legs } = motion.value
    const showDay = (item) => !dayId || item.dayId === dayId
    const points = stops.filter(showDay).flatMap((stop) => stop.coordinates ? [stop.coordinates] : [])
    for (const leg of legs.filter(showDay)) points.push(...leg.path)
    if (!points.length) return
    const bounds = new LngLatBounds()
    for (const point of points) bounds.extend(point)
    const camera = map.cameraForBounds(bounds, { padding, absolutePadding: true, maxZoom: 15 })
    if (!camera) return
    const pitch = dayId ? detailPitch(camera.zoom) : 0
    map.easeTo({ ...camera, pitch, zoom: camera.zoom - pitch * .008, duration: animateMs() })
  }
  runCameraMove()
}

function fitTrip() {
  focusDay(undefined)
}

function focusStop(stopId) {
  nextCameraMove = (padding) => {
    const stop = motion.value.stops.find((item) => item.id === stopId)
    if (stop?.coordinates) {
      const zoom = Math.max(map.getZoom(), 13)
      map.easeTo({ center: stop.coordinates, zoom, pitch: detailPitch(zoom), padding, duration: animateMs() })
    }
  }
  runCameraMove()
}

function revealStop(stopId) {
  if (!ready.value || map.isMoving()) return
  const stop = motion.value.stops.find((item) => item.id === stopId)
  if (!stop?.coordinates) return

  const { clientWidth, clientHeight } = canvas.value
  const padding = cameraPadding()
  const point = map.project(stop.coordinates)
  const visible = point.x >= padding.left && point.x <= clientWidth - padding.right
    && point.y >= padding.top && point.y <= clientHeight - padding.bottom
  if (!visible) map.easeTo({ center: stop.coordinates, padding, duration: animateMs() })
}

function fitReplayLeg(fromId) {
  replayZoom = undefined
  if (!ready.value) return
  const leg = motion.value.legs.find((item) => item.from === fromId)
  if (!leg || leg.path.length < 2) return

  const bounds = new LngLatBounds()
  for (const point of leg.path) bounds.extend(point)
  const camera = map.cameraForBounds(bounds, { padding: cameraPadding(), absolutePadding: true, maxZoom: 15 })
  if (Number.isFinite(camera?.zoom)) {
    replayZoom = { start: map.getZoom(), end: camera.zoom, fromPitch: map.getPitch(), toPitch: detailPitch(camera.zoom) }
  }
}

function follow(coordinates, phaseFraction) {
  if (!ready.value || !coordinates || motionPreference.matches) return
  const progress = Math.min(1, Math.max(0, (phaseFraction ?? 0) / 0.38))
  const moving = replayZoom && phaseFraction !== undefined
  const eased = progress * progress * (3 - 2 * progress)
  const zoom = moving ? replayZoom.start + (replayZoom.end - replayZoom.start) * eased : map.getZoom()
  const pitch = props.pickMode || props.overview ? 0
    : moving ? replayZoom.fromPitch + (replayZoom.toPitch - replayZoom.fromPitch) * eased : map.getPitch()
  map.jumpTo({ center: coordinates, zoom, pitch, padding: cameraPadding() })
}

defineExpose({ fitTrip, focusDay, focusStop, revealStop, fitReplayLeg, follow })

function setReady(value) {
  if (ready.value !== value) {
    ready.value = value
    emit('ready', value)
  }
}

function useRouteOnlyMap() {
  clearTimeout(styleTimeout)
  if (fallbackActive || !map) return
  // 底图请求失败时保留本地路线和停靠点，浏览与后台选点仍然可用。
  fallbackActive = true
  const background = theme.isDark ? '#172338' : '#e9eef4'
  map.setStyle({ version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': background } }] }, { diff: false })
}

onMounted(() => {
  emit('ready', false)
  try {
    setWorkerUrl(workerUrl)
    map = new MapLibreMap({
      container: canvas.value,
      style: mapStyle.value,
      center: [120.15, 30.25],
      zoom: 4.7,
      attributionControl: { compact: true }
    })
    map.addControl(new NavigationControl({ showCompass: false }), 'bottom-left')
    map.on('style.load', () => {
      clearTimeout(styleTimeout)
      preferChineseLabels()
      addRouteLayers()
      setReady(true)
      status.value = fallbackActive ? '底图暂时无法加载，仍可查看行程路线。' : ''
      syncRouteFocus()
      syncStops()
      syncCursor()
      runCameraMove()
    })
    map.on('error', () => {
      if (!ready.value) useRouteOnlyMap()
    })
    map.on('click', (event) => {
      if (props.pickMode) emit('pick', event.lngLat.wrap().toArray())
    })
    resizeObserver = new ResizeObserver(() => {
      map?.resize()
      runCameraMove()
    })
    resizeObserver.observe(canvas.value)
    styleTimeout = window.setTimeout(useRouteOnlyMap, 10000)
    if (!nextCameraMove) fitTrip()
  } catch {
    status.value = '当前无法加载地图。'
    map?.remove()
    map = undefined
  }
})

watch(mapStyle, (style) => {
  if (!map) return
  clearTimeout(styleTimeout)
  fallbackActive = false
  setReady(false)
  status.value = '正在加载地图'
  map.setStyle(style, { diff: false })
  styleTimeout = window.setTimeout(useRouteOnlyMap, 10000)
})

watch(motion, () => {
  if (ready.value) {
    map.getSource(routesSource)?.setData(routesData())
    map.getSource(replayLayer)?.setData(replayData())
  }
  syncStops()
})
watch(() => props.activeDayId, syncRouteFocus)
watch(() => props.pickMode, (picking) => {
  if (picking && ready.value && map.getPitch() > 0) map.jumpTo({ pitch: 0 })
})
watch([
  () => props.activeDayId, () => props.activeStopId, () => props.pickMode,
  () => props.overview, () => props.replaying, () => props.cursor?.mode
], syncStops)
watch(() => props.replaying, syncRouteFocus)
watch([() => props.cursor, () => props.replaying, () => props.activeStopId], syncCursor)

onBeforeUnmount(() => {
  clearTimeout(styleTimeout)
  resizeObserver?.disconnect()
  if (cursorIcon) render(null, cursorIcon)
  cursorMarker?.remove()
  for (const marker of stopMarkers.values()) marker.remove()
  map?.remove()
  map = undefined
  setReady(false)
})
</script>

<style scoped>
.trip-map {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #e9eef4;
}

:global(.dark) .trip-map { background: #172338; }
.trip-map__canvas { position: absolute; inset: 0; }
.trip-map__canvas--picking :deep(.maplibregl-canvas-container) { cursor: crosshair; }

.trip-map :deep(.maplibregl-ctrl-bottom-left) { bottom: var(--trip-map-zoom-bottom); left: var(--trip-map-zoom-left); }
.trip-map :deep(.maplibregl-ctrl-bottom-right) { right: var(--trip-map-right); }

.trip-map__status {
  position: absolute;
  top: 0.85rem;
  left: 50%;
  max-width: calc(100% - 2rem);
  transform: translateX(-50%);
  border: 1px solid #bfdbfe;
  border-radius: 0.5rem;
  padding: 0.4rem 0.65rem;
  background: #eff6ff;
  color: #1e3a8a;
  font-size: 0.75rem;
  text-align: center;
  pointer-events: none;
}

.trip-map :deep(.trip-map__stop),
.trip-map :deep(.trip-map__cursor) {
  display: grid;
  place-items: center;
  box-sizing: border-box;
  color: #fff;
  border: 2px solid #fff;
  border-radius: 50%;
  background: #2563eb;
  box-shadow: 0 2px 6px #17255455;
}

.trip-map :deep(.trip-map__stop) {
  width: 1.55rem;
  height: 1.55rem;
  font-size: 0.7rem;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
}

.trip-map :deep(.trip-map__stop--overview) { width: .92rem; height: .92rem; }
.trip-map :deep(.trip-map__stop--overview .trip-map__stop-number),
.trip-map :deep(.trip-map__stop--replay .trip-map__stop-number) { display: none; }
.trip-map :deep(.trip-map__stop[aria-pressed='true']) {
  z-index: 1;
  width: 1.85rem;
  height: 1.85rem;
  border-width: 3px;
  background: #1d4ed8;
}
.trip-map :deep(.trip-map__stop--photo) {
  z-index: 1;
  width: 2.75rem;
  height: 2.55rem;
  border-radius: .45rem;
  border-width: 3px;
  overflow: hidden;
}
.trip-map :deep(.trip-map__stop-photo) { width: 100%; height: 100%; object-fit: cover; }
.trip-map :deep(.trip-map__stop--replay) { width: .68rem; height: .68rem; border-width: 1.5px; }
.trip-map :deep(.trip-map__stop--replay[aria-pressed='true']) { width: .9rem; height: .9rem; border-width: 2px; }
.trip-map :deep(.trip-map__stop--unreached) { background: #f1f5fa; border-color: #607c9f; box-shadow: none; }
.trip-map :deep(.trip-map__stop--hidden) { display: none; }
.trip-map :deep(.trip-map__stop:focus-visible) { outline: 2px solid #172554; outline-offset: 2px; }
.trip-map :deep(.trip-map__stop:disabled) { pointer-events: none; }

.trip-map :deep(.trip-map__cursor) { width: 2rem; height: 2rem; z-index: 2; pointer-events: none; }
.trip-map :deep(.trip-map__cursor-icon) { display: grid; place-content: center; }
.trip-map :deep(.trip-map__cursor svg) { width: 0.95rem; height: 0.95rem; }
.trip-map :deep(.trip-map__stop-caption),
.trip-map :deep(.trip-map__cursor-caption) {
  position: absolute;
  left: 50%;
  max-width: 12rem;
  padding: .33rem .52rem;
  transform: translateX(-50%);
  overflow: hidden;
  border-radius: .4rem;
  background: #122b4b;
  color: white;
  box-shadow: 0 2px 6px #13294636;
  font-size: .72rem;
  font-weight: 650;
  line-height: 1.15;
  white-space: nowrap;
  text-overflow: ellipsis;
  pointer-events: none;
}
.trip-map :deep(.trip-map__stop-caption) { bottom: calc(100% + .45rem); }
.trip-map :deep(.trip-map__cursor-caption) { top: calc(100% + .45rem); }
</style>
