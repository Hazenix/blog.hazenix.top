<template>
  <main ref="stage" class="trip-surface trip-experience" :class="{ 'is-preview': preview, 'has-panel': mode === 'browse' && !collapsed }" :data-mode="mode">
    <TripMap
      ref="map"
      :trip="trip"
      :overview="overview"
      :active-day-id="activeDayId"
      :active-stop-id="activeStopId"
      :cursor="cursor"
      :replaying="mode === 'replay'"
      :padding="mapPadding"
      @select-stop="selectFromMap"
      @ready="mapReady = $event"
    />

    <div ref="toolbar" class="trip-map-tools">
      <TripHomeLink v-if="!preview" />
      <div class="trip-tool-group">
        <nav v-if="mode === 'browse' || (!preview && !overview)" class="trip-map-controls" aria-label="旅行地图操作">
          <RouterLink v-if="!preview && !overview && (collapsed || mode === 'replay')" to="/trips" class="map-tool map-back" data-trip-back aria-label="全部旅程" title="全部旅程"><ArrowLeft aria-hidden="true" /></RouterLink>
          <button v-if="mode === 'browse'" type="button" class="map-tool" aria-label="查看全程" title="查看全程" :disabled="!mapReady" @click="showOverview(true)"><Aim aria-hidden="true" /></button>
          <button v-if="mode === 'browse' && (overview || collapsed)" type="button" class="map-tool" :aria-label="collapsed ? '展开行程' : '收起行程'" :aria-expanded="!collapsed" :title="collapsed ? '展开行程' : '收起行程'" @click="togglePanel">
            <component :is="collapsed ? Expand : Fold" aria-hidden="true" />
          </button>
        </nav>
        <slot name="views" :active-date="activeDate" />
      </div>
    </div>

    <aside v-show="mode === 'browse' && !collapsed" ref="panel" class="trip-panel" :aria-label="overview ? '旅行总览' : '行程时间线'">
      <header v-if="!overview" class="trip-panel-header">
        <RouterLink v-if="!preview" to="/trips" class="panel-back" data-trip-back>
          <ArrowLeft aria-hidden="true" /> 全部旅程
        </RouterLink>
        <span v-else><MapLocation aria-hidden="true" /> 行程预览</span>
        <button type="button" class="panel-icon" aria-label="收起行程" title="收起行程" @click="togglePanel"><Close aria-hidden="true" /></button>
      </header>
      <div ref="scroller" class="trip-scroller" tabindex="0" :aria-label="overview ? '浏览旅程' : '按天阅读行程'" @scroll.passive="queueScrollSync">
        <slot v-if="overview" name="overview" />
        <template v-else>
        <header class="trip-intro">
          <h1>{{ trip.title || '未命名旅程' }}</h1>
          <p v-if="dateRange" class="trip-meta">{{ dateRange }}</p>
          <div v-if="coverPhotos.length" class="trip-cover" :data-photos="coverPhotos.length">
            <img v-for="photo in coverPhotos" :key="photo" :src="getThumbnailUrl(photo, 900)" alt="" />
          </div>
          <div class="trip-intro-actions">
            <ul class="trip-overview-stats" aria-label="行程统计">
              <li>{{ trip.days?.length || 0 }} 天</li>
              <li>{{ motion.stops.length }} 站</li>
              <li v-if="totalKm">约 {{ totalKm }} 公里</li>
            </ul>
            <button type="button" class="play-trip" :disabled="!mapReady || !replay.duration" @click="startReplay">
              <VideoPlay aria-hidden="true" /> 回放行程
            </button>
          </div>
          <p v-if="demo" class="trip-note">模拟行程，照片与路线均为示意</p>
          <p v-if="selectedDayWithoutStops" class="trip-note" role="status">{{ displayDate(day) }}没有站点记录，已显示全程。</p>
        </header>

        <section v-for="(day, dayIndex) in trip.days" :key="day.id" class="trip-day" :aria-labelledby="`trip-day-${day.id}`" :data-trip-day="day.date" :class="{ 'is-current-day': activeDayId === day.id }">
          <h2 :id="`trip-day-${day.id}`" tabindex="-1"><span>第 {{ dayIndex + 1 }} 天</span><time v-if="day.date" :datetime="day.date">{{ displayDate(day.date) }} {{ displayWeekday(day.date) }}</time></h2>
          <ol class="trip-stop-list">
            <li v-for="(stop, stopIndex) in day.stops" :key="stop.id" :data-trip-stop="stop.id" :class="{ 'is-active': activeStopId === stop.id }">
              <button type="button" class="stop-link" :aria-current="activeStopId === stop.id ? 'location' : undefined" :disabled="!stop.coordinates || !mapReady" @click="selectStop(stop.id, false)">
                <span class="stop-number">{{ stopIndex + 1 }}</span>
                <span class="stop-name">{{ stop.name || '未命名站点' }}</span>
                <time v-if="stop.time" :datetime="stop.time">{{ stop.time }}</time>
              </button>
              <div class="stop-body">
                <p v-if="stop.note">{{ stop.note }}</p>
                <div v-if="stop.photos?.length" class="stop-photos">
                  <TripPhoto v-for="(photo, index) in stop.photos" :key="`${index}-${photo}`" :src="getThumbnailUrl(photo, 600)" :alt="`${stop.name}照片 ${index + 1}`" :preview-src-list="stop.photos" :initial-index="index" preview-teleported fit="cover" lazy />
                </div>
                <p v-if="legByStop.has(stop.id)" class="trip-leg">
                  {{ modeLabel(legByStop.get(stop.id).mode) }}<template v-if="legByStop.get(stop.id).approximate"> · 直线示意</template>
                </p>
              </div>
            </li>
          </ol>
        </section>
        <p v-if="!motion.stops.length" class="trip-empty">还没有添加停靠点。</p>
        </template>
      </div>
    </aside>

    <aside v-if="mode === 'replay'" ref="replayPanel" class="replay-panel" aria-label="行程回放">
      <TripReplayPanel
        :visits="replay.stops" :stops="motion.stops" :current="replayStop" :day-number="replayDayNumber"
        :phase="replayPhase" :travel-label="modeLabel(cursor?.mode)" :elapsed="elapsed" :duration="replay.duration"
        :playing="playing" :speed="speed"
        @seek="seek" @step="stepReplay" @toggle="togglePlayback" @speed="toggleSpeed" @exit="exitReplay"
      />
    </aside>
  </main>
</template>

<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Aim, ArrowLeft, Close, Expand, Fold, MapLocation, VideoPlay } from '@element-plus/icons-vue'
import { getThumbnailUrl } from '@/utils/apiConfig'
import TripHomeLink from './TripHomeLink.vue'
import TripReplayPanel from './TripReplayPanel.vue'
import { buildTripReplay, createTripMotion } from './trip-motion'

const TripMap = defineAsyncComponent(() => import('./TripMap.vue'))
const TripPhoto = defineAsyncComponent(() => import('./TripPhoto.vue'))

const props = defineProps({
  trip: { type: Object, required: true },
  preview: Boolean,
  demo: Boolean,
  overview: Boolean,
  day: String,
})
const emit = defineEmits(['open-overview-trip'])

const motion = computed(() => createTripMotion(props.trip))
const replay = computed(() => buildTripReplay(motion.value))
const legByStop = computed(() => new Map(motion.value.legs.map(leg => [leg.from, leg])))
const stopById = computed(() => new Map(motion.value.stops.map(stop => [stop.id, stop])))
const dateRange = computed(() => [props.trip.start, props.trip.end].filter((date, index, dates) => date && dates.indexOf(date) === index).map(displayDate).join(' – '))
const selectedDayWithoutStops = computed(() => /^\d{4}-\d{2}-\d{2}$/.test(props.day ?? '') && !props.trip.days?.some(day => day.date === props.day))
const coverPhotos = computed(() => [...new Set([
  props.trip.cover,
  ...motion.value.stops.map(stop => stop.photos?.[0]),
])].filter(Boolean).slice(0, 3))
const totalKm = computed(() => {
  const kilometers = motion.value.legs.reduce((total, leg) => total + pathKm(leg.path), 0)
  return kilometers > 0 ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(kilometers) : ''
})

const stage = ref(null)
const toolbar = ref(null)
const map = ref(null)
const panel = ref(null)
const scroller = ref(null)
const replayPanel = ref(null)
const mapReady = ref(false)
const mapPadding = ref({ top: 76, bottom: 56, left: 48, right: 48 })
const collapsed = ref(false)
const mode = ref('browse')
const activeDayId = ref(null)
const activeDate = computed(() => props.trip.days?.find(day => day.id === activeDayId.value)?.date)
const activeStopId = ref(null)
const cursor = ref(null)
let scrollFrame = 0
let playFrame = 0
let ignoreScrollTop = null
let savedScrollTop = 0
let lastClock = null
let resizeObserver

const playing = ref(false)
const elapsed = ref(0)
const speed = ref(1)
const replayPhase = ref('day')
const replayIndex = computed(() => Math.max(0, replay.value.stops.findLastIndex(visit => visit.startMs <= elapsed.value)))
const replayStop = computed(() => stopById.value.get(activeStopId.value))
const replayDayNumber = computed(() => (props.trip.days ?? []).findIndex(day => day.id === activeDayId.value) + 1)
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const weekdayFormatter = new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'UTC' })

function displayDate(date) {
  if (!date) return ''
  const [, month, day] = date.split('-')
  return month && day ? `${Number(month)} 月 ${Number(day)} 日` : date
}

function displayWeekday(date) {
  const parsed = new Date(date)
  return Number.isNaN(parsed.getTime()) ? '' : weekdayFormatter.format(parsed)
}

function modeLabel(value) {
  return { walk: '步行', drive: '自驾', taxi: '打车', transit: '公交 / 地铁', train: '火车', flight: '飞行', bike: '骑行', ferry: '轮渡' }[value] || '前往下一站'
}

function pathKm(path) {
  const toRadians = Math.PI / 180
  let distance = 0
  for (let index = 1; index < path.length; index++) {
    const [fromLng, fromLat] = path[index - 1]
    const [toLng, toLat] = path[index]
    const latitude = (toLat - fromLat) * toRadians
    const longitude = (toLng - fromLng) * toRadians
    const haversine = Math.sin(latitude / 2) ** 2
      + Math.cos(fromLat * toRadians) * Math.cos(toLat * toRadians) * Math.sin(longitude / 2) ** 2
    distance += 12742 * Math.asin(Math.min(1, Math.sqrt(haversine)))
  }
  return distance
}

function updatePadding() {
  if (!stage.value) return
  const stageRect = stage.value.getBoundingClientRect()
  const compact = stageRect.width <= 800
  const overlay = mode.value === 'replay' ? replayPanel.value : (!collapsed.value ? panel.value : null)
  const rect = overlay?.getBoundingClientRect()
  const toolbarBottom = (toolbar.value?.getBoundingClientRect().bottom ?? stageRect.top) - stageRect.top
  const base = { top: Math.max(compact ? 72 : 84, toolbarBottom + 12), bottom: 48, left: compact ? 28 : 48, right: compact ? 28 : 48 }
  if (rect?.width > 0) {
    if (compact) base.bottom = Math.min(stageRect.height * .61, stageRect.bottom - rect.top + 16)
    else if (mode.value === 'replay') base.left = Math.min(stageRect.width * .44, rect.right - stageRect.left + 28)
    else base.right = Math.min(stageRect.width * .50, stageRect.right - rect.left + 28)
  }
  mapPadding.value = base
}

function showOverview(scrollToTop = false) {
  activeDayId.value = null
  activeStopId.value = null
  cursor.value = null
  if (scrollToTop && scroller.value) scroller.value.scrollTop = 0
  map.value?.fitTrip()
}

async function togglePanel() {
  collapsed.value = !collapsed.value
  await nextTick()
  updatePadding()
  await nextTick()
  if (activeDayId.value) map.value?.focusDay(activeDayId.value)
  else map.value?.fitTrip()
}

function setActiveStop(stopId) {
  const stop = stopById.value.get(stopId)
  if (!stop) return
  const changedDay = activeDayId.value !== stop.dayId
  activeDayId.value = stop.dayId
  activeStopId.value = stopId
  if (changedDay) map.value?.focusDay(stop.dayId)
}

async function selectStop(stopId, revealInPanel) {
  if (mode.value !== 'browse') return
  if (collapsed.value) {
    collapsed.value = false
    await nextTick()
    updatePadding()
    await nextTick()
  }
  setActiveStop(stopId)
  cursor.value = motion.value.stopCursor(stopId)
  if (!revealInPanel) {
    map.value?.focusStop(stopId)
    return
  }
  const root = scroller.value
  const row = [...(root?.querySelectorAll('[data-trip-stop]') || [])].find(item => item.dataset.tripStop === stopId)
  if (row) {
    const relativeTop = row.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop
    root.scrollTop = Math.max(0, relativeTop - root.clientHeight * .36)
    ignoreScrollTop = root.scrollTop
  }
}

function selectFromMap(stopId) {
  if (props.overview) {
    emit('open-overview-trip')
    return
  }
  if (mode.value !== 'browse') return
  void selectStop(stopId, true)
}

function revealCalendarDay() {
  const day = props.trip.days?.find(item => item.date === props.day)
  if (props.overview || !day || !scroller.value) return false
  const root = scroller.value
  const section = [...root.querySelectorAll('[data-trip-day]')].find(item => item.dataset.tripDay === day.date)
  if (!section) return false

  const firstStop = day.stops?.find(stop => stop.coordinates) ?? day.stops?.[0]
  activeDayId.value = day.id
  activeStopId.value = firstStop?.id ?? null
  cursor.value = firstStop ? motion.value.stopCursor(firstStop.id) : null
  root.scrollTop += section.getBoundingClientRect().top - root.getBoundingClientRect().top
  ignoreScrollTop = root.scrollTop
  section.querySelector('h2')?.focus({ preventScroll: true })
  map.value?.focusDay(day.id)
  return true
}

function syncScroll() {
  scrollFrame = 0
  const root = scroller.value
  if (!root || props.overview || mode.value !== 'browse' || collapsed.value) return
  if (ignoreScrollTop !== null) {
    const samePosition = Math.abs(root.scrollTop - ignoreScrollTop) < 1
    ignoreScrollTop = null
    if (samePosition) return
  }
  const rows = [...root.querySelectorAll('[data-trip-stop]')]
  if (rows.length === 0) return
  const origin = root.getBoundingClientRect().top - root.scrollTop
  const positions = rows.map(row => row.getBoundingClientRect().top - origin)
  const readingOffset = root.clientHeight * .36
  const maxScroll = root.scrollHeight - root.clientHeight
  const shortfall = Math.max(0, positions.at(-1) - maxScroll - readingOffset)
  const lastStretch = Math.min(root.clientHeight, Math.max(1, maxScroll))
  const endProgress = Math.max(0, Math.min(1, (root.scrollTop - maxScroll + lastStretch) / lastStretch))
  const readingLine = root.scrollTop + readingOffset + shortfall * endProgress
  const index = maxScroll - root.scrollTop < 2 && root.scrollTop > 12
    ? rows.length - 1
    : positions.findLastIndex(position => position <= readingLine)

  if (root.scrollTop <= 12 || index < 0) {
    if (activeDayId.value) showOverview()
    return
  }
  const stopId = rows[index].dataset.tripStop
  const revealStop = stopId !== activeStopId.value && activeDayId.value === stopById.value.get(stopId)?.dayId
  setActiveStop(stopId)
  if (revealStop) map.value?.revealStop(stopId)
  const next = positions[index + 1]
  const fraction = next > positions[index] ? (readingLine - positions[index]) / (next - positions[index]) : 0
  cursor.value = reduceMotion.matches || fraction < .03
    ? motion.value.stopCursor(stopId)
    : motion.value.cursorBetween(stopId, fraction)
}

function queueScrollSync() {
  if (scrollFrame === 0) scrollFrame = requestAnimationFrame(syncScroll)
}

function renderReplay() {
  const frame = replay.value.frameAt(elapsed.value)
  if (!frame) return
  const changedChapter = activeStopId.value !== frame.stopId || replayPhase.value !== frame.phase
  activeDayId.value = frame.dayId
  activeStopId.value = frame.stopId
  replayPhase.value = frame.phase
  cursor.value = reduceMotion.matches && frame.phase === 'leg' ? motion.value.stopCursor(frame.stopId) : frame.cursor
  if (changedChapter) {
    if (frame.phase === 'day') map.value?.focusDay(frame.dayId)
    else if (frame.phase === 'stop') map.value?.focusStop(frame.stopId)
    else if (!reduceMotion.matches) map.value?.fitReplayLeg(frame.stopId)
  }
  if (frame.phase === 'leg' && !reduceMotion.matches && frame.cursor) map.value?.follow(frame.cursor.coordinates, frame.phaseFraction)
}

function tick(now) {
  if (lastClock !== null) elapsed.value = Math.min(replay.value.duration, elapsed.value + Math.min(100, now - lastClock) * speed.value)
  lastClock = now
  renderReplay()
  if (elapsed.value >= replay.value.duration) pause()
  else playFrame = requestAnimationFrame(tick)
}

function pause() {
  cancelAnimationFrame(playFrame)
  lastClock = null
  playing.value = false
}

function play() {
  if (playing.value) return
  if (elapsed.value >= replay.value.duration) elapsed.value = 0
  playing.value = true
  playFrame = requestAnimationFrame(tick)
}

async function startReplay() {
  if (!mapReady.value || !replay.value.duration || mode.value === 'replay') return
  savedScrollTop = scroller.value?.scrollTop ?? 0
  activeDayId.value = null
  activeStopId.value = null
  replayPhase.value = 'day'
  elapsed.value = 0
  mode.value = 'replay'
  await nextTick()
  updatePadding()
  await nextTick()
  if (mode.value !== 'replay') return
  replayPanel.value?.querySelector('.playback-toggle')?.focus()
  renderReplay()
  play()
}

function togglePlayback() {
  if (playing.value) pause()
  else play()
}

function toggleSpeed() {
  speed.value = speed.value === 1 ? 1.5 : (speed.value === 1.5 ? 2 : 1)
}

function seek(value) {
  elapsed.value = Math.min(replay.value.duration, Math.max(0, value))
  renderReplay()
}

function stepReplay(offset) {
  const visit = replay.value.stops[replayIndex.value + offset]
  if (visit) seek(visit.startMs)
}

async function exitReplay() {
  pause()
  mode.value = 'browse'
  await nextTick()
  if (!scroller.value) return
  updatePadding()
  scroller.value.scrollTop = savedScrollTop
  await nextTick()
  syncScroll()
  if (activeDayId.value) map.value?.focusDay(activeDayId.value)
  scroller.value.querySelector('.play-trip')?.focus({ preventScroll: true })
}

function handlePlaybackKey(event) {
  if (mode.value !== 'replay' || event.target?.matches?.('input, textarea, [contenteditable]')) return
  if (event.key === 'ArrowLeft') stepReplay(-1)
  else if (event.key === 'ArrowRight') stepReplay(1)
  else if (event.key === 'Escape' && !props.preview) void exitReplay()
  else return
  event.preventDefault()
}

watch(replayPanel, (current, previous) => {
  if (previous) resizeObserver?.unobserve(previous)
  if (current) resizeObserver?.observe(current)
})

// 目录和详情共用地图。切换只清理这一趟的阅读位置和回放状态。
watch([() => props.overview, () => props.trip, () => props.day], async () => {
  pause()
  mode.value = 'browse'
  activeDayId.value = null
  activeStopId.value = null
  cursor.value = null
  collapsed.value = false
  ignoreScrollTop = null
  if (scroller.value) scroller.value.scrollTop = 0
  await nextTick()
  updatePadding()
  await nextTick()
  if (!revealCalendarDay()) map.value?.fitTrip()
}, { flush: 'post', immediate: true })

onMounted(() => {
  resizeObserver = new ResizeObserver(updatePadding)
  resizeObserver.observe(stage.value)
  resizeObserver.observe(panel.value)
  resizeObserver.observe(toolbar.value)
  window.addEventListener('keydown', handlePlaybackKey)
  updatePadding()
})

onBeforeUnmount(() => {
  pause()
  cancelAnimationFrame(scrollFrame)
  resizeObserver?.disconnect()
  window.removeEventListener('keydown', handlePlaybackKey)
})
</script>

<style src="./trip-surface.css"></style>
<style scoped src="./trip-experience.css"></style>
