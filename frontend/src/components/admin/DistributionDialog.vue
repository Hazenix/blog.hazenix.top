<template>
  <el-dialog v-model="visible" :title="`分发文章：${article?.title || ''}`" width="min(900px, 96vw)" destroy-on-close>
    <el-alert v-if="serviceError" type="error" :title="serviceError" :closable="false" class="mb-4" />

    <div class="space-y-5">
      <section>
        <h3 class="font-medium mb-2">目标平台</h3>
        <el-alert v-if="localLogin" type="info" :closable="false" class="mb-3"
          title="当前服务器不支持在线登录。请先用本机登录工具授权平台账号，完成后点击“刷新授权状态”。" />
        <el-button v-if="localLogin" size="small" class="mb-2" @click="load">刷新授权状态</el-button>
        <div v-for="platform in platforms" :key="platform.id" class="flex items-center justify-between gap-3 py-2 border-b border-gray-200 dark:border-gray-700">
          <div class="flex items-center gap-3">
            <el-checkbox v-model="selected[platform.id]" :disabled="!accounts[platform.id]?.connected">
              {{ platform.name }}
            </el-checkbox>
            <el-tag :type="accounts[platform.id]?.connected ? 'success' : 'info'" size="small">
              {{ accounts[platform.id]?.connected ? '已保存会话' : '未授权' }}
            </el-tag>
          </div>
          <el-button v-if="!localLogin" size="small" @click="openLogin(platform.id)">
            {{ accounts[platform.id]?.connected ? '重新授权' : '登录' }}
          </el-button>
        </div>
      </section>

      <section>
        <div class="flex items-center justify-between mb-2">
          <h3 class="font-medium">引流文案</h3>
          <el-button size="small" :loading="savingConfig" @click="saveConfig">保存分发设置</el-button>
        </div>
        <el-input v-model="config.introTemplate" type="textarea" :rows="2" maxlength="2000" show-word-limit />
        <p class="text-xs text-gray-500 mt-1">支持 {articleUrl} 和 {title}。微信公众号不添加此文案。</p>
        <div class="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
          <el-input v-model="ruleForm.csdnCategory" placeholder="CSDN 分类（空则用博客分类）" />
          <el-input v-model="ruleForm.juejinCategoryId" placeholder="掘金分类 ID" />
          <el-input v-model="ruleForm.juejinTagIds" placeholder="掘金标签 ID，逗号分隔" />
        </div>
        <p class="text-xs text-gray-500 mt-1">分类和标签只需配置一次；CSDN 标签默认使用博客文章标签。当前五个平台会先保存草稿，之后可到平台完成公开发布。</p>
      </section>

      <section>
        <h3 class="font-medium mb-2">各平台结果</h3>
        <el-empty v-if="!records.length" description="尚未分发" :image-size="70" />
        <div v-for="record in records" :key="record.platform" class="py-2 border-b border-gray-200 dark:border-gray-700">
          <div class="flex items-center justify-between gap-3">
            <span>{{ platformName(record.platform) }}</span>
            <el-tag :type="statusType(record.state)" size="small">{{ statusText(record.state) }}</el-tag>
          </div>
          <p v-if="record.message" class="text-sm text-gray-600 dark:text-gray-300 mt-1">{{ record.message }}</p>
          <p v-if="record.coverStatus === 'failed' || record.coverStatus === 'unsupported'" class="text-xs text-amber-700 mt-1">
            封面：{{ record.coverStatus === 'failed' ? '封面未成功' : '该平台暂未自动设置' }}
          </p>
          <a v-if="record.remoteUrl" :href="record.remoteUrl" target="_blank" rel="noopener noreferrer" class="text-sm text-blue-600 hover:underline">查看平台稿件</a>
        </div>
      </section>
    </div>

    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
      <el-button type="primary" :loading="submitting" :disabled="!selectedIds.length || !!serviceError" @click="distribute">
        {{ records.length ? '更新所选平台' : '一键分发' }}
      </el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="loginVisible" title="平台账号授权" width="min(850px, 96vw)" append-to-body @closed="stopScreenshotPolling">
    <p class="text-sm text-gray-600 mb-2">在下面的服务端浏览器中完成登录。扫码后点击“检查登录”。</p>
    <p v-if="loginUrl" class="text-xs text-gray-500 break-all mb-2">{{ loginUrl }}</p>
    <img v-if="loginImage" :src="`data:image/png;base64,${loginImage}`" alt="平台登录页面" class="w-full border cursor-pointer" @click="clickScreenshot" />
    <el-skeleton v-else :rows="8" animated />
    <div class="flex gap-2 mt-3">
      <el-input v-model="loginText" type="password" show-password placeholder="需要输入时在此填写，发送后不会保存" @keyup.enter="sendText" />
      <el-button @click="sendText" :disabled="!loginText">输入</el-button>
      <el-button @click="pressKey('Tab')">Tab</el-button>
      <el-button @click="pressKey('Enter')">Enter</el-button>
      <el-button @click="scrollLogin(600)">下滚</el-button>
    </div>
    <template #footer>
      <el-button @click="loginVisible = false">取消</el-button>
      <el-button type="primary" :loading="checkingLogin" @click="completeLogin">检查登录</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { adminApi } from '@/api/admin'

const props = defineProps({ modelValue: Boolean, article: Object })
const emit = defineEmits(['update:modelValue'])
const visible = computed({ get: () => props.modelValue, set: value => emit('update:modelValue', value) })
const platforms = [
  { id: 'csdn', name: 'CSDN' },
  { id: 'zhihu', name: '知乎' },
  { id: 'juejin', name: '掘金' },
  { id: 'aliyun', name: '阿里云开发者社区' },
  { id: 'weixin', name: '微信公众号' },
]
const accounts = ref({})
const localLogin = computed(() => platforms.some(platform => accounts.value[platform.id]?.loginMode === 'local'))
const records = ref([])
const selected = reactive(Object.fromEntries(platforms.map(platform => [platform.id, false])))
const selectedIds = computed(() => platforms.filter(platform => selected[platform.id]).map(platform => platform.id))
const config = reactive({ introTemplate: '', platformRules: '{}' })
const ruleForm = reactive({ csdnCategory: '', juejinCategoryId: '', juejinTagIds: '' })
let existingRules = {}
const serviceError = ref('')
const savingConfig = ref(false)
const submitting = ref(false)
const loginVisible = ref(false)
const loginPlatform = ref('')
const loginImage = ref('')
const loginUrl = ref('')
const loginText = ref('')
const checkingLogin = ref(false)
let recordTimer
let screenshotTimer

const platformName = id => platforms.find(platform => platform.id === id)?.name || id
const statusText = state => ({ queued: '排队中', running: '处理中', published: '已公开', review: '待审核', draft: '草稿', pending: '待处理', needs_auth: '待授权', failed: '失败' })[state] || state
const statusType = state => ({ published: 'success', review: 'warning', draft: 'info', pending: 'warning', needs_auth: 'warning', failed: 'danger' })[state] || 'info'

async function loadRecords() {
  if (!props.article?.id) return
  const response = await adminApi.getArticleDistributions(props.article.id)
  records.value = response.data || []
}

async function load() {
  serviceError.value = ''
  try {
    const [configResponse, accountResponse] = await Promise.all([
      adminApi.getDistributionConfig(), adminApi.getDistributionAccounts()
    ])
    Object.assign(config, configResponse.data)
    existingRules = JSON.parse(config.platformRules || '{}')
    ruleForm.csdnCategory = existingRules.csdn?.category || ''
    ruleForm.juejinCategoryId = existingRules.juejin?.categoryId || ''
    ruleForm.juejinTagIds = (existingRules.juejin?.tagIds || []).join(', ')
    accounts.value = accountResponse.data || {}
    for (const platform of platforms) selected[platform.id] = !!accounts.value[platform.id]?.connected
    await loadRecords()
  } catch {
    serviceError.value = '跨平台发布服务不可用，请检查服务和数据库配置'
  }
}

watch(() => props.modelValue, open => {
  clearInterval(recordTimer)
  if (open) {
    load()
    recordTimer = setInterval(() => loadRecords().catch(() => {}), 3000)
  } else {
    stopScreenshotPolling()
  }
})

async function saveConfig() {
  savingConfig.value = true
  try {
    config.platformRules = JSON.stringify({
      ...existingRules,
      csdn: { ...existingRules.csdn, category: ruleForm.csdnCategory.trim() },
      juejin: {
        ...existingRules.juejin,
        categoryId: ruleForm.juejinCategoryId.trim(),
        tagIds: ruleForm.juejinTagIds.split(',').map(value => value.trim()).filter(Boolean),
      },
    })
    await adminApi.saveDistributionConfig(config)
    existingRules = JSON.parse(config.platformRules)
    ElMessage.success('分发设置已保存')
  } catch {
    ElMessage.error('分发设置保存失败')
  } finally {
    savingConfig.value = false
  }
}

async function distribute() {
  if (records.value.some(record => selected[record.platform] && record.remoteId)) {
    try {
      await ElMessageBox.confirm('再次同步会覆盖所选平台稿件的标题和正文，包括平台上的手工修改。', '确认更新', { type: 'warning' })
    } catch { return }
  }
  submitting.value = true
  try {
    const response = await adminApi.distributeArticle(props.article.id, selectedIds.value)
    records.value = response.data || []
    ElMessage.success('已加入分发队列，正在保存平台草稿')
  } catch {
    ElMessage.error('提交分发任务失败')
  } finally {
    submitting.value = false
  }
}

async function screenshot() {
  if (!loginVisible.value) return
  try {
    const response = await adminApi.getDistributionScreenshot(loginPlatform.value)
    loginImage.value = response.data.image
    loginUrl.value = response.data.url
  } catch {
    stopScreenshotPolling()
  }
}

function stopScreenshotPolling() {
  clearInterval(screenshotTimer)
  loginText.value = ''
  if (loginPlatform.value) {
    const platform = loginPlatform.value
    loginPlatform.value = ''
    adminApi.cancelDistributionLogin(platform).catch(() => {})
  }
}

async function openLogin(platform) {
  loginPlatform.value = platform
  loginImage.value = ''
  try {
    await adminApi.startDistributionLogin(platform)
  } catch {
    loginPlatform.value = ''
    ElMessage.error('无法打开平台登录页')
    return
  }
  loginVisible.value = true
  await screenshot()
  clearInterval(screenshotTimer)
  screenshotTimer = setInterval(screenshot, 1500)
}

async function clickScreenshot(event) {
  const rect = event.currentTarget.getBoundingClientRect()
  const x = Math.round((event.clientX - rect.left) * 1100 / rect.width)
  const y = Math.round((event.clientY - rect.top) * 800 / rect.height)
  await adminApi.sendDistributionLoginInput(loginPlatform.value, { action: 'click', x, y })
  await screenshot()
}

async function sendText() {
  const text = loginText.value
  loginText.value = ''
  if (!text) return
  await adminApi.sendDistributionLoginInput(loginPlatform.value, { action: 'type', text })
  await screenshot()
}

async function pressKey(key) {
  await adminApi.sendDistributionLoginInput(loginPlatform.value, { action: 'press', key })
  await screenshot()
}

async function scrollLogin(y) {
  await adminApi.sendDistributionLoginInput(loginPlatform.value, { action: 'scroll', y })
  await screenshot()
}

async function completeLogin() {
  checkingLogin.value = true
  try {
    const response = await adminApi.completeDistributionLogin(loginPlatform.value)
    if (!response.data.connected) return ElMessage.warning(response.data.message)
    accounts.value[loginPlatform.value] = { connected: true }
    selected[loginPlatform.value] = true
    loginVisible.value = false
    ElMessage.success('平台账号已授权')
  } finally {
    checkingLogin.value = false
  }
}

onBeforeUnmount(() => { clearInterval(recordTimer); stopScreenshotPolling() })
</script>
