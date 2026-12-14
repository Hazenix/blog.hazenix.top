<template>
  <section class="trip-calendar" aria-labelledby="trip-calendar-title">
    <h1 id="trip-calendar-title">旅行日历</h1>

    <div class="calendar-layout">
      <section aria-labelledby="trip-calendar-month">
        <header class="month-header">
          <h2 id="trip-calendar-month" aria-live="polite">{{ month.format('YYYY 年 M 月') }}</h2>
          <div class="month-controls">
            <button type="button" aria-label="上个月" @click="moveMonth(-1)"><ArrowLeft aria-hidden="true" /></button>
            <button type="button" aria-label="下个月" @click="moveMonth(1)"><ArrowRight aria-hidden="true" /></button>
          </div>
        </header>
        <div class="calendar-weekdays" aria-hidden="true">
          <span v-for="weekday in weekdays" :key="weekday">{{ weekday }}</span>
        </div>
        <div ref="dayGrid" class="calendar-grid" role="group" aria-label="选择日期" @keydown="moveDayFocus">
          <template v-for="(cell, index) in cells" :key="cell?.date || index">
            <button
              v-if="cell"
              type="button"
              class="calendar-day"
              :class="{ 'has-trips': cell.count }"
              :data-calendar-date="cell.date"
              :tabindex="cell.date === selectedDate ? 0 : -1"
              :aria-pressed="cell.date === selectedDate"
              :aria-current="cell.date === today ? 'date' : undefined"
              :aria-label="`${cell.label}${cell.count ? `，${cell.count} 段旅程` : ''}`"
              @click="selectDay(cell.date)"
            >
              <span>{{ cell.day }}</span>
              <span v-if="cell.count" class="day-marker" aria-hidden="true" />
            </button>
            <span v-else aria-hidden="true" class="calendar-blank" />
          </template>
        </div>
      </section>

      <section class="calendar-agenda" aria-labelledby="trip-calendar-date">
        <header class="agenda-header">
          <h2 id="trip-calendar-date"><time :datetime="selectedDate">{{ agendaDate.format('M 月 D 日') }}</time></h2>
          <span>周{{ weekdays[(agendaDate.day() + 6) % 7] }}</span>
        </header>
        <div aria-live="polite" :aria-busy="loading">
          <p v-if="loading && !selectedTrips.length" class="agenda-message">正在加载旅程…</p>
          <ul v-if="selectedTrips.length" class="agenda-list">
            <li v-for="trip in selectedTrips" :key="trip.slug">
              <RouterLink
                :to="{ name: 'Trips', params: { slug: trip.slug }, query: { day: selectedDate } }"
                class="agenda-trip"
                :class="{ 'agenda-featured': trip.cover && selectedTrips.length === 1 }"
              >
                <img v-if="trip.cover" :src="getThumbnailUrl(trip.cover, 600)" alt="" />
                <div class="agenda-trip-copy">
                  <h3>{{ trip.title }}</h3>
                  <p>{{ tripDateLabel(trip) }}<template v-if="trip.stopCount"> · {{ trip.stopCount }} 站</template></p>
                </div>
                <ArrowRight class="agenda-arrow" aria-hidden="true" />
              </RouterLink>
            </li>
          </ul>
          <div v-if="failed" class="agenda-retry">
            <p class="agenda-message">已发布旅程加载失败。</p>
            <button type="button" @click="emit('retry')">重试</button>
          </div>
          <p v-else-if="!loading && !selectedTrips.length" class="agenda-message">这一天没有旅行记录。</p>
        </div>
      </section>
    </div>
  </section>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowLeft, ArrowRight } from '@element-plus/icons-vue'
import dayjs from 'dayjs'
import { getThumbnailUrl } from '@/utils/apiConfig'

const props = defineProps({
  trips: { type: Array, required: true },
  loading: Boolean,
  failed: Boolean,
  initialDate: { type: String, default: '' },
})
const emit = defineEmits(['retry', 'select-date'])

const weekdays = ['一', '二', '三', '四', '五', '六', '日']
const dateFormat = 'YYYY-MM-DD'
const today = dayjs().format(dateFormat)
const dayGrid = ref(null)
const selectedDate = ref(today)
const month = computed(() => dayjs(selectedDate.value).startOf('month'))
const agendaDate = computed(() => dayjs(selectedDate.value))
const datedTrips = computed(() => props.trips.flatMap((trip) => {
  const start = validDate(trip.start) || validDate(trip.end)
  if (!start) return []
  const end = validDate(trip.end)
  return [{ ...trip, start, end: end >= start ? end : start }]
}))
const selectedTrips = computed(() => tripsOn(selectedDate.value))
let hasChosenDate = false

const cells = computed(() => {
  const first = month.value
  const leading = (first.day() + 6) % 7
  const days = first.daysInMonth()
  // 补齐周一开头的首周和最后一周，跨月日期不参与本月选择。
  return Array.from({ length: Math.ceil((leading + days) / 7) * 7 }, (_, index) => {
    const day = index - leading + 1
    if (day < 1 || day > days) return null
    const value = first.date(day)
    const date = value.format(dateFormat)
    return { date, day, count: tripsOn(date).length, label: value.format('YYYY 年 M 月 D 日') }
  })
})

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).format(dateFormat) === value
    ? value
    : ''
}

function tripsOn(date) {
  // 补齐后的 ISO 日期可以直接比较，包含跨月、跨年的旅程两端。
  return datedTrips.value.filter(trip => trip.start <= date && date <= trip.end)
}

function tripDateLabel(trip) {
  const start = dayjs(trip.start)
  const end = dayjs(trip.end)
  if (trip.start === trip.end) return start.format('M 月 D 日')
  if (start.year() !== end.year()) return `${start.format('YYYY 年 M 月 D 日')} – ${end.format('YYYY 年 M 月 D 日')}`
  return `${start.format('M 月 D 日')} – ${end.format('M 月 D 日')}`
}

function selectDay(date) {
  hasChosenDate = true
  selectedDate.value = date
  emit('select-date', date)
}

function moveMonth(offset) {
  const nextMonth = month.value.add(offset, 'month')
  const firstTripDay = cellsInMonth(nextMonth)
  selectDay(firstTripDay || nextMonth.format(dateFormat))
}

function cellsInMonth(target) {
  const start = target.format(dateFormat)
  const end = target.endOf('month').format(dateFormat)
  const firstTrip = datedTrips.value.find(trip => trip.start <= end && trip.end >= start)
  if (!firstTrip) return ''
  return firstTrip.start < start ? start : firstTrip.start
}

async function moveDayFocus(event) {
  const date = event.target.dataset?.calendarDate
  const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
  if (!date || offset === undefined || event.altKey || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  const nextDate = dayjs(date).add(offset, 'day').format(dateFormat)
  selectDay(nextDate)
  await nextTick()
  dayGrid.value?.querySelector(`[data-calendar-date="${nextDate}"]`)?.focus()
}

watch(() => props.initialDate, (value) => {
  const date = validDate(value)
  if (!date) return
  hasChosenDate = true
  selectedDate.value = date
}, { immediate: true })

watch(datedTrips, ([first]) => {
  if (!hasChosenDate && first) selectedDate.value = first.start
}, { immediate: true })
</script>

<style scoped>
.trip-calendar {
  --calendar-ink: var(--trip-ink, #14283c);
  --calendar-muted: var(--trip-muted, #50647b);
  --calendar-accent: var(--trip-blue, #1c5fc0);
  --calendar-paper: var(--trip-paper, #fbfcff);
  --calendar-soft: var(--trip-soft, #eef5ff);
  --calendar-line: var(--trip-stroke, #dde6ef);
  width: min(100%, 64rem);
  margin-inline: auto;
  padding: clamp(1.25rem, 3vw, 2.5rem) clamp(1rem, 3vw, 2rem) 2.5rem;
  color: var(--calendar-ink);
  font-variant-numeric: tabular-nums;
}

:global(.dark) .trip-calendar {
  --calendar-ink: var(--trip-ink, #ecf4ff);
  --calendar-muted: var(--trip-muted, #a9bfd8);
  --calendar-accent: var(--trip-blue, #9bc8ff);
  --calendar-paper: var(--trip-paper, #152236);
  --calendar-soft: var(--trip-soft, #203551);
  --calendar-line: var(--trip-stroke, #344b66);
}

.trip-calendar h1 {
  margin: 0 0 clamp(.875rem, 2.2vw, 1.625rem);
  font-size: clamp(1.625rem, 2.6vw, 2rem);
  font-weight: 700;
  letter-spacing: -.025em;
  line-height: 1.18;
}

.calendar-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) minmax(15rem, 1fr);
  align-items: start;
  gap: clamp(1.125rem, 3.5vw, 2.75rem);
}

.month-header,
.agenda-header {
  display: flex;
  align-items: center;
  min-height: 2.25rem;
  margin-bottom: .625rem;
}

.month-header { justify-content: space-between; gap: .5rem; }
.month-header h2, .agenda-header h2 { margin: 0; font-size: 1rem; font-weight: 680; }
.month-controls { display: flex; gap: .25rem; }

.month-controls button {
  position: relative;
  isolation: isolate;
  display: grid;
  width: 2.25rem;
  height: 2.25rem;
  place-items: center;
  border-radius: 50%;
  color: var(--calendar-ink);
}

.month-controls button::before {
  position: absolute;
  z-index: -1;
  width: 2rem;
  height: 2rem;
  border: 1px solid var(--calendar-line);
  border-radius: 50%;
  background: var(--calendar-paper);
  content: '';
}

.month-controls svg, .agenda-arrow { width: 1rem; height: 1rem; }
.month-controls button:hover, .agenda-trip:hover h3 { color: var(--calendar-accent); }
.month-controls button:hover::before { background: var(--calendar-soft); }

.trip-calendar :is(button, a):focus-visible {
  outline: 2px solid var(--calendar-accent);
  outline-offset: 2px;
}

.calendar-weekdays, .calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
}

.calendar-weekdays {
  padding: 0 0 .5rem;
  color: var(--calendar-muted);
  font-size: .75rem;
  font-weight: 550;
  text-align: center;
}

.calendar-grid {
  isolation: isolate;
  border-bottom: 1px solid var(--calendar-line);
}

.calendar-day, .calendar-blank {
  min-height: clamp(2.75rem, 5.15vw, 3.625rem);
  border-top: 1px solid var(--calendar-line);
}

.calendar-day {
  position: relative;
  display: grid;
  place-items: center;
  color: var(--calendar-ink);
  font-size: .9375rem;
}

.calendar-day > span:first-child {
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  border-radius: 50%;
}

.calendar-day.has-trips { color: var(--calendar-accent); font-weight: 680; }
.calendar-day:hover > span:first-child { background: var(--calendar-soft); }

.calendar-day[aria-current='date'] > span:first-child {
  text-decoration: underline;
  text-underline-offset: .26em;
}

.calendar-day[aria-pressed='true'] > span:first-child {
  color: var(--calendar-paper);
  background: var(--calendar-accent);
  font-weight: 700;
}

.calendar-day.has-trips[aria-pressed='true'] > span:first-child { padding-bottom: .2rem; }
.calendar-day:focus-visible { z-index: 2; outline-offset: -3px; border-radius: .375rem; }

.day-marker {
  position: absolute;
  top: calc(50% + .8rem);
  width: .25rem;
  height: .25rem;
  border-radius: 50%;
  background: currentColor;
}

.calendar-day[aria-pressed='true'] .day-marker {
  top: calc(50% + .55rem);
  background: var(--calendar-paper);
}

.calendar-agenda {
  min-width: 0;
  padding-left: clamp(1rem, 2.5vw, 1.75rem);
  border-left: 1px solid var(--calendar-line);
}

.agenda-header { gap: .6rem; }
.agenda-header > span { color: var(--calendar-muted); font-size: .84rem; }
.agenda-list { list-style: none; margin: 0; padding: 0; }
.agenda-list li + li { margin-top: .55rem; }

.agenda-trip {
  position: relative;
  display: flex;
  align-items: center;
  gap: .625rem;
  border-radius: .75rem;
  color: inherit;
}

.agenda-trip:not(.agenda-featured) { padding: .5rem 0; }
.agenda-trip:not(.agenda-featured) img {
  width: 4rem;
  height: 3rem;
  flex: none;
  border-radius: .4rem;
  object-fit: cover;
}

.agenda-trip-copy { flex: 1; min-width: 0; }
.agenda-trip-copy h3 { margin: 0; font-size: 1rem; line-height: 1.4; font-weight: 700; overflow-wrap: anywhere; }
.agenda-trip-copy p, .agenda-message { color: var(--calendar-muted); font-size: .86rem; line-height: 1.5; }
.agenda-trip-copy p { margin: .3rem 0 0; }
.agenda-arrow { margin-right: .5rem; flex: none; color: var(--calendar-accent); }

.agenda-featured { display: block; }
.agenda-featured img {
  display: block;
  width: 100%;
  aspect-ratio: 1.65;
  border-radius: .75rem;
  object-fit: cover;
}
.agenda-featured .agenda-trip-copy { padding: .625rem 1.625rem 0 0; }
.agenda-featured .agenda-arrow { position: absolute; right: 0; bottom: .625rem; margin: 0; }

.agenda-message { margin: .2rem 0 0; }
.agenda-retry { margin-top: .6rem; }
.agenda-retry button { min-height: 2.75rem; color: var(--calendar-accent); text-decoration: underline; text-underline-offset: .2em; }

@media (max-width: 720px) {
  .calendar-layout { grid-template-columns: minmax(0, 1fr); gap: 1.25rem; }
  .calendar-agenda { padding-left: 0; border-left: 0; }
  .agenda-header { min-height: 1.5rem; margin-bottom: .625rem; }
  .agenda-featured img { max-height: 11rem; }
}

@media (pointer: coarse) {
  .month-header { min-height: 2.75rem; }
  .month-controls { gap: 0; }
  .month-controls button { width: 2.75rem; height: 2.75rem; }
}
</style>
