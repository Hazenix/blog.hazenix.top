<template>
  <main v-if="calendarView" class="trip-surface trip-calendar-shell">
    <header class="calendar-topbar">
      <div class="calendar-topbar-inner">
        <TripHomeLink />
        <TripViewSwitch calendar :date="calendarDate" />
      </div>
    </header>
    <TripCalendar
      :trips="trips"
      :loading="listLoading"
      :failed="listFailed"
      :initial-date="calendarDate"
      @retry="loadPublished"
      @select-date="rememberCalendarDate"
    />
  </main>
  <TripExperience
    v-else
    :trip="displayTrip"
    :overview="!currentTrip"
    :day="selectedDay"
    :demo="Boolean(demoTrip && currentTrip?.slug === demoTrip.slug)"
    @open-overview-trip="openPreview"
  >
    <template #views="{ activeDate }">
      <TripViewSwitch :map-slug="slug" :map-day="selectedDay" :date="activeDate || currentTrip?.start" />
    </template>
    <template #overview>
      <section class="trip-directory" aria-labelledby="trip-directory-title">
        <header class="directory-header">
          <h1 id="trip-directory-title">全部旅程</h1>
          <span v-if="trips.length">{{ trips.length }} 段旅程</span>
        </header>

        <p v-if="slug && !currentTrip && !detailError" class="directory-message" role="status">正在加载旅程…</p>
        <div v-if="detailError" class="directory-message" role="status">
          <p>{{ detailError }}</p>
          <RouterLink :to="{ name: 'Trips', params: { slug: '' } }">返回全部旅程</RouterLink>
        </div>

        <ul v-if="trips.length" class="directory-list" aria-label="全部旅程">
          <li v-for="(item, index) in trips" :key="item.slug">
            <RouterLink
              :to="{ name: 'Trips', params: { slug: item.slug } }"
              class="directory-link"
              :class="{ 'directory-featured': index === 0 }"
              :data-trip-open="item.slug"
            >
              <img v-if="item.cover" :src="item.cover" alt="" :loading="index === 0 ? 'eager' : 'lazy'" />
              <div class="directory-copy">
                <div class="directory-info">
                  <h2>{{ item.title }}</h2>
                  <p v-if="item.start || item.end || item.stopCount">
                    {{ dateRange(item.start, item.end) }}<template v-if="(item.start || item.end) && item.stopCount"> · </template><template v-if="item.stopCount">{{ item.stopCount }} 站</template>
                  </p>
                </div>
                <ArrowRight class="directory-arrow" aria-hidden="true" />
              </div>
            </RouterLink>
          </li>
        </ul>

        <div v-if="listFailed" class="directory-message" role="status">
          <p>已发布旅程加载失败。</p>
          <button type="button" @click="loadPublished">重试</button>
        </div>
        <p v-else-if="!trips.length && !slug" class="directory-message" role="status">
          {{ listLoading ? '正在加载旅程…' : '暂无已发布的旅程。' }}
        </p>
        <p v-if="!slug && !previewTrip && failedPreviewSlug && failedPreviewSlug === leadingSlug" class="directory-message" role="status">
          地图预览暂不可用，仍可打开旅程。
        </p>
      </section>
    </template>
  </TripExperience>
</template>

<script setup>
import { computed, defineAsyncComponent, ref, shallowReactive, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRight } from '@element-plus/icons-vue'
import { tripApi } from '@/api/publicTrips'
import TripExperience from '@/components/trips/TripExperience.vue'
import TripHomeLink from '@/components/trips/TripHomeLink.vue'
import TripViewSwitch from '@/components/trips/TripViewSwitch.vue'

const TripCalendar = defineAsyncComponent(() => import('@/components/trips/TripCalendar.vue'))

const emptyTrip = { days: [], legs: [] }
const demoSlug = 'west-lake-weekend'
const demoRequest = import.meta.env.DEV
  ? import('@/data/trips/west-lake-weekend').then(({ demoTrip }) => demoTrip).catch(() => null)
  : Promise.resolve(null)
const route = useRoute()
const router = useRouter()
const slug = computed(() => route.params.slug || '')
const calendarView = computed(() => !slug.value && route.query.view === 'calendar')
const calendarDate = computed(() => typeof route.query.date === 'string' ? route.query.date : undefined)
const selectedDay = computed(() => typeof route.query.day === 'string' ? route.query.day : undefined)
const demoTrip = shallowRef()
const publishedTrips = shallowRef([])
const details = shallowReactive(new Map())
const requests = new Map()
const listLoading = ref(true)
const listFailed = ref(false)
const failedDetail = shallowRef()
const failedPreviewSlug = ref('')

const trips = computed(() => demoTrip.value
  ? [demoTrip.value, ...publishedTrips.value.filter(item => item.slug !== demoSlug)]
  : publishedTrips.value
)
const leadingSlug = computed(() => trips.value[0]?.slug)
const currentTrip = computed(() => tripBySlug(slug.value))
const previewTrip = computed(() => tripBySlug(leadingSlug.value))
const displayTrip = computed(() => currentTrip.value ?? previewTrip.value ?? emptyTrip)
const detailError = computed(() => failedDetail.value?.slug === slug.value ? failedDetail.value.message : '')

function tripBySlug(tripSlug) {
  return demoTrip.value?.slug === tripSlug ? demoTrip.value : details.get(tripSlug)
}

// 预览与详情共用正在读取的请求和已读数据，点首张卡片时可直接在同一张地图里展开。
function loadDetail(tripSlug) {
  const loadedTrip = tripBySlug(tripSlug)
  if (loadedTrip) return Promise.resolve(loadedTrip)
  if (!requests.has(tripSlug)) {
    const response = import.meta.env.DEV && tripSlug === demoSlug
      ? demoRequest.then(sample => sample ?? tripApi.get(tripSlug))
      : tripApi.get(tripSlug)
    const request = response
      .then((trip) => {
        details.set(tripSlug, trip)
        return trip
      })
      .finally(() => requests.delete(tripSlug))
    requests.set(tripSlug, request)
  }
  return requests.get(tripSlug)
}

async function loadPublished() {
  listLoading.value = true
  listFailed.value = false
  try {
    const entries = await tripApi.list()
    if (!Array.isArray(entries)) throw new TypeError('Invalid trip list')
    publishedTrips.value = entries
  } catch {
    listFailed.value = true
  } finally {
    listLoading.value = false
  }
}

function openPreview() {
  if (previewTrip.value) void router.push({ name: 'Trips', params: { slug: previewTrip.value.slug } })
}

function rememberCalendarDate(date) {
  if (date === calendarDate.value) return
  void router.replace({ query: { ...route.query, date } })
}

function dateRange(start, end) {
  const dates = [...new Set([start, end].filter(Boolean))]
  return dates.map((date, index) => {
    const [year, month, day] = date.split('-')
    if (!month || !day) return date
    const prefix = index === 0 || dates[0].slice(0, 4) !== year ? `${year} 年 ` : ''
    return `${prefix}${Number(month)} 月 ${Number(day)} 日`
  }).join(' – ')
}

void demoRequest.then((sample) => { demoTrip.value = sample })
void loadPublished()

watch(leadingSlug, async (tripSlug) => {
  failedPreviewSlug.value = ''
  if (!tripSlug) return
  try {
    await loadDetail(tripSlug)
  } catch {
    if (leadingSlug.value === tripSlug) failedPreviewSlug.value = tripSlug
  }
}, { immediate: true })

watch(slug, async (tripSlug) => {
  failedDetail.value = undefined
  if (!tripSlug) return
  try {
    await loadDetail(tripSlug)
  } catch (error) {
    if (slug.value !== tripSlug) return
    failedDetail.value = {
      slug: tripSlug,
      message: error?.response?.status === 404 ? '这趟旅程暂不可查看。' : '旅程加载失败，请稍后重试。',
    }
  }
}, { immediate: true })
</script>

<style scoped>
.trip-calendar-shell {
  min-height: 100dvh;
  color: var(--trip-ink);
  background: var(--trip-canvas);
}

.calendar-topbar {
  padding: max(.625rem, env(safe-area-inset-top)) clamp(1rem, 4vw, 3rem) .625rem;
  border-bottom: 1px solid var(--trip-stroke);
}

.calendar-topbar-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: .75rem;
  max-width: 72rem;
  margin-inline: auto;
}

.trip-directory {
  color: var(--trip-ink);
}

.directory-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: .375rem .75rem;
  margin: .1875rem 0 1rem;
}

.directory-header h1 {
  margin: 0;
  font-size: clamp(1.375rem, 2.2vw, 1.75rem);
  font-weight: 690;
  line-height: 1.15;
  letter-spacing: -.025em;
}

.directory-header span,
.directory-info p,
.directory-message {
  color: var(--trip-muted);
  font-size: .8125rem;
}

.directory-list {
  display: grid;
  gap: .875rem;
  list-style: none;
  margin: 0;
  padding: 0;
}

.directory-link {
  display: flex;
  align-items: center;
  gap: .75rem;
  border-radius: .625rem;
  color: inherit;
}

.directory-link:is(:hover, :focus-visible) h2 { color: var(--trip-blue); }
.directory-list li + li { padding-top: .875rem; border-top: 1px solid var(--trip-stroke); }

.directory-link img {
  width: 25%;
  aspect-ratio: 4 / 3;
  border-radius: .625rem;
  object-fit: cover;
}

.directory-featured {
  display: block;
}

.directory-featured img {
  display: block;
  width: 100%;
  aspect-ratio: 1.75;
}

.directory-copy {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  gap: .75rem;
  padding: 0 .125rem 0 0;
}

.directory-featured .directory-copy { padding-top: .625rem; }

.directory-info {
  min-width: 0;
}

.directory-info h2 {
  margin: 0;
  font-size: .9375rem;
  font-weight: 675;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.directory-featured h2 {
  font-size: 1.0625rem;
}

.directory-info p {
  margin: .1875rem 0 0;
  font-variant-numeric: tabular-nums;
}

.directory-arrow {
  flex: none;
  width: .875rem;
  height: .875rem;
  color: var(--trip-muted);
}

.directory-message {
  margin: .75rem 0;
  line-height: 1.55;
}

.directory-message :is(a, button) {
  color: var(--trip-blue);
  text-decoration: underline;
  text-underline-offset: .16em;
}

@media (max-width: 800px) {
  .directory-header {
    margin: .1rem 0 .85rem;
  }

  .directory-featured img {
    aspect-ratio: 16 / 9;
    max-height: 29dvh;
  }
}

@media (prefers-reduced-motion: reduce) {
  .directory-link {
    transition: none;
  }
}
</style>
