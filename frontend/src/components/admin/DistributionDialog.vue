<template>
  <el-dialog v-model="visible" :title="`分发文章：${article?.title || ''}`" width="min(900px, 96vw)" top="4vh"
    class="flex flex-col max-h-[92dvh]" body-class="overflow-y-auto pr-2" destroy-on-close>
    <el-alert v-if="serviceError" type="error" :title="serviceError" :closable="false" class="mb-4" />

    <el-skeleton v-if="loading" :rows="8" animated />
    <el-button v-else-if="serviceError" @click="load">重新加载</el-button>
    <div v-else class="space-y-5">
      <section v-if="!readOnly">
        <h3 class="font-medium mb-2">目标平台</h3>
        <el-alert v-if="unstarted.length" type="warning" :closable="false" class="mb-3"
          :title="`本机分发暂停，${unstarted.map(platformName).join('、')}尚未开始。请核对下方结果，再继续分发。`" />
        <el-alert v-else-if="localLogin || chrome.state !== 'unsupported'" :type="chrome.state === 'policy' ? 'warning' : 'info'" :closable="false" class="mb-3" :title="chromeHint" />
        <el-button v-if="localLogin || chrome.state !== 'unsupported'" size="small" class="mb-2" :loading="refreshing" :disabled="submitting" @click="refreshAccounts">刷新连接状态</el-button>
        <div v-for="platform in platforms" :key="platform.id" class="flex items-center justify-between gap-3 py-2 border-b border-gray-200 dark:border-gray-700">
          <div class="flex items-center gap-3">
            <el-checkbox v-model="selected[platform.id]" :disabled="submitting || refreshing || !accounts[platform.id]?.connected">
              {{ platform.name }}
            </el-checkbox>
            <el-tag :type="accounts[platform.id]?.connected ? 'success' : accounts[platform.id]?.saved ? 'warning' : 'info'" size="small">
              {{ accountLabel(platform.id, accounts[platform.id], chrome) }}
            </el-tag>
          </div>
          <el-button v-if="!localLogin && platform.id !== 'x'" size="small" @click="openLogin(platform.id)">
            {{ accounts[platform.id]?.connected ? '重新授权' : '登录' }}
          </el-button>
        </div>
        <p v-if="accounts.x?.chrome" class="text-xs text-gray-500 dark:text-gray-400 mt-2">
          X 限制网页自动化，账号可能被停用。仅在勾选后用本机 Chrome 写入长文章草稿，不会公开发布。
          请确认当前账号有长文章写作权限。正文保留图片位置和可用地址，需在 X 手动补图。
        </p>
      </section>

      <section v-if="!readOnly">
        <div class="flex items-center justify-between mb-2">
          <h3 class="font-medium">引流文案</h3>
          <el-button size="small" :loading="savingConfig" :disabled="submitting" @click="saveConfig()">保存分发设置</el-button>
        </div>
        <el-input :disabled="submitting || savingConfig" v-model="config.introTemplate" type="textarea" :rows="2" maxlength="2000" show-word-limit />
        <p class="text-xs text-gray-500 mt-1">支持 {articleUrl} 和 {title}。微信公众号不添加此文案。设置保存后对所有文章生效。</p>
        <DistributionFields v-model:column="ruleForm.csdnCategory" v-model:category="ruleForm.juejinCategoryId"
          v-model:tags="ruleForm.juejinTagIds" :accounts="accounts" :article="article"
          :disabled="submitting || savingConfig" :refreshing="refreshing" @retry="refreshAccounts" />
        <p class="text-xs text-gray-500 mt-3">CSDN 标签沿用博客文章标签。分发后可到各平台检查草稿并公开发布。</p>
      </section>

      <section>
        <h3 class="font-medium mb-2">各平台结果</h3>
        <el-alert v-if="pollError" type="warning" title="获取分发结果失败，正在自动重试" :closable="false" />
        <el-empty v-if="!records.length" description="尚未分发" :image-size="70" />
        <div v-for="record in results" :key="record.platform" class="py-2 border-b border-gray-200 dark:border-gray-700">
          <div class="flex items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-x-3">
              <span>{{ platformName(record.platform) }}</span>
              <span v-if="record.updatedAt" class="text-xs text-gray-500 dark:text-gray-400">上次同步 {{ formatDate(record.updatedAt, 'MM-DD HH:mm') }}</span>
            </div>
            <el-tag :type="statusType(record.state)" size="small">{{ statusText(record.state) }}</el-tag>
          </div>
          <p v-if="record.state === 'needs_auth' && accounts[record.platform]?.verified" class="text-sm text-gray-600 dark:text-gray-300 mt-1">上次分发时授权不可用，当前已恢复，可单独重试。</p>
          <p v-else-if="record.message" class="text-sm text-gray-600 dark:text-gray-300 mt-1">{{ record.message }}</p>
          <p v-if="record.coverStatus === 'uploaded'" class="text-xs text-green-700 mt-1">封面已上传</p>
          <template v-else-if="optionalCover(record.platform)">
            <p v-if="record.state === 'draft' && ['unsupported', 'failed'].includes(record.coverStatus)" class="text-xs text-gray-500 dark:text-gray-400 mt-1">封面可在平台补充，不影响草稿保存</p>
          </template>
          <p v-else-if="record.coverStatus === 'unsupported'" class="text-xs text-gray-500 dark:text-gray-400 mt-1">该平台暂未自动设置封面</p>
          <p v-else-if="record.coverStatus === 'failed' && !record.message?.includes('封面未成功')" class="text-xs text-amber-700 mt-1">封面未成功</p>
          <div v-if="!inProgress(record) || record.remoteId || record.remoteUrl" class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
            <a v-if="record.link" :href="record.link.href" target="_blank" rel="noopener noreferrer"
              class="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline">{{ record.link.label }}</a>
            <el-button v-if="!readOnly && canRetry(record)"
              link type="primary" :disabled="!ready || !accounts[record.platform]?.connected"
              @click="distribute(record.platform)">仅重试{{ platformName(record.platform) }}</el-button>
          </div>
        </div>
      </section>
    </div>

    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
      <el-button v-if="!readOnly" type="primary" :loading="submitting" :disabled="!canSubmit" @click="distribute()">
        {{ submitLabel }}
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
import { formatDate, isSuccess } from '@/utils/helpers'
import { canRetry, draftLink, optionalCover } from '@/utils/distributionResults'
import DistributionFields from './DistributionFields.vue'
import { accountLabel, accountsWithChrome, helperStatus, writeDraft } from '@/utils/chromeDrafts'

const props = defineProps({ modelValue: Boolean, article: Object })
const emit = defineEmits(['update:modelValue'])
const visible = computed({ get: () => props.modelValue, set: value => emit('update:modelValue', value) })
const readOnly = computed(() => props.article?.status !== undefined && props.article.status !== 0)
const platforms = [
  { id: 'csdn', name: 'CSDN' },
  { id: 'zhihu', name: '知乎' },
  { id: 'juejin', name: '掘金' },
  { id: 'aliyun', name: '阿里云开发者社区' },
  { id: 'weixin', name: '微信公众号' },
  { id: 'x', name: 'X（长文章）' },
]
const serverAccounts = ref({})
const chrome = ref({ state: 'offline' })
const accounts = computed(() => accountsWithChrome(serverAccounts.value, chrome.value))
const chromeHint = computed(() => ({
  ready: '标有「本机 Chrome」的平台使用当前浏览器账号，分发时检查登录。助手会打开编辑器并覆盖剪贴板。同步期间请保持后台页面打开，暂时不要切换窗口或复制内容。',
  permission: '助手已连接，等待 Mac 允许它操作 Chrome。请在「隐私与安全 → 系统与 App 保护覆盖」点 +，为 Hazenix Drafts 选择 Google Chrome。旧系统请检查「辅助功能」。授权后会自动重连。',
  policy: '页面安全策略（CSP）拦截了本机助手。请重新加载文章管理页，若仍然提示拦截，请检查后台的 connect-src 配置。',
  offline: '尚未连接本机 Chrome。打开 Hazenix Drafts 后会自动重连。若仍未连接，请检查 Chrome 是否允许本站访问本地网络。',
  unsupported: '当前使用服务器会话。要使用本机账号，请用 Mac 版 Chrome 打开文章管理页。',
})[chrome.value.state])
const localLogin = computed(() => platforms.some(platform => accounts.value[platform.id]?.loginMode === 'local'))
const records = ref([])
const results = computed(() => records.value.map(record => ({ ...record, link: draftLink(record) })))
const unstarted = ref([])
const selected = reactive(Object.fromEntries(platforms.map(platform => [platform.id, false])))
const saved = record => ['draft', 'review', 'published'].includes(record.state)
// 轮询和本机回执都可能晚于用户勾选。只移除刚刚完成的平台，保留手动选择的旧稿。
watch(records, (next, previous) => {
  for (const row of next) {
    if (saved(row) && !previous.some(old => old.platform === row.platform && saved(old))) selected[row.platform] = false
  }
}, { flush: 'sync' })
const selectedIds = computed(() => platforms.filter(platform => selected[platform.id]).map(platform => platform.id))
const config = reactive({ introTemplate: '', platformRules: '{}' })
const ruleForm = reactive({ csdnCategory: '', juejinCategoryId: '', juejinTagIds: [] })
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
const loading = ref(false)
const refreshing = ref(false)
const pollError = ref(false)
const savedSettings = ref('')
const settingsSnapshot = () => JSON.stringify([config.introTemplate, { ...ruleForm }])
const dirty = computed(() => !!savedSettings.value && savedSettings.value !== settingsSnapshot())
const inProgress = record => ['queued', 'running', 'chrome'].includes(record.state)
const busy = computed(() => records.value.some(inProgress))
const selectedRecords = computed(() => records.value.filter(record => selected[record.platform]))
const updating = computed(() => selectedRecords.value.some(record => record.remoteId))
const ready = computed(() => !readOnly.value && !loading.value && !serviceError.value &&
  !busy.value && !refreshing.value && !savingConfig.value && !submitting.value)
const canSubmit = computed(() => ready.value && selectedIds.value.length > 0)
const submitLabel = computed(() => {
  if (busy.value) return '分发中'
  if (dirty.value) return updating.value ? '保存设置并更新' : '保存设置并分发'
  if (selectedIds.value.length && selectedIds.value.every(id => unstarted.value.includes(id))) return '继续分发'
  return updating.value ? '更新所选平台' : '一键分发'
})
// 关闭或切换文章时，让上一次弹窗的请求失效，尤其是延迟返回的草稿记录。
let generation = 0
let recordTimer
let screenshotTimer

const platformName = id => platforms.find(platform => platform.id === id)?.name || id
const statusText = state => ({ queued: '排队中', running: '处理中', chrome: '本机 Chrome 保存中', published: '已公开', review: '待审核', draft: '草稿', pending: '待处理', needs_auth: '待授权', failed: '失败' })[state] || state
const statusType = state => ({ published: 'success', review: 'warning', draft: 'info', pending: 'warning', needs_auth: 'warning', failed: 'danger' })[state] || 'info'

function schedulePoll(version) {
  clearTimeout(recordTimer)
  if (!busy.value) return
  recordTimer = setTimeout(async () => {
    try {
      const response = await adminApi.getArticleDistributions(props.article.id)
      if (version !== generation) return
      const previous = records.value.filter(inProgress)
      records.value = response.data || []
      pollError.value = false
      if (!readOnly.value && records.value.some(record => record.state === 'needs_auth' &&
        previous.some(task => task.platform === record.platform))) {
        await refreshAccounts()
        if (version !== generation) return
      }
    } catch {
      if (version !== generation) return
      pollError.value = true
    }
    schedulePoll(version)
  }, 3000)
}

function setAccounts(next, status, initial = false) {
  serverAccounts.value = next
  chrome.value = status
  for (const { id } of platforms) {
    if (!accounts.value[id]?.connected) selected[id] = false
    else if (initial) selected[id] = id !== 'x' && !records.value.some(row => row.platform === id && saved(row))
  }
}

async function refreshAccounts() {
  const version = generation
  refreshing.value = true
  try {
    const [response, status] = await Promise.all([adminApi.getDistributionAccounts(), detectChrome()])
    if (version === generation) setAccounts(response.data || {}, status)
  } catch {
    if (version === generation) ElMessage.error('刷新连接状态失败')
  } finally {
    if (version === generation) refreshing.value = false
  }
}

function detectChrome() {
  return /Macintosh/.test(navigator.userAgent) && /Chrome\//.test(navigator.userAgent) ? helperStatus() : { state: 'unsupported' }
}

// 弹窗等待期间只探测本机。恢复时允许勾选，不替用户追加分发目标。
watch(() => visible.value && ready.value && ['offline', 'permission'].includes(chrome.value.state), (retry, _, onCleanup) => {
  if (!retry) return
  let stopped = false
  let timer = setTimeout(reconnect, 4000)
  async function reconnect() {
    if (!document.hidden) {
      const status = await helperStatus()
      if (stopped) return
      setAccounts(serverAccounts.value, status)
    }
    if (!stopped) timer = setTimeout(reconnect, 4000)
  }
  onCleanup(() => {
    stopped = true
    clearTimeout(timer)
  })
}, { flush: 'sync' })

async function load() {
  const version = ++generation
  clearTimeout(recordTimer)
  loading.value = true
  refreshing.value = savingConfig.value = submitting.value = pollError.value = false
  serviceError.value = ''
  savedSettings.value = ''
  records.value = []
  unstarted.value = []
  setAccounts({}, { state: 'offline' }, true)
  try {
    if (readOnly.value) {
      const response = await adminApi.getArticleDistributions(props.article.id)
      if (version !== generation) return
      records.value = response.data || []
      schedulePoll(version)
      return
    }
    const [configResponse, accountResponse, recordResponse, status] = await Promise.all([
      adminApi.getDistributionConfig(), adminApi.getDistributionAccounts(),
      adminApi.getArticleDistributions(props.article.id), detectChrome()
    ])
    if (version !== generation) return
    Object.assign(config, configResponse.data)
    existingRules = JSON.parse(config.platformRules || '{}')
    ruleForm.csdnCategory = existingRules.csdn?.category || ''
    ruleForm.juejinCategoryId = String(existingRules.juejin?.categoryId || '')
    ruleForm.juejinTagIds = (existingRules.juejin?.tagIds || []).map(String)
    savedSettings.value = settingsSnapshot()
    records.value = recordResponse.data || []
    setAccounts(accountResponse.data || {}, status, true)
    schedulePoll(version)
  } catch {
    if (version === generation) serviceError.value = '无法加载分发设置、授权状态或文章记录'
  } finally {
    if (version === generation) loading.value = false
  }
}

function stop() {
  generation++
  clearTimeout(recordTimer)
  stopScreenshotPolling()
}

watch(() => props.modelValue && props.article?.id, id => {
  if (id) load()
  else stop()
}, { immediate: true })

async function saveConfig(silent = false) {
  if (!config.introTemplate.trim()) {
    ElMessage.warning('引流文案不能为空')
    return false
  }
  const version = generation
  savingConfig.value = true
  try {
    config.platformRules = JSON.stringify({
      ...existingRules,
      csdn: { ...existingRules.csdn, category: ruleForm.csdnCategory.trim() },
      juejin: {
        ...existingRules.juejin,
        categoryId: ruleForm.juejinCategoryId.trim(),
        tagIds: ruleForm.juejinTagIds,
      },
    })
    await adminApi.saveDistributionConfig({ ...config })
    if (version !== generation) return false
    savedSettings.value = settingsSnapshot()
    existingRules = JSON.parse(config.platformRules)
    if (!silent) ElMessage.success('分发设置已保存')
    return true
  } catch {
    if (version === generation) ElMessage.error('分发设置保存失败')
    return false
  } finally {
    if (version === generation) savingConfig.value = false
  }
}

async function distribute(retryPlatform) {
  if (!ready.value || (retryPlatform ? !accounts.value[retryPlatform]?.connected : !canSubmit.value)) return
  const version = generation
  const articleId = props.article.id
  const ids = retryPlatform ? [retryPlatform] : selectedIds.value
  const targets = records.value.filter(record => ids.includes(record.platform))
  const warnings = []
  if (retryPlatform && dirty.value) warnings.push('将保存修改后的全局设置，并仅重试' + platformName(retryPlatform) + '。')
  if (targets.some(record => record.remoteId)) warnings.push('再次同步会覆盖已有稿件的标题和正文，包括平台上的手工修改。')
  if (targets.some(record => ['pending', 'draft'].includes(record.state) && !record.remoteId)) {
    warnings.push('上次分发未取得稿号，请先在平台核对，以免重复建稿。')
  }
  submitting.value = true
  try {
    if (warnings.length) {
      try {
        await ElMessageBox.confirm(warnings.join(''), '确认同步', { type: 'warning', confirmButtonText: '继续同步', cancelButtonText: '取消' })
      } catch { return }
    }
    const local = ids.filter(id => id === 'x' || accounts.value[id]?.chrome)
    if (local.length) {
      const status = await helperStatus()
      if (version !== generation) return
      if (status.state !== 'ready' || local.some(id => !status.platforms.includes(id))) {
        setAccounts(serverAccounts.value, status)
        for (const id of local) selected[id] = false
        ElMessage.warning('本机助手暂不可用，尚未提交。请检查连接后重新选择平台。')
        return
      }
    }
    if (version !== generation || (dirty.value && !await saveConfig(true))) return
    const server = ids.filter(id => !local.includes(id))
    let response
    if (server.length) {
      response = await adminApi.distributeArticle(articleId, server)
      if (version !== generation) return
      if (!isSuccess(response) || !Array.isArray(response.data)) throw new Error('服务器任务未确认')
      records.value = response.data
      unstarted.value = unstarted.value.filter(id => !server.includes(id))
    }
    // 编辑器占用前台，必须串行。已开始的任务即使关闭弹窗也要回写结果。
    let failed = false
    for (const [index, id] of local.entries()) {
      let registered = false
      try {
        const task = await adminApi.beginChromeDraft(articleId, id)
        const { data } = task
        if (!isSuccess(task) || data?.platform !== id || !data.taskId) throw new Error('本机任务创建失败')
        registered = true
        if (version === generation) {
          const previous = records.value.find(row => row.platform === id)
          records.value = [...records.value.filter(row => row.platform !== id),
            { platform: id, state: 'chrome', remoteId: data.remoteId, remoteUrl: previous?.remoteUrl }]
        }
        const receipt = version === generation ? await writeDraft(data)
          : { taskId: data.taskId, state: 'failed', reason: 'foreground' }
        const result = await adminApi.finishChromeDraft(articleId, id, receipt)
        failed = !isSuccess(result) || receipt.state !== 'draft'
      } catch { failed = true }
      if (version !== generation) return
      if (registered) unstarted.value = unstarted.value.filter(platform => platform !== id)
      if (failed) {
        // 失去原编辑器后不能从其他标签继续写稿。只保留尚未提交的平台，避免再次覆盖。
        if (!retryPlatform) {
          unstarted.value = local.slice(registered ? index + 1 : index)
          for (const platform of ids) selected[platform] = unstarted.value.includes(platform)
        }
        break
      }
    }
    if (local.length) response = await adminApi.getArticleDistributions(articleId)
    if (version !== generation) return
    if (!isSuccess(response) || !Array.isArray(response.data)) throw new Error('分发结果未确认')
    records.value = response.data
    schedulePoll(version)
    if (local.some(id => !records.value.some(record => record.platform === id && record.state === 'draft'))) failed = true
    if (failed) ElMessage.warning('部分本机任务未确认，请核对各平台结果')
    else ElMessage.success(local.length ? '本机草稿已保存，请查看各平台结果' : '已加入分发队列，正在保存平台草稿')
  } catch {
    if (version === generation) {
      // 提交超时时服务端可能已接收任务，重新读记录后再允许操作。
      serviceError.value = '提交结果未确认，请重新加载并核对平台记录'
    }
  } finally {
    if (version === generation) submitting.value = false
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
    serverAccounts.value[loginPlatform.value] = { ...serverAccounts.value[loginPlatform.value], connected: true, verified: true }
    selected[loginPlatform.value] = true
    loginVisible.value = false
    await refreshAccounts()
    ElMessage.success('平台账号已授权')
  } finally {
    checkingLogin.value = false
  }
}

onBeforeUnmount(stop)
</script>
