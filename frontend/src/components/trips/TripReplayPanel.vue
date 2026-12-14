<template>
  <div class="replay-card">
    <nav ref="progressTrack" class="replay-segments" aria-label="按站跳转回放">
      <button
        v-for="(visit, index) in visits"
        :key="visit.stopId"
        type="button"
        class="replay-segment"
        :aria-label="segmentLabel(visit.stopId, index)"
        :aria-current="index === currentIndex ? 'step' : undefined"
        :title="segmentLabel(visit.stopId, index)"
        :style="{ '--segment-fill': `${segmentFill(visit, index)}%` }"
        @click="$emit('seek', visit.startMs)"
      />
    </nav>
    <input
      class="replay-seek"
      type="range"
      min="0"
      :max="duration"
      :value="elapsed"
      step="50"
      aria-label="回放进度"
      @input="$emit('seek', Number($event.target.value))"
    />

    <header class="replay-chapter" :class="{ 'replay-chapter--day': phase === 'day' }" aria-live="polite" aria-atomic="true">
      <h2>{{ phase === 'day' ? `第 ${dayNumber} 天` : current?.name }}</h2>
      <p v-if="phase === 'day'">{{ formattedDate }}</p>
      <p v-else>
        第 {{ dayNumber }} 天<span v-if="current?.time"> · {{ current.time }}</span>
        <span v-if="phase === 'leg'" class="replay-travel"> · {{ travelLabel || '前往下一站' }}</span>
      </p>
    </header>

    <div v-if="photos.length" class="replay-gallery">
      <div v-if="photos.length <= 2" class="replay-images" :class="{ 'replay-images--pair': photos.length === 2 }">
        <img v-for="(photo, index) in photos" :key="`${index}-${photo}`" :src="getThumbnailUrl(photo, 640)" :alt="photoLabel(index)" decoding="async" />
      </div>
      <template v-else>
        <div class="replay-images">
          <img :src="getThumbnailUrl(photos[activePhoto], 640)" :alt="photoLabel(activePhoto)" decoding="async" />
        </div>
        <div class="replay-thumbnails" role="group" aria-label="该站照片">
          <button
            v-for="(photo, index) in photos"
            :key="`${index}-${photo}`"
            type="button"
            :aria-label="photoLabel(index)"
            :aria-pressed="activePhoto === index"
            @click="pickedPhoto = index"
          >
            <img :src="getThumbnailUrl(photo, 112)" alt="" loading="lazy" />
          </button>
        </div>
      </template>
    </div>

    <div class="replay-controls" role="group" aria-label="回放控制">
      <button type="button" aria-label="上一站" title="上一站" :disabled="currentIndex === 0" @click="$emit('step', -1)"><ArrowLeft aria-hidden="true" /></button>
      <button type="button" class="playback-toggle" :aria-label="playbackLabel" :title="playbackLabel" @click="$emit('toggle')">
        <span v-if="playing" class="pause-glyph" aria-hidden="true" />
        <CaretRight v-else aria-hidden="true" />
      </button>
      <button type="button" aria-label="下一站" title="下一站" :disabled="currentIndex >= visits.length - 1" @click="$emit('step', 1)"><ArrowRight aria-hidden="true" /></button>
      <button type="button" class="replay-speed" aria-label="切换播放速度" :title="`切换播放速度（当前 ${speed} 倍）`" @click="$emit('speed')">{{ speed }}×</button>
      <button type="button" class="replay-exit" aria-label="退出回放" title="退出回放" @click="$emit('exit')"><Close aria-hidden="true" /></button>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { ArrowLeft, ArrowRight, CaretRight, Close } from '@element-plus/icons-vue'
import { getThumbnailUrl } from '@/utils/apiConfig'

const props = defineProps({
  visits: { type: Array, required: true },
  stops: { type: Array, required: true },
  current: { type: Object, default: null },
  dayNumber: { type: Number, required: true },
  phase: { type: String, required: true },
  travelLabel: { type: String, default: '' },
  elapsed: { type: Number, required: true },
  duration: { type: Number, required: true },
  playing: Boolean,
  speed: { type: Number, required: true },
})

defineEmits(['seek', 'step', 'toggle', 'speed', 'exit'])

const progressTrack = ref(null)
const pickedPhoto = ref(null)
const stopsById = computed(() => new Map(props.stops.map(stop => [stop.id, stop])))
const currentIndex = computed(() => Math.max(0, props.visits.findIndex(visit => visit.stopId === props.current?.id)))
const photos = computed(() => props.phase === 'day' ? [] : props.current?.photos ?? [])
const activePhoto = computed(() => {
  if (pickedPhoto.value !== null) return pickedPhoto.value
  const start = props.visits[currentIndex.value]?.startMs ?? 0
  return Math.min(photos.value.length - 1, Math.max(0, Math.floor((props.elapsed - start) / 1450)))
})
const formattedDate = computed(() => {
  const date = props.current?.dayDate
  if (!date) return ''
  const [, month, day] = date.split('-')
  return month && day ? `${Number(month)} 月 ${Number(day)} 日` : date
})
const playbackLabel = computed(() => {
  if (props.playing) return '暂停回放'
  return props.elapsed >= props.duration ? '重播行程' : '继续回放'
})

function segmentLabel(stopId, index) {
  const name = stopsById.value.get(stopId)?.name
  return name ? `跳到第 ${index + 1} 站：${name}` : `跳到第 ${index + 1} 站`
}

function segmentFill(visit, index) {
  const end = props.visits[index + 1]?.startMs ?? props.duration
  return Math.max(0, Math.min(100, 100 * (props.elapsed - visit.startMs) / Math.max(1, end - visit.startMs)))
}

function photoLabel(index) {
  return `${props.current?.name || '停靠点'}照片 ${index + 1}`
}

watch(() => props.current?.id, () => { pickedPhoto.value = null })
watch(currentIndex, (index) => {
  const track = progressTrack.value
  const segment = track?.children[index]
  if (!segment) return
  if (segment.offsetLeft < track.scrollLeft) track.scrollLeft = segment.offsetLeft
  else if (segment.offsetLeft + segment.offsetWidth > track.scrollLeft + track.clientWidth) {
    track.scrollLeft = segment.offsetLeft + segment.offsetWidth - track.clientWidth
  }
}, { flush: 'post' })
</script>

<style scoped>
.replay-card {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  flex-direction: column;
  overflow: auto;
  overscroll-behavior: contain;
  padding: .25rem .85rem .375rem;
}
.replay-segments {
  position: relative;
  display: grid;
  flex: none;
  grid-auto-flow: column;
  grid-auto-columns: minmax(1.5rem, 1fr);
  gap: .2rem;
  overflow-x: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--trip-stroke) transparent;
}
.replay-segment {
  position: relative;
  min-height: 1.5rem;
  border-radius: .2rem;
}
.replay-segment::before, .replay-segment::after {
  position: absolute;
  top: calc(50% - 1.5px);
  left: 0;
  width: 100%;
  height: 3px;
  border-radius: .15rem;
  background: var(--trip-stroke);
  content: '';
}
.replay-segment::after { width: var(--segment-fill); background: var(--trip-blue); }
.replay-segment[aria-current='step']::before, .replay-segment:hover::before {
  background: color-mix(in srgb, var(--trip-blue) 33%, var(--trip-stroke));
}
.replay-card .replay-segment:focus-visible { outline-offset: -2px; }
.replay-seek { width: 100%; accent-color: var(--trip-blue); }
.replay-seek:not(:focus) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.replay-chapter { flex: none; min-width: 0; padding: .25rem 0 .6rem; }
.replay-chapter h2 {
  margin: 0 0 .15rem;
  font-size: clamp(1.0625rem, 1.65vw, 1.25rem);
  font-weight: 700;
  line-height: 1.28;
  text-wrap: balance;
  overflow-wrap: anywhere;
}
.replay-chapter--day h2 { font-size: 1.25rem; }
.replay-chapter p { margin: 0; color: var(--trip-muted); font-size: .75rem; line-height: 1.45; }
.replay-travel { color: var(--trip-blue); }
.replay-gallery { margin-bottom: .5rem; }
.replay-images {
  display: grid;
  height: clamp(5.5rem, 14dvh, 8rem);
  gap: .25rem;
  overflow: hidden;
  border-radius: .5rem;
  background: var(--trip-soft);
}
.replay-images--pair { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.replay-images img { width: 100%; height: 100%; min-height: 0; object-fit: cover; }
.replay-thumbnails { display: flex; gap: .3rem; overflow-x: auto; margin-top: .35rem; padding: .15rem; }
.replay-thumbnails button {
  flex: 0 0 2.55rem;
  height: 1.8rem;
  overflow: hidden;
  padding: 2px;
  border: 1px solid transparent;
  border-radius: .3rem;
}
.replay-thumbnails button[aria-pressed='true'] { border-color: var(--trip-blue); }
.replay-thumbnails img { width: 100%; height: 100%; border-radius: .15rem; object-fit: cover; }
.replay-controls {
  --replay-control-hit: 2rem;
  display: flex;
  flex: none;
  align-items: center;
  gap: .125rem;
  padding-top: .25rem;
  border-top: 1px solid var(--trip-stroke);
}
.replay-controls button {
  position: relative;
  isolation: isolate;
  display: inline-grid;
  min-width: var(--replay-control-hit);
  min-height: var(--replay-control-hit);
  place-items: center;
  border-radius: 999px;
  color: var(--trip-muted);
}
.replay-controls button::before {
  position: absolute;
  z-index: -1;
  inset: 50% auto auto 50%;
  width: 2rem;
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  border-radius: inherit;
  content: '';
}
.replay-controls button:enabled:hover { color: var(--trip-blue); }
.replay-controls button:enabled:hover::before, .replay-speed::before { background: var(--trip-soft); }
.replay-controls svg { width: .95rem; height: .95rem; }
.replay-controls .playback-toggle { color: var(--trip-paper); }
.replay-controls .playback-toggle::before { background: var(--trip-ink); }
.replay-controls .playback-toggle:enabled:hover { color: var(--trip-paper); }
.replay-controls .playback-toggle:enabled:hover::before { background: color-mix(in srgb, var(--trip-ink) 75%, var(--trip-blue)); }
.replay-controls .playback-toggle svg { width: 1.125rem; height: 1.125rem; }
.pause-glyph { width: .5rem; height: .625rem; border-inline: 2px solid currentColor; }
.replay-controls .replay-speed { margin-left: auto; min-width: max(2.25rem, var(--replay-control-hit)); font-size: .75rem; font-weight: 650; }
.replay-speed::before { width: 2.25rem; height: 1.625rem; }

@media (max-width: 800px) {
  .replay-card { padding: .2rem .75rem .25rem; }
  .replay-images { height: clamp(4.5rem, 12dvh, 7rem); }
  .replay-controls { --replay-control-hit: 2.75rem; }
}
</style>
