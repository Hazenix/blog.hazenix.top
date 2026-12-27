<template>
  <div class="toast-ui-editor-container" :class="{ 'fullscreen-mode': isFullscreen }">
    <div class="article-layout" :inert="saving">
      <div class="writing-panel bg-white dark:bg-gray-800 rounded-lg shadow-sm">
        <el-input
          v-show="!isFullscreen"
          v-model="form.title"
          aria-label="文章标题"
          placeholder="请输入文章标题"
          class="article-title"
          maxlength="100"
          show-word-limit
        />
        <div class="flex items-center justify-between gap-2 px-3 py-2">
          <el-radio-group v-model="mode" size="small" aria-label="编辑模式" @change="editor?.focus()">
            <el-radio-button value="live">即时编辑</el-radio-button>
            <el-radio-button value="source">Markdown 源码</el-radio-button>
          </el-radio-group>
          <el-button text class="fullscreen-toggle" :icon="FullScreen" @click="toggleFullscreen">
            {{ isFullscreen ? '退出全屏' : '全屏' }}
          </el-button>
        </div>
        <div ref="editorRef" class="article-body" :class="{ 'live-mode': mode === 'live', 'toastui-editor-dark': theme.isDark }"></div>

        <div v-show="!isFullscreen" class="px-4 py-2 border-t dark:border-gray-700">
          <el-button link type="primary" :disabled="pendingFiles > 0" @click="fileInputRef?.click()">导入 Markdown</el-button>
          <el-button link type="primary" :disabled="pendingFiles > 0" @click="folderInputRef?.click()">导入含图片的文件夹</el-button>
          <input ref="fileInputRef" type="file" accept=".md,.markdown,.txt" hidden @change="importMarkdown($event)" />
          <input ref="folderInputRef" type="file" webkitdirectory multiple hidden @change="importMarkdown($event, true)" />
        </div>
      </div>

      <div class="space-y-6" v-show="!isFullscreen">
        <div class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-4">
          <h3 class="text-base font-medium text-gray-900 dark:text-gray-100 mb-3 flex items-center">
            <el-icon class="mr-2"><Setting /></el-icon>
            发布设置
          </h3>
          <div class="space-y-3">
            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-sm font-medium text-gray-700 dark:text-gray-300">分类 *</label>
                <el-button link type="primary" @click="showCreateCategoryDialog">新建分类</el-button>
              </div>
              <el-select v-model="form.categoryId" placeholder="选择分类" class="w-full">
                <el-option v-for="category in categories" :key="category.id" :label="category.name" :value="category.id" />
              </el-select>
            </div>

            <div v-if="article" class="flex items-center justify-between text-sm">
              当前状态
              <el-tag :type="isPublished ? 'success' : 'warning'">{{ isPublished ? '已发布' : '草稿' }}</el-tag>
            </div>

            <!-- 标签 -->
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                标签
              </label>
              <div class="flex items-center space-x-3">
                <el-select
                  v-model="form.tagIds"
                  multiple
                  placeholder="添加标签"
                  class="flex-1"
                  clearable
                >
                  <el-option
                    v-for="tag in tags"
                    :key="tag.id"
                    :label="tag.name"
                    :value="tag.id"
                  />
                </el-select>
                <el-button type="text" class="text-blue-600 hover:text-blue-800" @click="showCreateTagDialog">
                  新建标签
                </el-button>
              </div>
            </div>

            <!-- 封面图片 -->
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                当前封面:
              </label>
              <div class="space-y-2">
                <el-input
                  v-model="form.coverImage"
                  placeholder="输入图片URL"
                  class="w-full"
                />
                <el-upload
                  class="w-full"
                  :action="uploadUrl"
                  :headers="uploadHeaders"
                  :show-file-list="false"
                  :on-success="handleImageUpload"
                  :before-upload="beforeImageUpload"
                >
                  <el-button type="primary" plain class="w-full">
                    <el-icon class="mr-1"><Upload /></el-icon>
                    上传图片
                  </el-button>
                </el-upload>
                <div v-if="form.coverImage" class="mt-2">
                  <img :src="form.coverImage" alt="封面" class="w-full h-32 object-cover rounded" />
                </div>
              </div>
            </div>

            <!-- 其他选项 -->
            <div class="space-y-2">
              <el-checkbox v-model="form.isTop">置顶文章</el-checkbox>
            </div>

            <!-- 推荐度 -->
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                推荐度
              </label>
              <el-select v-model="form.recommendLevel" class="w-full" size="small">
                <el-option :value="0" label="0 · 不推荐（屏蔽）" />
                <el-option :value="1" label="1 · 弱" />
                <el-option :value="2" label="2 · 较弱" />
                <el-option :value="3" label="3 · 默认" />
                <el-option :value="4" label="4 · 推荐" />
                <el-option :value="5" label="5 · 精华" />
              </el-select>
              <span class="text-xs text-gray-400 mt-1 block">
                影响文章在推荐位的曝光权重
              </span>
            </div>
          </div>
        </div>

        <!-- SEO设置 -->
        <div class="bg-white dark:bg-gray-800 rounded-lg shadow-sm p-4">
          <h3 class="text-base font-medium text-gray-900 dark:text-gray-100 mb-3 flex items-center">
            <el-icon class="mr-2"><Search /></el-icon>
            SEO设置
          </h3>
          
          <div class="space-y-4">
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                自定义URL
              </label>
              <div class="flex gap-2">
                <el-input
                  v-model="form.slug"
                  placeholder="留空则自动生成拼音，或点击 AI 按钮"
                  maxlength="100"
                  class="flex-1"
                />
                <el-button
                  :loading="aiSlugLoading"
                  :disabled="!form.title.trim()"
                  @click="handleGenerateSlug"
                  size="default"
                >
                  AI 生成
                </el-button>
              </div>
            </div>

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Meta描述
              </label>
              <el-input
                v-model="form.metaDescription"
                type="textarea"
                :rows="3"
                placeholder="用于SEO的页面描述"
                maxlength="160"
                show-word-limit
              />
            </div>

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                关键词
              </label>
              <el-input
                v-model="form.keywords"
                placeholder="用逗号分隔关键词"
                maxlength="200"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 操作按钮 -->
    <div class="article-actions bg-white dark:bg-gray-800 rounded-lg shadow-sm">
        <div class="flex flex-wrap gap-2 justify-end">
          <el-button :disabled="saving" @click="$emit('cancel')" :size="isFullscreen ? 'default' : 'large'">
            <el-icon class="mr-2"><Close /></el-icon>
            取消
          </el-button>
          <el-button @click="saveArticle('2')" :disabled="pendingFiles > 0" :loading="saving" :size="isFullscreen ? 'default' : 'large'">
            <el-icon class="mr-2"><FolderOpened /></el-icon>
            保存草稿
          </el-button>
          <el-button @click="saveArticle('0')" type="primary" :disabled="pendingFiles > 0" :loading="saving" :size="isFullscreen ? 'default' : 'large'">
            <el-icon class="mr-2"><Promotion /></el-icon>
            {{ isPublished ? '更新文章' : '发布文章' }}
          </el-button>
        </div>
    </div>

    <!-- 新建分类对话框 -->
    <el-dialog
      v-model="createCategoryDialogVisible"
      title="新建分类"
      width="500px"
      :close-on-click-modal="false"
      @close="handleCreateCategoryDialogClose"
    >
      <el-form
        ref="createCategoryFormRef"
        :model="createCategoryForm"
        :rules="createCategoryRules"
        label-width="80px"
        @submit.prevent
      >
        <el-form-item label="分类名称" prop="name">
          <el-input
            v-model="createCategoryForm.name"
            placeholder="请输入分类名称"
            maxlength="50"
            show-word-limit
          />
        </el-form-item>

        <el-form-item label="URL标识符" prop="slug">
          <el-input
            v-model="createCategoryForm.slug"
            placeholder="请输入URL标识符"
            maxlength="50"
            show-word-limit
          />
        </el-form-item>

        <el-form-item label="排序" prop="sort">
          <el-input-number
            v-model="createCategoryForm.sort"
            :min="0"
            :max="9999"
            controls-position="right"
            style="width: 200px"
          />
        </el-form-item>

        <el-form-item label="状态" prop="status">
          <el-radio-group v-model="createCategoryForm.status">
            <el-radio :value="0">启用</el-radio>
            <el-radio :value="1">禁用</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>

      <template #footer>
        <div class="flex justify-end space-x-3">
          <el-button @click="handleCreateCategoryDialogClose">取消</el-button>
          <el-button @click="handleCreateCategory" type="primary" :loading="creatingCategory">
            创建
          </el-button>
        </div>
      </template>
    </el-dialog>

    <!-- 新建标签对话框 -->
    <el-dialog
      v-model="createTagDialogVisible"
      title="新建标签"
      width="500px"
      :close-on-click-modal="false"
      @close="handleCreateTagDialogClose"
    >
      <el-form
        ref="createTagFormRef"
        :model="createTagForm"
        :rules="createTagRules"
        label-width="80px"
        @submit.prevent
      >
        <el-form-item label="标签名称" prop="name">
          <el-input
            v-model="createTagForm.name"
            placeholder="请输入标签名称"
            maxlength="20"
            show-word-limit
          />
        </el-form-item>
      </el-form>

      <template #footer>
        <div class="flex justify-end space-x-3">
          <el-button @click="handleCreateTagDialogClose">取消</el-button>
          <el-button @click="handleCreateTag" type="primary" :loading="creatingTag">
            创建
          </el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, shallowRef, reactive, computed, onMounted, onBeforeUnmount, nextTick, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Upload, FullScreen, Setting, Search, Close, FolderOpened, Promotion } from '@element-plus/icons-vue'
import { isSuccess, getUrlFromResponse } from '@/utils/helpers'
import { buildApiURL } from '@/utils/apiConfig'
import { getToken } from '@/utils/auth'
import { adminApi } from '@/api/admin'
import { articleLiveEditing } from '@/utils/articleLiveEditing'
import { useThemeStore } from '@/stores/theme'
import Editor from '@toast-ui/editor'
import '@toast-ui/editor/dist/i18n/zh-cn'
import '@toast-ui/editor/dist/theme/toastui-editor-dark.css'
import '@toast-ui/editor/dist/toastui-editor.css'
import { batchProcessMarkdownImages, extractLocalImageUrls, uploadLocalMarkdownImages } from '@/utils/markdownImageProcessor'

// Props
const props = defineProps({
  submit: { type: Function, required: true },
  article: {
    type: Object,
    default: null
  }
})

// Emits
const emit = defineEmits(['saved', 'cancel'])

// 响应式数据
const editorRef = ref()
const fileInputRef = ref()
const folderInputRef = ref()
const editor = shallowRef(null)
const theme = useThemeStore()
const saving = ref(false)
const pendingFiles = ref(0)
let lineEnding = '\n'
const aiSlugLoading = ref(false)
const isFullscreen = ref(false)
const mode = ref('live')

// 分类相关
const categories = ref([])
const createCategoryDialogVisible = ref(false)
const createCategoryFormRef = ref()
const creatingCategory = ref(false)

// 标签相关
const tags = ref([])
const createTagDialogVisible = ref(false)
const createTagFormRef = ref()
const creatingTag = ref(false)

// 表单数据
const form = reactive({
  title: '',
  summary: '',
  content: '',
  categoryId: '',
  tagIds: [],
  coverImage: '',
  isTop: false,  // checkbox使用boolean值
  slug: '',
  metaDescription: '',
  keywords: '',
  recommendLevel: 3
})

// 新建分类表单数据
const createCategoryForm = reactive({
  name: '',
  slug: '',
  sort: 0,
  status: 0
})

// 新建分类表单验证规则
const createCategoryRules = {
  name: [
    { required: true, message: '请输入分类名称', trigger: 'blur' },
    { min: 1, max: 50, message: '分类名称长度在 1 到 50 个字符', trigger: 'blur' }
  ],
  sort: [
    { required: true, message: '请输入排序值', trigger: 'blur' }
  ]
}

// 新建标签表单数据
const createTagForm = reactive({
  name: ''
})

// 新建标签表单验证规则
const createTagRules = {
  name: [
    { required: true, message: '请输入标签名称', trigger: 'blur' },
    { min: 1, max: 20, message: '标签名称长度在 1 到 20 个字符', trigger: 'blur' }
  ]
}

// 上传配置
const uploadUrl = buildApiURL('/common/upload')
const uploadHeaders = computed(() => ({
  'authentication': getToken()
}))

// 计算属性
const isPublished = computed(() => props.article && (props.article.status === 0 || props.article.status === '0'))

// 加载分类列表
const loadCategories = async () => {
  try {
    const response = await adminApi.getCategories({ page: 1, pageSize: 100 })
    categories.value = response.data.records || response.data.list || []
  } catch (error) {
    // console.error('加载分类列表失败:', error)
    ElMessage.error('加载分类列表失败')
  }
}

// 加载标签列表
const loadTags = async () => {
  try {
    const response = await adminApi.getTags({ page: 1, pageSize: 100 })
    tags.value = response.data.records || response.data.list || []
  } catch (error) {
    // console.error('加载标签列表失败:', error)
    ElMessage.error('加载标签列表失败')
  }
}

// 初始化表单
const initForm = () => {
  if (props.article) {
    // 处理 tagIds：如果 tags 是对象数组，提取 id；如果 tagIds 是 id 数组，直接使用
    let tagIds = []
    if (props.article.tagIds && Array.isArray(props.article.tagIds)) {
      // 如果 tagIds 是 id 数组
      tagIds = props.article.tagIds
    } else if (props.article.tags && Array.isArray(props.article.tags)) {
      // 如果 tags 是对象数组，提取 id
      tagIds = props.article.tags.map(tag => {
        if (typeof tag === 'object' && tag !== null && tag.id) {
          return tag.id
        }
        return tag
      })
    }
    
    Object.assign(form, {
      title: props.article.title || '',
      summary: props.article.summary || '',
      content: props.article.content || '',
      categoryId: props.article.categoryId || props.article.category?.id || '',
      tagIds: tagIds,
      coverImage: props.article.coverImage || '',
      // 将isTop从0/1转换为boolean（0=false，1=true）
      isTop: props.article.isTop === 1 || props.article.isTop === true,
      slug: props.article.slug || '',
      metaDescription: props.article.metaDescription || '',
      keywords: props.article.keywords || '',
      recommendLevel: props.article.recommendLevel ?? 3
    })
    
  } else {
    // 重置表单
    Object.assign(form, {
      title: '',
      summary: '',
      content: '',
      categoryId: '',
      tagIds: [],
      coverImage: '',
      isTop: false,  // checkbox使用boolean值
      slug: '',
      metaDescription: '',
      keywords: '',
      recommendLevel: 3
    })
    
  }
  lineEnding = form.content.includes('\r\n') ? '\r\n' : '\n'
  editor.value?.setMarkdown(form.content, false)
}

const initEditor = () => {
  editor.value = new Editor({
    el: editorRef.value,
    height: 'max(460px, 65dvh)',
    initialValue: form.content,
    previewStyle: 'tab',
    hideModeSwitch: true,
    previewHighlight: false,
    autofocus: false,
    language: 'zh-CN',
    placeholder: '从这里开始写，输入 # 和空格创建标题',
    usageStatistics: false,
    plugins: [[articleLiveEditing, { onUnavailable: () => {
      mode.value = 'source'
      ElMessage.warning('即时排版不可用，已切换到 Markdown 源码')
    } }]],
    toolbarItems: [
      ['heading', 'bold', 'italic', 'strike'],
      ['hr', 'quote'],
      ['ul', 'ol', 'task', 'indent', 'outdent'],
      ['table', 'image', 'link'],
      ['code', 'codeblock']
    ],
    events: {
      change: () => { form.content = editor.value.getMarkdown() }
    },
    hooks: { addImageBlobHook: handleEditorImageUpload }
  })
}

// 图片上传前验证
const beforeImageUpload = (file) => {
  const isImage = file.type.startsWith('image/')
  const isLt10M = file.size / 1024 / 1024 < 10

  if (!isImage) {
    ElMessage.error('只能上传图片文件!')
    return false
  }
  if (!file.size || file.size <= 0) {
    ElMessage.error('图片文件为空，请重新选择!')
    return false
  }
  if (!isLt10M) {
    ElMessage.error('图片大小不能超过 10MB!')
    return false
  }
  return true
}

// 图片上传成功
const handleImageUpload = (response) => {
  if (isSuccess(response) && getUrlFromResponse(response.data)) {
    form.coverImage = getUrlFromResponse(response.data)
    ElMessage.success('图片上传成功')
  } else {
    ElMessage.error('图片上传失败')
  }
}

// 处理编辑器中的图片上传（粘贴/拖拽触发）
const handleEditorImageUpload = async (blob, callback) => {
  if (!beforeImageUpload(blob)) return
  // 异步上传结束时，用户可能已经移动光标甚至全选了正文。
  const selection = editor.value.getSelection()
  const previous = form.content
  pendingFiles.value++
  try {
    const filename = blob.name || 'image.png'
    const response = await adminApi.uploadImage(blob, filename)
    const url = getUrlFromResponse(response.data)
    if (!isSuccess(response) || !url) throw new Error(response.msg || '上传失败')
    if (!editor.value) return
    if (previous !== form.content) {
      ElMessage.warning('上传期间正文已修改，图片未插入，请重新选择图片')
      return
    }
    editor.value.setSelection(...selection)
    callback(url, filename)
  } catch (error) {
    ElMessage.error('图片上传失败：' + error.message)
  } finally {
    pendingFiles.value--
  }
}

const toggleFullscreen = () => {
  isFullscreen.value = !isFullscreen.value
  nextTick(() => editor.value?.focus())
}

const exitFullscreen = (event) => {
  if (isFullscreen.value && event.key === 'Escape' && !event.isComposing) {
    event.stopPropagation()
    toggleFullscreen()
  }
}

const importMarkdown = async (event, folder = false) => {
  const files = [...event.target.files]
  event.target.value = ''
  if (!files.length || pendingFiles.value) return
  const documents = files.filter(file => /\.(md|markdown|txt)$/i.test(file.name))
  if (documents.length !== 1) {
    ElMessage.warning(folder ? '请选择只包含一篇 Markdown 文档及其图片的文件夹' : '只支持 .md、.markdown、.txt 格式的文件')
    return
  }
  const [file] = documents
  if (file.size > 5 * 1024 * 1024) {
    ElMessage.error('文件大小不能超过 5MB')
    return
  }

  const previous = form.content
  pendingFiles.value++
  try {
    const source = await file.text()
    if (!folder && extractLocalImageUrls(source).length) {
      ElMessage.warning('文档包含本地图片，请选择“导入含图片的文件夹”，当前编辑内容已保留')
      return
    }
    let content = await batchProcessMarkdownImages(source)
    if (folder) content = await uploadLocalMarkdownImages(content, files, file)
    if (!editor.value) return
    if (previous !== form.content) {
      ElMessage.warning('导入期间正文已修改，请重新导入')
      return
    }
    editor.value.setMarkdown(content, false)
    lineEnding = source.includes('\r\n') ? '\r\n' : '\n'
    editor.value.moveCursorToStart(false)
    ElMessage.success('文件导入成功')
  } catch (error) {
    ElMessage.error('导入失败：' + error.message)
  } finally {
    pendingFiles.value--
  }
}

// AI 生成 slug
const handleGenerateSlug = async () => {
  const { title, slug } = form
  if (!title.trim() || aiSlugLoading.value) return
  aiSlugLoading.value = true
  try {
    const res = await adminApi.generateSlug(title)
    // 请求期间可能已改标题或手填 URL。
    if (form.title !== title || form.slug !== slug) return
    if (res?.code !== '200' || typeof res.data !== 'string' || !res.data.trim()) {
      ElMessage.error(res?.msg || '无法生成 URL，请手动填写')
      return
    }
    form.slug = res.data
    if (res.msg) ElMessage.info(res.msg)
    else ElMessage.success('AI 已生成英文 URL')
  } catch {
    ElMessage.error('URL 生成请求失败，请稍后重试或手动填写')
  } finally {
    aiSlugLoading.value = false
  }
}

const saveArticle = async (status) => {
  if (saving.value || pendingFiles.value) return
  if (!form.title.trim()) {
    ElMessage.error('请输入文章标题')
    return
  }
  if (!form.content.trim()) {
    ElMessage.error('请输入文章内容')
    return
  }
  // 验证分类：必须选择分类
  if (!form.categoryId) {
    ElMessage.error('请选择文章分类')
    return
  }

  saving.value = true
  try {
    // Toast UI 内部统一使用 LF，提交时恢复原文件的换行符。
    const content = form.content.replace(/\r?\n/g, lineEnding)
    const response = await props.submit({ ...form, content, status, isTop: form.isTop ? 1 : 0 })
    if (!isSuccess(response)) {
      ElMessage.error(response?.msg || '保存失败，请重试')
      return
    }
    ElMessage.success(status === '2' ? '草稿已保存' : '文章已保存')
    emit('saved')
  } catch {
    ElMessage.error('保存失败，请重试')
  } finally {
    saving.value = false
  }
}

// 显示新建分类对话框
const showCreateCategoryDialog = () => {
  createCategoryDialogVisible.value = true
}

// 关闭新建分类对话框
const handleCreateCategoryDialogClose = () => {
  createCategoryDialogVisible.value = false
  resetCreateCategoryForm()
}

// 重置新建分类表单
const resetCreateCategoryForm = () => {
  Object.assign(createCategoryForm, {
    name: '',
    slug: '',
    sort: 0,
    status: 0
  })
  if (createCategoryFormRef.value) {
    createCategoryFormRef.value.clearValidate()
  }
}

// 创建分类
const handleCreateCategory = async () => {
  if (!createCategoryFormRef.value) return
  
  try {
    await createCategoryFormRef.value.validate()
    
    creatingCategory.value = true
    
    const response = await adminApi.createCategory(createCategoryForm)
    
    ElMessage.success('分类创建成功')
    
    // 关闭对话框
    createCategoryDialogVisible.value = false
    
    // 重新加载分类列表
    await loadCategories()
    
    // 自动选择新创建的分类
    if (response.data && response.data.id) {
      form.categoryId = response.data.id
    }
    
  } catch (error) {
    if (error !== false) {
      // console.error('创建分类失败:', error)
      ElMessage.error('创建分类失败')
    }
  } finally {
    creatingCategory.value = false
  }
}

// 显示新建标签对话框
const showCreateTagDialog = () => {
  createTagDialogVisible.value = true
}

// 关闭新建标签对话框
const handleCreateTagDialogClose = () => {
  createTagDialogVisible.value = false
  resetCreateTagForm()
}

// 重置新建标签表单
const resetCreateTagForm = () => {
  Object.assign(createTagForm, {
    name: ''
  })
  if (createTagFormRef.value) {
    createTagFormRef.value.clearValidate()
  }
}

// 创建标签
const handleCreateTag = async () => {
  if (!createTagFormRef.value) return
  
  try {
    await createTagFormRef.value.validate()
    
    creatingTag.value = true
    
    const response = await adminApi.createTag(createTagForm)
    
    ElMessage.success('标签创建成功')
    
    // 关闭对话框
    createTagDialogVisible.value = false
    
    // 重新加载标签列表
    await loadTags()
    
    // 自动选择新创建的标签
    if (response.data && response.data.id) {
      if (!form.tagIds) {
        form.tagIds = []
      }
      form.tagIds.push(response.data.id)
    }
    
  } catch (error) {
    if (error !== false) {
      // console.error('创建标签失败:', error)
      ElMessage.error('创建标签失败')
    }
  } finally {
    creatingTag.value = false
  }
}

watch(() => props.article, initForm, { immediate: true })

onMounted(() => {
  initEditor()
  loadCategories()
  loadTags()
  document.addEventListener('keydown', exitFullscreen, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', exitFullscreen, true)
  editor.value?.destroy()
  editor.value = null
})
</script>

<style scoped>
.article-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(260px, 24%);
  gap: 20px;
}
.writing-panel { min-width: 0; align-self: start; }
.article-title :deep(.el-input__wrapper) {
  padding: 12px 20px;
  box-shadow: none;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.article-title :deep(input) { font-size: 24px; font-weight: 600; }
.article-body :deep(.toastui-editor-defaultUI) { border: 0; }
.article-body :deep(.toastui-editor-md-tab-container) { display: none !important; }
.article-body :deep(.toastui-editor-md-container .ProseMirror) {
  height: 100%;
  padding: 24px max(20px, (100% - 760px) / 2) 25vh;
  font: 15px/1.8 ui-monospace, monospace;
}
.article-body.live-mode :deep(.live-markdown) {
  font: 16px/1.85 system-ui, sans-serif;
}
.article-actions {
  position: sticky;
  bottom: 0;
  z-index: 30;
  margin-top: 16px;
  padding: 12px;
}
.article-actions .el-button { margin: 0; }
.dark .fullscreen-toggle:not(:hover) { color: #e5e7eb; }
.fullscreen-mode :is(.writing-panel, .article-actions) { border-radius: 0; }
.fullscreen-mode .article-actions { border-top: 1px solid #8795a533; }
.fullscreen-mode {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: var(--el-bg-color);
  display: flex;
  flex-direction: column;
}
.fullscreen-mode .article-layout,
.fullscreen-mode .writing-panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  width: 100%;
}
.fullscreen-mode .article-body { min-height: 0; flex: 1; }
.fullscreen-mode .article-actions { margin: 0; }
@media (max-width: 1023px) {
  .article-layout { grid-template-columns: minmax(0, 1fr); }
}
</style>

<style>
.article-body .md-preview { display: none; }
.live-mode .live-markdown {
  & > div:not(.ProseMirror-focused > .editing-line) {
    & .md-preview { display: inline-block; max-width: 100%; overflow-x: auto; vertical-align: middle; cursor: text; }
    & .md-preview img { max-width: 100%; max-height: 50vh; border-radius: 6px; }
    & .md-preview table { border-collapse: collapse; font-size: 0.95em; }
    & .md-preview :is(th, td) { padding: 4px 18px; border: 1px solid #8795a555; }
    & .md-preview th { background: #8795a516; }
    & .list-marker { font-size: 0; }
    & .toastui-editor-md-list-item-style .list-marker::before { content: attr(data-marker); font-size: 16px; }
    & .md-prefix,
    & .toastui-editor-md-thematic-break,
    & .toastui-editor-md-delimiter:not(.toastui-editor-md-list-item),
    & .toastui-editor-md-link:not(.toastui-editor-md-link-desc) { display: none; }
  }
  & .editing-line {
    & .toastui-editor-md-delimiter:not(.toastui-editor-md-heading *, .toastui-editor-md-code-block *, .toastui-editor-md-list-item, :has(.editing-token)),
    & .toastui-editor-md-link:not(.toastui-editor-md-link-desc, :has(.editing-token), :has(.md-prefix)) {
      /* 保留浏览器的退格边界，避免连同相邻的 Markdown 结束符一起删除。 */
      font-size: 0;
      opacity: 0;
      padding: 0;
      letter-spacing: 0;
    }
  }
  & > div:has(.toastui-editor-md-thematic-break):not(.editing-line) {
    border-bottom: 1px solid #8795a555;
  }
  & .toastui-editor-md-heading1 { font-size: 2em; }
  & .toastui-editor-md-heading2 { font-size: 1.6em; }
  & .toastui-editor-md-heading3 { font-size: 1.3em; }
  & .toastui-editor-md-heading { line-height: 1.5; }
  & > div:has(.toastui-editor-md-heading) { padding-bottom: 6px; }
  & .toastui-editor-md-code-block-line-background.start { border-radius: 6px 6px 0 0; padding-top: 8px; }
  & .toastui-editor-md-code-block-line-background:not(:has(+ .toastui-editor-md-code-block-line-background)) {
    padding-bottom: 10px;
    border-radius: 0 0 6px 6px;
  }
  & .toastui-editor-md-code { padding: 2px 4px; border-radius: 4px; }
  & .toastui-editor-md-code-block-line-background {
    padding: 0 16px;
    font: 14px/1.6 ui-monospace, monospace;
  }
  & .toastui-editor-md-code-block { font: inherit; }
  & .toastui-editor-md-block-quote {
    display: block;
    border-left: 3px solid #80a5c4;
    padding-left: 12px;
  }
}
</style>
