<template>
  <section class="mx-auto max-w-6xl space-y-5" aria-labelledby="trip-list-heading">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <h1 id="trip-list-heading" class="text-2xl font-semibold text-gray-900 dark:text-gray-100">行程列表</h1>
      <el-button type="primary" :icon="Plus" @click="router.push({ name: 'AdminTripCreate' })">
        新建行程
      </el-button>
    </header>

    <el-alert v-if="loadError" :title="loadError" type="error" show-icon :closable="false">
      <el-button link type="primary" :disabled="loading" @click="loadTrips">重新加载</el-button>
    </el-alert>

    <div class="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
      <el-table v-loading="loading" :data="trips" row-key="id" aria-label="行程列表">
        <el-table-column label="行程" min-width="190">
          <template #default="{ row }">
            <span class="block font-medium">{{ row.title || '未命名行程' }}</span>
            <span class="block text-xs text-gray-600 dark:text-gray-400">{{ row.slug }}</span>
          </template>
        </el-table-column>
        <el-table-column label="日期" min-width="190">
          <template #default="{ row }">
            {{ [row.start, row.end].filter(Boolean).join(' 至 ') || '未填写' }}
          </template>
        </el-table-column>
        <el-table-column label="地点" min-width="78">
          <template #default="{ row }">{{ row.stopCount ?? row.siteCount ?? 0 }} 站</template>
        </el-table-column>
        <el-table-column label="状态" min-width="120">
          <template #default="{ row }">
            <el-tag :type="row.hasPublished ? (row.hasDraftChanges ? 'warning' : 'success') : 'info'">
              {{ row.hasPublished ? (row.hasDraftChanges ? '有未发布修改' : '已发布') : '草稿' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="更新时间" min-width="155">
          <template #default="{ row }">
            {{ row.updatedAt ? row.updatedAt.replace('T', ' ').slice(0, 16) : '—' }}
          </template>
        </el-table-column>
        <el-table-column label="操作" min-width="128">
          <template #default="{ row }">
            <router-link
              :to="{ name: 'AdminTripEdit', params: { id: row.id } }"
              class="mr-3 font-medium text-blue-700 hover:underline dark:text-blue-300"
              :aria-label="`编辑 ${row.title || row.slug}`"
            >编辑</router-link>
            <router-link
              v-if="row.hasPublished"
              :to="`/trips/${encodeURIComponent(row.slug)}`"
              class="text-blue-700 hover:underline dark:text-blue-300"
              :aria-label="`查看 ${row.title || row.slug}`"
            >查看</router-link>
          </template>
        </el-table-column>
        <template #empty>{{ loading ? '正在加载行程' : '还没有行程' }}</template>
      </el-table>
      <div v-if="total > pageSize" class="flex justify-end border-t border-gray-200 px-4 py-3 dark:border-gray-700">
        <el-pagination
          v-model:current-page="page"
          :page-size="pageSize"
          :total="total"
          layout="prev, pager, next"
          aria-label="行程分页"
        />
      </div>
    </div>
  </section>
</template>

<script setup>
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Plus } from '@element-plus/icons-vue'
import { adminTripApi, tripErrorMessage } from '@/api/trips'

const router = useRouter()
const page = ref(1)
const pageSize = 10
const trips = ref([])
const total = ref(0)
const loading = ref(false)
const loadError = ref('')
let loadSequence = 0

async function loadTrips() {
  const sequence = ++loadSequence
  loading.value = true
  loadError.value = ''
  try {
    const result = await adminTripApi.page({ page: page.value, pageSize })
    if (sequence !== loadSequence) return
    trips.value = result.records
    total.value = result.total
  } catch (error) {
    if (sequence === loadSequence) loadError.value = tripErrorMessage(error)
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

watch(page, loadTrips, { immediate: true })
</script>
