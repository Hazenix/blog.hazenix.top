<template>
  <section class="mx-auto max-w-7xl space-y-5" aria-labelledby="trip-edit-title" :aria-busy="loading || busy">
    <header class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <router-link class="text-sm font-medium text-blue-700 hover:underline dark:text-blue-300" :to="{ name: 'AdminTrips' }">
          返回行程列表
        </router-link>
        <div class="mt-2 flex flex-wrap items-center gap-3">
          <h1 id="trip-edit-title" class="text-2xl font-semibold text-gray-900 dark:text-gray-100">
            {{ draft.title || (route.params.id ? '编辑行程' : '新建行程') }}
          </h1>
          <el-tag v-if="record" :type="record.hasPublished ? 'success' : 'info'">
            {{ record.hasPublished ? '已发布' : '草稿' }}
          </el-tag>
          <el-tag v-if="record?.hasPublished && (record.hasDraftChanges || dirty)" type="warning">
            有未发布修改
          </el-tag>
        </div>
      </div>
      <router-link
        v-if="record?.hasPublished"
        :to="'/trips/' + encodeURIComponent(record.slug)"
        class="text-sm font-medium text-blue-700 hover:underline dark:text-blue-300"
      >查看线上版本</router-link>
    </header>

    <p v-if="loading" role="status">正在加载行程…</p>
    <el-alert v-else-if="loadError" :title="loadError" type="error" show-icon :closable="false">
      <el-button link type="primary" @click="loadTrip(route.params.id)">重新加载</el-button>
    </el-alert>

    <template v-else>
      <fieldset :disabled="busy" class="min-w-0 space-y-5">
        <section class="trip-admin-surface">
          <h2 class="trip-admin-heading">基本信息</h2>
          <el-form label-position="top" class="grid gap-x-5 md:grid-cols-2" @submit.prevent>
            <el-form-item label="行程名称" for="trip-title">
              <el-input id="trip-title" v-model="draft.title" maxlength="100" placeholder="例如：南京周末两日游" />
            </el-form-item>
            <el-form-item label="链接标识" for="trip-slug">
              <el-input id="trip-slug" v-model="slug" maxlength="80" :disabled="slugLocked" placeholder="例如：nanjing-weekend">
                <template #prepend>/trips/</template>
              </el-input>
            </el-form-item>
          </el-form>
          <div v-if="draft.cover" class="flex items-center gap-3">
            <img :src="getThumbnailUrl(draft.cover, 160)" alt="行程封面" class="h-14 w-20 rounded-md object-cover" />
            <el-button link @click="draft.cover = null">清除封面</el-button>
          </div>
          <p v-else class="text-sm text-gray-600 dark:text-gray-300">可从地点照片设为封面。</p>
        </section>

        <div class="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(260px,0.8fr)_minmax(0,1.4fr)]">
          <section class="trip-admin-surface">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="trip-admin-heading">行程安排</h2>
              <el-button text type="primary" :icon="Plus" @click="addDay">添加一天</el-button>
            </div>
            <p v-if="!draft.days.length" class="mt-4 text-sm text-gray-600 dark:text-gray-300">添加日期后，就能添加当天的地点。</p>
            <ol v-else class="mt-3 divide-y divide-gray-200 dark:divide-gray-700">
              <li v-for="day in draft.days" :key="day.id" class="py-3 first:pt-1 last:pb-0">
                <div class="flex items-center gap-2">
                  <el-date-picker
                    :model-value="day.date"
                    type="date"
                    value-format="YYYY-MM-DD"
                    format="YYYY-MM-DD"
                    :clearable="false"
                    :aria-label="'行程日期 ' + day.date"
                    @update:model-value="changeDayDate(day, $event)"
                  />
                  <el-button text type="danger" :icon="Delete" :aria-label="'移除 ' + day.date" @click="removeDay(day)" />
                </div>
                <ol v-if="day.stops.length" class="mt-2 space-y-1">
                  <li v-for="(stop, index) in day.stops" :key="stop.id">
                    <button
                      type="button"
                      class="w-full rounded-lg px-3 py-2 text-left text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                      :class="selectedStopId === stop.id
                        ? 'bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-200'
                        : 'text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700'"
                      :aria-pressed="selectedStopId === stop.id"
                      @click="selectStop(stop.id, true)"
                    >{{ index + 1 }}. {{ stop.name || '未命名地点' }}</button>
                  </li>
                </ol>
                <el-button class="mt-2" text type="primary" :icon="Plus" @click="addStop(day)">添加地点</el-button>
              </li>
            </ol>
          </section>

          <section class="trip-admin-surface">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="trip-admin-heading">{{ currentStop ? '地点与路线' : '行程地图' }}</h2>
              <el-button
                v-if="currentStop"
                :type="pickMode === 'stop' ? 'primary' : 'default'"
                :aria-pressed="pickMode === 'stop'"
                :disabled="!mapReady"
                @click="togglePickMode('stop')"
              >{{ pickMode === 'stop' ? '取消选点' : '在地图选点' }}</el-button>
            </div>
            <div ref="mapFrame" class="mt-3 h-72 overflow-hidden rounded-lg bg-gray-100 dark:bg-gray-900">
              <TripMap
                ref="tripMap"
                :trip="mapTrip"
                :active-stop-id="selectedStopId"
                :pick-mode="Boolean(pickMode)"
                @ready="mapReady = $event"
                @pick="pickCoordinate"
                @select-stop="selectStop"
              />
            </div>
            <p v-if="pickMode" class="mt-2 text-sm text-blue-800 dark:text-blue-200" role="status">
              {{ pickMode === 'stop' ? '点击地图，为当前地点设置坐标。' : '按行进顺序点击地图，添加途经点。' }}
            </p>

            <template v-if="currentStop">
              <div class="mt-4 flex flex-wrap items-center gap-2">
                <el-button size="small" :disabled="currentEntry.index === 0" @click="moveStop(-1)">上移</el-button>
                <el-button size="small" :disabled="currentEntry.index === currentEntry.day.stops.length - 1" @click="moveStop(1)">下移</el-button>
                <el-select
                  v-if="draft.days.length > 1"
                  class="max-w-36"
                  placeholder="移到其他日期"
                  aria-label="移到其他日期"
                  size="small"
                  :model-value="undefined"
                  @change="moveStopToDay"
                >
                  <el-option v-for="day in draft.days.filter(day => day.id !== currentEntry.day.id)" :key="day.id" :value="day.id" :label="day.date" />
                </el-select>
                <el-button size="small" text type="danger" @click="removeStop">移除地点</el-button>
              </div>

              <el-form class="mt-4" label-position="top" @submit.prevent>
                <div class="grid gap-x-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.5fr)]">
                  <el-form-item label="地点名称" for="trip-stop-name">
                    <el-input id="trip-stop-name" v-model="currentStop.name" maxlength="100" />
                  </el-form-item>
                  <el-form-item label="时间" for="trip-stop-time">
                    <el-input id="trip-stop-time" v-model="currentStop.time" type="time" />
                  </el-form-item>
                </div>
                <div class="grid grid-cols-2 gap-x-4">
                  <el-form-item label="经度" for="trip-stop-longitude">
                    <el-input-number
                      id="trip-stop-longitude"
                      :model-value="currentStop.coordinates?.[0] ?? undefined"
                      :min="-180"
                      :max="180"
                      :precision="6"
                      :controls="false"
                      class="!w-full"
                      @change="setCoordinatePart(0, $event)"
                    />
                  </el-form-item>
                  <el-form-item label="纬度" for="trip-stop-latitude">
                    <el-input-number
                      id="trip-stop-latitude"
                      :model-value="currentStop.coordinates?.[1] ?? undefined"
                      :min="-90"
                      :max="90"
                      :precision="6"
                      :controls="false"
                      class="!w-full"
                      @change="setCoordinatePart(1, $event)"
                    />
                  </el-form-item>
                </div>
                <el-form-item label="备注" for="trip-stop-note">
                  <el-input id="trip-stop-note" v-model="currentStop.note" type="textarea" :rows="2" maxlength="2000" />
                </el-form-item>
              </el-form>

              <section class="border-y border-gray-200 py-4 dark:border-gray-700" aria-labelledby="trip-photo-heading">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h3 id="trip-photo-heading" class="font-medium text-gray-900 dark:text-gray-100">地点照片</h3>
                  <label class="inline-flex min-h-8 cursor-pointer items-center rounded-md px-2 text-sm font-medium text-blue-700 hover:underline focus-within:outline dark:text-blue-300">
                    <input
                      class="sr-only"
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/gif"
                      @change="selectPhotos"
                    />
                    添加照片
                  </label>
                </div>
                <p class="mt-1 text-sm text-gray-600 dark:text-gray-300">JPEG、PNG 或 GIF，每张不超过 1 MB。</p>
                <ul v-if="currentStop.photos.length" class="mt-3 grid gap-3 sm:grid-cols-2">
                  <li v-for="(photo, index) in currentStop.photos" :key="photo" class="min-w-0 rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                    <img :src="getThumbnailUrl(photo, 320)" :alt="'地点照片 ' + (index + 1)" class="aspect-video w-full rounded-md object-cover" loading="lazy" />
                    <div class="mt-1 flex flex-wrap items-center gap-x-2">
                      <el-button v-if="draft.cover !== photo" class="!ml-0" link type="primary" @click="draft.cover = photo">设为封面</el-button>
                      <span v-else class="text-sm font-medium text-blue-800 dark:text-blue-200">封面</span>
                      <el-button class="!ml-0" link :disabled="index === 0" @click="movePhoto(index, -1)">前移</el-button>
                      <el-button class="!ml-0" link :disabled="index === currentStop.photos.length - 1" @click="movePhoto(index, 1)">后移</el-button>
                      <el-button class="!ml-0" link type="danger" @click="removePhoto(photo)">移除</el-button>
                    </div>
                  </li>
                </ul>
                <ul v-if="currentUploads.length" class="mt-3 space-y-2 text-sm" aria-live="polite">
                  <li v-for="upload in currentUploads" :key="upload.id" class="flex flex-wrap items-center gap-x-2">
                    <span class="max-w-full break-all">{{ upload.file.name }}</span>
                    <span v-if="upload.pending" class="text-gray-700 dark:text-gray-300">正在上传…</span>
                    <template v-else>
                      <span class="text-red-700 dark:text-red-300">{{ upload.error }}</span>
                      <el-button v-if="upload.retryable" link type="primary" @click="uploadPhoto(upload)">重试</el-button>
                      <el-button link @click="discardUpload(upload)">移除</el-button>
                    </template>
                  </li>
                </ul>
              </section>

              <section v-if="currentLeg" class="mt-4" aria-labelledby="trip-leg-heading">
                <h3 id="trip-leg-heading" class="font-medium text-gray-900 dark:text-gray-100">
                  下一段 · {{ nextStop?.name || '未命名地点' }}
                </h3>
                <div class="mt-2 flex flex-wrap items-center gap-2">
                  <el-select v-model="currentLeg.mode" aria-label="交通方式" class="max-w-32">
                    <el-option v-for="option in transportModes" :key="option.value" v-bind="option" />
                  </el-select>
                  <el-button
                    :type="pickMode === 'waypoint' ? 'primary' : 'default'"
                    :aria-pressed="pickMode === 'waypoint'"
                    :disabled="!mapReady || !canDrawPath"
                    @click="togglePickMode('waypoint')"
                  >{{ pickMode === 'waypoint' ? '完成绘制' : '添加途经点' }}</el-button>
                  <el-button v-if="currentLeg.path" text @click="clearPath(currentLeg)">恢复直线</el-button>
                </div>
                <p class="mt-2 text-sm text-gray-600 dark:text-gray-300">
                  {{ currentLeg.path ? '已添加 ' + (currentLeg.path.length - 2) + ' 个途经点' : '当前为直线示意' }}
                </p>
              </section>
            </template>
            <p v-else class="mt-3 text-sm text-gray-600 dark:text-gray-300">添加或选择一个地点，即可设置坐标、照片和交通方式。</p>
          </section>
        </div>
      </fieldset>

      <footer class="trip-admin-surface space-y-3">
        <el-alert v-if="actionError" :title="actionError" type="error" show-icon :closable="false" />
        <p v-if="uploads.length" class="text-sm text-gray-700 dark:text-gray-300" role="status">
          {{ pendingUploads ? '还有照片正在上传。' : '还有照片上传未成功，请返回对应地点重试或移除。' }}
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <el-button :disabled="busy || !stops.length" @click="preview = true">预览</el-button>
          <el-button :loading="busy" :disabled="Boolean(uploads.length)" @click="saveDraft">保存草稿</el-button>
          <el-button v-if="record?.hasPublished" text type="danger" :disabled="busy" @click="changePublication(false)">下架</el-button>
          <el-button type="primary" :loading="busy" :disabled="Boolean(uploads.length)" @click="changePublication(true)">
            {{ record?.hasPublished ? '发布更新' : '发布行程' }}
          </el-button>
        </div>
      </footer>
    </template>

    <el-dialog v-model="preview" title="行程预览" fullscreen destroy-on-close class="admin-trip-preview">
      <TripExperience v-if="preview" :trip="mapTrip" preview />
    </el-dialog>
  </section>
</template>

<script setup>
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { Delete, Plus } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { adminTripApi, tripErrorMessage } from '@/api/trips'
import { reconcileTripLegs, validCoordinate } from '@/components/admin/tripEditData'
import { getThumbnailUrl } from '@/utils/apiConfig'

const TripMap = defineAsyncComponent(() => import('@/components/trips/TripMap.vue'))
const TripExperience = defineAsyncComponent(() => import('@/components/trips/TripExperience.vue'))
const route = useRoute()
const router = useRouter()

const transportModes = [
  { value: 'walk', label: '步行' },
  { value: 'drive', label: '开车' },
  { value: 'taxi', label: '打车' },
  { value: 'transit', label: '公共交通' },
  { value: 'train', label: '火车' },
  { value: 'flight', label: '飞机' },
  { value: 'bike', label: '骑行' },
  { value: 'ferry', label: '轮渡' }
]
const photoTypes = new Set(['image/jpeg', 'image/png', 'image/gif'])
const record = ref(null)
const draft = ref({ title: '', days: [], legs: [], cover: null })
const slug = ref('')
const savedSnapshot = ref('')
const selectedStopId = ref(null)
const pickMode = ref('')
const mapReady = ref(false)
const tripMap = ref(null)
const mapFrame = ref(null)
const preview = ref(false)
const uploads = ref([])
const busy = ref(false)
const loading = ref(false)
const loadError = ref('')
const actionError = ref('')
let loadSequence = 0

const stops = computed(() => draft.value.days.flatMap(day => day.stops.map((stop, index) => ({ day, stop, index }))))
const currentEntry = computed(() => stops.value.find(({ stop }) => stop.id === selectedStopId.value))
const currentStop = computed(() => currentEntry.value?.stop)
const currentLeg = computed(() => draft.value.legs.find(leg => leg.from === selectedStopId.value))
const nextStop = computed(() => stops.value.find(({ stop }) => stop.id === currentLeg.value?.to)?.stop)
const canDrawPath = computed(() => validCoordinate(currentStop.value?.coordinates) && validCoordinate(nextStop.value?.coordinates))
const currentUploads = computed(() => uploads.value.filter(upload => upload.stopId === selectedStopId.value))
const pendingUploads = computed(() => uploads.value.some(upload => upload.pending))
const slugLocked = computed(() => record.value?.slugLocked ?? record.value?.hasPublished ?? false)
const tripPayload = computed(() => ({
  ...draft.value,
  title: draft.value.title.trim(),
  start: draft.value.days[0]?.date ?? null,
  end: draft.value.days.at(-1)?.date ?? null
}))
const mapTrip = computed(() => ({ slug: slug.value, ...tripPayload.value }))
const snapshot = computed(() => JSON.stringify({ slug: slug.value.trim(), draft: tripPayload.value }))
const dirty = computed(() => snapshot.value !== savedSnapshot.value || uploads.value.length > 0)

function today() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
}

function addDay() {
  const lastDate = draft.value.days.at(-1)?.date
  const date = lastDate ? new Date(Date.parse(lastDate) + 86_400_000).toISOString().slice(0, 10) : today()
  draft.value.days.push({ id: crypto.randomUUID(), date, stops: [] })
}

function changeDayDate(day, date) {
  if (!date || date === day.date) return
  if (draft.value.days.some(item => item.date === date)) {
    ElMessage.warning('该日期已有安排')
    return
  }
  day.date = date
  draft.value.days.sort((first, second) => first.date.localeCompare(second.date))
  syncLegs()
}

async function removeDay(day) {
  if (day.stops.some(stop => uploads.value.some(upload => upload.stopId === stop.id))) {
    ElMessage.warning('请先完成或移除当天的照片上传')
    return
  }
  if (day.stops.length && !await confirmAction('移除这一天及其地点？', '移除日期', '移除')) return
  draft.value.days = draft.value.days.filter(item => item.id !== day.id)
  clearRemovedCover(day.stops.flatMap(stop => stop.photos))
  if (!currentStop.value) selectStop(stops.value[0]?.stop.id ?? null)
  syncLegs()
}

function addStop(day) {
  const stop = { id: crypto.randomUUID(), name: '', coordinates: null, time: '', note: '', photos: [] }
  day.stops.push(stop)
  selectStop(stop.id)
  syncLegs()
}

function selectStop(id, focus = false) {
  selectedStopId.value = id
  pickMode.value = ''
  if (focus) tripMap.value?.focusStop(id)
}

function moveStop(offset) {
  const { day, index } = currentEntry.value
  const [stop] = day.stops.splice(index, 1)
  day.stops.splice(index + offset, 0, stop)
  syncLegs()
}

function moveStopToDay(dayId) {
  const target = draft.value.days.find(day => day.id === dayId)
  if (!target) return
  const { day, index } = currentEntry.value
  const [stop] = day.stops.splice(index, 1)
  target.stops.push(stop)
  syncLegs()
}

async function removeStop() {
  if (currentUploads.value.length) {
    ElMessage.warning('请先完成或移除该地点的照片上传')
    return
  }
  const { day, index, stop } = currentEntry.value
  if (!await confirmAction('移除「' + (stop.name || '未命名地点') + '」？', '移除地点', '移除')) return
  day.stops.splice(index, 1)
  clearRemovedCover(stop.photos)
  selectStop(day.stops[index]?.id ?? day.stops.at(-1)?.id ?? stops.value[0]?.stop.id ?? null)
  syncLegs()
}

function syncLegs() {
  draft.value.legs = reconcileTripLegs(draft.value.days, draft.value.legs)
  if (pickMode.value === 'waypoint') pickMode.value = ''
}

function clearPath(leg) {
  delete leg.path
  leg.approximate = true
  if (pickMode.value === 'waypoint') pickMode.value = ''
}

function setStopCoordinates(coordinates) {
  if (JSON.stringify(coordinates) === JSON.stringify(currentStop.value.coordinates)) return
  currentStop.value.coordinates = coordinates
  for (const leg of draft.value.legs) {
    if (leg.from === selectedStopId.value || leg.to === selectedStopId.value) clearPath(leg)
  }
}

function setCoordinatePart(index, value) {
  const coordinates = [...(currentStop.value.coordinates ?? [null, null])]
  coordinates[index] = Number.isFinite(value) ? value : null
  setStopCoordinates(coordinates.every(part => part === null) ? null : coordinates)
}

function togglePickMode(mode) {
  pickMode.value = pickMode.value === mode ? '' : mode
  if (pickMode.value) mapFrame.value?.scrollIntoView({ block: 'nearest' })
}

function pickCoordinate(point) {
  if (busy.value || !currentStop.value || !validCoordinate(point)) return
  const coordinates = point.map(part => Number(part.toFixed(6)))
  if (pickMode.value === 'stop') {
    setStopCoordinates(coordinates)
    pickMode.value = ''
  } else if (pickMode.value === 'waypoint' && canDrawPath.value) {
    const leg = currentLeg.value
    leg.path = [
      [...currentStop.value.coordinates],
      ...(leg.path?.slice(1, -1) ?? []),
      coordinates,
      [...nextStop.value.coordinates]
    ]
    leg.approximate = false
  }
}

function selectPhotos(event) {
  const stopId = selectedStopId.value
  for (const file of event.target.files) {
    const id = crypto.randomUUID()
    const retryable = photoTypes.has(file.type) && file.size > 0 && file.size <= 1024 * 1024
    uploads.value.push({
      id, stopId, file, retryable, pending: false,
      error: retryable ? '' : '请选择 1 MB 以内的 JPEG、PNG 或 GIF'
    })
    if (retryable) uploadPhoto(uploads.value.at(-1))
  }
  event.target.value = ''
}

async function uploadPhoto(upload) {
  if (!upload.retryable || upload.pending) return
  upload.pending = true
  upload.error = ''
  try {
    const url = await adminTripApi.uploadPhoto(upload.file)
    const stop = stops.value.find(entry => entry.stop.id === upload.stopId)?.stop
    if (stop) stop.photos.push(url)
    discardUpload(upload)
  } catch (error) {
    upload.error = tripErrorMessage(error)
  } finally {
    upload.pending = false
  }
}

function discardUpload(upload) {
  uploads.value = uploads.value.filter(item => item.id !== upload.id)
}

function movePhoto(index, offset) {
  const photos = currentStop.value.photos
  const [photo] = photos.splice(index, 1)
  photos.splice(index + offset, 0, photo)
}

function removePhoto(photo) {
  currentStop.value.photos = currentStop.value.photos.filter(url => url !== photo)
  clearRemovedCover([photo])
}

function clearRemovedCover(removedPhotos) {
  const cover = draft.value.cover
  if (removedPhotos.includes(cover) && !stops.value.some(({ stop }) => stop.photos.includes(cover))) {
    draft.value.cover = null
  }
}

async function confirmAction(message, title, label) {
  try {
    await ElMessageBox.confirm(message, title, { confirmButtonText: label, cancelButtonText: '取消' })
    return true
  } catch {
    return false
  }
}

function applyRecord(result) {
  const previousStop = selectedStopId.value
  record.value = result
  slug.value = result?.slug ?? ''
  const trip = result?.draft
  draft.value = {
    title: trip?.title ?? '',
    cover: trip?.cover ?? null,
    days: (trip?.days ?? []).map(day => ({
      ...day,
      stops: day.stops.map(stop => ({
        ...stop,
        coordinates: stop.coordinates ?? null,
        time: stop.time ?? '',
        note: stop.note ?? '',
        photos: stop.photos ?? []
      }))
    })),
    legs: trip?.legs ?? []
  }
  syncLegs()
  selectStop(stops.value.some(({ stop }) => stop.id === previousStop) ? previousStop : stops.value[0]?.stop.id ?? null)
  savedSnapshot.value = snapshot.value
}

async function loadTrip(id) {
  if (id && String(record.value?.id) === String(id)) return
  const sequence = ++loadSequence
  loadError.value = ''
  actionError.value = ''
  uploads.value = []
  loading.value = Boolean(id)
  applyRecord(null)
  try {
    const result = id ? await adminTripApi.get(id) : null
    if (loadSequence === sequence) applyRecord(result)
  } catch (error) {
    if (loadSequence === sequence) loadError.value = tripErrorMessage(error)
  } finally {
    if (loadSequence === sequence) loading.value = false
  }
}

async function persistDraft() {
  const routeSlug = slug.value.trim()
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(routeSlug)) {
    throw new Error('链接标识请使用小写字母、数字和连字符')
  }
  const missingCoordinate = stops.value.find(({ stop }) => stop.coordinates && !validCoordinate(stop.coordinates))
  if (missingCoordinate) {
    selectStop(missingCoordinate.stop.id)
    throw new Error('请补齐「' + (missingCoordinate.stop.name || '未命名地点') + '」的经度和纬度')
  }
  const data = { slug: routeSlug, draft: tripPayload.value }
  const existing = record.value
  const result = existing
    ? await adminTripApi.update(existing.id, { ...data, version: existing.version })
    : await adminTripApi.create(data)
  applyRecord(result)
  if (!existing) await router.replace({ name: 'AdminTripEdit', params: { id: result.id } })
}

async function runAction(action) {
  if (busy.value) return
  actionError.value = ''
  busy.value = true
  pickMode.value = ''
  try {
    await action()
  } catch (error) {
    actionError.value = tripErrorMessage(error)
  } finally {
    busy.value = false
  }
}

function saveDraft() {
  if (uploads.value.length) return
  return runAction(async () => {
    await persistDraft()
    ElMessage.success('草稿已保存')
  })
}

async function changePublication(publish) {
  if (busy.value || (publish && uploads.value.length)) return
  const confirmed = publish
    ? await confirmAction('发布后，访客可以在旅行页查看这次行程。', '发布行程', '发布')
    : await confirmAction('下架后，访客将无法查看这次行程。草稿仍可编辑。', '下架行程', '下架')
  if (!confirmed) return
  return runAction(async () => {
    if (publish) {
      if (!record.value || dirty.value) await persistDraft()
      applyRecord(await adminTripApi.publish(record.value.id, record.value.version))
    } else {
      // 下架只更新公开状态，保留编辑器中尚未保存的修改。
      record.value = await adminTripApi.unpublish(record.value.id, record.value.version)
    }
    ElMessage.success(publish ? '行程已发布' : '行程已下架')
  })
}

function guardUnsaved(to) {
  if (route.name === 'AdminTripCreate' &&
      to?.name === 'AdminTripEdit' &&
      String(to.params.id) === String(record.value?.id)) return true
  if (busy.value) {
    ElMessage.warning('请等待当前操作完成')
    return false
  }
  return !dirty.value || confirmAction('当前修改还没有保存，确定离开吗？', '离开编辑页', '离开')
}

function warnOnUnload(event) {
  if (!dirty.value && !busy.value) return
  event.preventDefault()
  event.returnValue = ''
}

watch(() => route.params.id, loadTrip, { immediate: true })
onBeforeRouteLeave(guardUnsaved)
onBeforeRouteUpdate((to, from) => {
  if (to.params.id === from.params.id || String(to.params.id) === String(record.value?.id)) return true
  return guardUnsaved(to)
})
onMounted(() => window.addEventListener('beforeunload', warnOnUnload))
onUnmounted(() => window.removeEventListener('beforeunload', warnOnUnload))
</script>

<style scoped>
.trip-admin-surface {
  @apply min-w-0 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-5;
}

.trip-admin-heading {
  @apply mb-2 text-lg font-semibold text-gray-900 dark:text-gray-100;
}

:global(.admin-trip-preview) {
  --el-dialog-padding-primary: 0;
  display: flex;
  height: 100dvh;
  flex-direction: column;
  overflow: hidden;
}

:global(.admin-trip-preview .el-dialog__header) {
  margin: 0;
  padding: 0.75rem 1rem;
}

:global(.admin-trip-preview .el-dialog__body) {
  flex: 1;
  min-height: 0;
  padding: 0;
}
</style>
