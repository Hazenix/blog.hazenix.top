<template>
  <div class="mt-5 grid gap-x-4 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)]">
    <label for="csdn-column" class="font-medium sm:leading-8">CSDN 分类专栏</label>
    <el-select id="csdn-column" v-model="column" :disabled="disabled" filterable default-first-option
      :filter-method="text => columnQuery = text.trim()" @visible-change="open => { if (!open) columnQuery = '' }"
      :empty-values="[null, undefined]" placeholder="搜索或输入专栏名称">
      <template #header><span class="text-xs text-gray-500">搜索已有专栏，或输入自定义名称</span></template>
      <el-option v-if="!columnQuery" value="" :label="article.category?.name ? '跟随博客分类 · ' + article.category.name : '跟随博客分类'" />
      <el-option v-for="name in columns" :key="name" :value="name" :label="name" />
      <el-option v-if="columnQuery && !columns.includes(columnQuery)" :value="columnQuery" :label="columnQuery">
        使用自定义名称「{{ columnQuery }}」
      </el-option>
    </el-select>

    <span id="juejin-category" class="font-medium sm:leading-8">掘金分类</span>
    <div role="group" aria-labelledby="juejin-category" class="flex flex-wrap gap-2">
      <button v-for="item in categories" :key="item.value" type="button" class="choice" :disabled="disabled"
        :aria-pressed="category === item.value" @click="category = category === item.value ? '' : item.value">
        {{ item.label }}
      </button>
      <button v-if="category && !categories.some(item => item.value === category)" type="button"
        class="choice" aria-pressed="true" :disabled="disabled" @click="category = ''">已保存的分类 ×</button>
      <span v-if="!categories.length" class="text-gray-500 leading-8">分类列表暂不可用</span>
    </div>

    <label for="juejin-tags" class="font-medium sm:leading-8">掘金标签</label>
    <div class="min-w-0">
      <el-select-v2 id="juejin-tags" v-model="tags" :options="filteredTags" filterable multiple clearable
        :disabled="disabled" :reserve-keyword="false" default-first-option tag-type="primary"
        :filter-method="filterTags" @visible-change="open => !open && filterTags('')" @change="filterTags('')"
        placeholder="搜索标签，支持多选" no-data-text="标签列表暂不可用" />
      <div v-if="suggestions.length" class="mt-2 flex flex-wrap items-center gap-2">
        <span class="text-xs text-gray-500">推荐</span>
        <button v-for="item in suggestions" :key="item.value" type="button" class="choice tag" :disabled="disabled"
          :aria-pressed="tags.includes(item.value)" @click="toggleTag(item.value)">{{ item.label }}</button>
      </div>
    </div>
    <div v-if="missing.length" class="sm:col-span-2 text-xs text-amber-700">
      {{ missing.join('、') }}加载失败，已保留原设置。
      <el-button type="primary" link size="small" :loading="refreshing" :disabled="disabled" @click="$emit('retry')">重新加载</el-button>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'

const props = defineProps({ accounts: Object, article: Object, disabled: Boolean, refreshing: Boolean })
defineEmits(['retry'])
const column = defineModel('column', { type: String, required: true })
const category = defineModel('category', { type: String, required: true })
const tags = defineModel('tags', { type: Array, required: true })
const columnQuery = ref('')
const columns = computed(() => (props.accounts.csdn?.columns || [])
  .filter(name => name.toLowerCase().includes(columnQuery.value.toLowerCase())))
const categories = computed(() => props.accounts.juejin?.categories || [])
const tagList = computed(() => props.accounts.juejin?.tags || [])
const missing = computed(() => [
  props.accounts.csdn?.connected && !props.accounts.csdn.columns && 'CSDN 专栏',
  !categories.value.length && '掘金分类',
  !tagList.value.length && '掘金标签',
].filter(Boolean))

const keyword = ref('')
function filterTags(input) {
  keyword.value = input.trim().toLowerCase()
}

const filteredTags = computed(() => {
  // 旧标签可能已下架。仍保留原 ID，只有用户主动移除才从设置中删除。
  const saved = tags.value.filter(id => !tagList.value.some(item => item.value === id))
    .map((value, index) => ({ value, label: '已保存的标签 ' + (index + 1) }))
  const options = [...saved, ...tagList.value]
  if (!keyword.value) return options
  const matches = options.filter(item => `${item.label} ${item.alias || ''}`.toLowerCase().includes(keyword.value))
  // Select V2 在空列表后不会用回车选中下一次搜索的首项。
  return matches.length ? matches : [{ value: '', label: '没有匹配的掘金标签', disabled: true }]
})

const suggestions = computed(() => {
  const names = new Set((props.article.tags || []).map(tag => String(tag?.name || tag).toLowerCase()))
  const matches = tagList.value.filter(item => names.has(item.label.toLowerCase()))
  return [...new Set([...matches, ...tagList.value])].slice(0, 8)
})

function toggleTag(id) {
  tags.value = tags.value.includes(id) ? tags.value.filter(value => value !== id) : [...tags.value, id]
}
</script>

<style scoped>
.choice {
  background: var(--el-fill-color-light);
  color: var(--el-text-color-regular);
  padding: 5px 10px;
  border-radius: 4px;
  line-height: 22px;
}
.choice.tag {
  font-size: 12px;
  padding: 2px 9px;
}
.choice:not(:disabled):hover, .choice[aria-pressed="true"] {
  color: #1e80ff;
  background: var(--el-color-primary-light-9);
}
.choice[aria-pressed="true"] {
  box-shadow: inset 0 0 0 1px currentColor;
}
.choice:disabled {
  cursor: not-allowed;
  opacity: .6;
}
</style>
