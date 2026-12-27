<template>
  <div class="toast-ui-editor-container" :class="{ 'fullscreen-mode': isFullscreen }">
    <div class="article-layout">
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
          <el-button text :icon="FullScreen" @click="toggleFullscreen">
            {{ isFullscreen ? '退出全屏' : '全屏' }}
          </el-button>
        </div>
        <div ref="editorRef" class="article-body" :class="{ 'live-mode': mode === 'live', 'toastui-editor-dark': theme.isDark }"></div>

        <div v-show="!isFullscreen" class="px-4 py-2 border-t dark:border-gray-700">
          <el-button link type="primary" @click="triggerFileUpload">导入 Markdown</el-button>
          <el-button link type="primary" @click="folderInputRef?.click()">导入含图片的文件夹</el-button>
            <!-- 隐藏的文件输入 -->
            <input
              ref="fileInputRef"
              type="file"
              accept=".md,.markdown,.txt"
              style="display: none"
              @change="handleFileImport"
            />
            <input ref="folderInputRef" type="file" webkitdirectory multiple style="display: none" @change="handleFolderImport" />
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

            <!-- 状态 -->
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                发布状态
              </label>
              <el-select v-model="form.status" class="w-full" size="small">
                <el-option label="草稿" value="2" />
                <el-option label="已发布" value="0" />
              </el-select>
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
          <el-button @click="$emit('cancel')" :size="isFullscreen ? 'default' : 'large'">
            <el-icon class="mr-2"><Close /></el-icon>
            取消
          </el-button>
          <el-button @click="handleSaveDraft" :loading="saving" :size="isFullscreen ? 'default' : 'large'">
            <el-icon class="mr-2"><FolderOpened /></el-icon>
            保存草稿
          </el-button>
          <el-button @click="handlePublish" type="primary" :loading="saving" :size="isFullscreen ? 'default' : 'large'">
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
import { getToken } from '@/utils/auth'
import { adminApi } from '@/api/admin'
import { articleLiveEditing } from '@/utils/articleLiveEditing'
import { useThemeStore } from '@/stores/theme'
import Editor from '@toast-ui/editor'
import '@toast-ui/editor/dist/i18n/zh-cn'
import '@toast-ui/editor/dist/theme/toastui-editor-dark.css'
import '@toast-ui/editor/dist/toastui-editor.css'
import { batchProcessMarkdownImages, extractImageUrls, extractLocalImageUrls, uploadLocalMarkdownImages } from '@/utils/markdownImageProcessor'

// Props
const props = defineProps({
  article: {
    type: Object,
    default: null
  }
})

// Emits
const emit = defineEmits(['save', 'cancel'])

// 响应式数据
const editorRef = ref()
const fileInputRef = ref()
const folderInputRef = ref()
const editor = shallowRef(null)
const theme = useThemeStore()
const saving = ref(false)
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
  status: '2',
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
const uploadUrl = computed(() => import.meta.env.PROD ? '/api/common/upload' : 'http://localhost:9090/common/upload')
const uploadHeaders = computed(() => ({
  'authentication': getToken()
}))

// 计算属性
const isEdit = computed(() => !!props.article)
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
      status: String(props.article.status ?? '2'),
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
      status: '2',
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
    plugins: [articleLiveEditing],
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
  if (response.code === '200') {
    form.coverImage = response.data
    ElMessage.success('图片上传成功')
  } else {
    ElMessage.error('图片上传失败')
  }
}

// 处理编辑器中的图片上传（粘贴/拖拽触发）
const handleEditorImageUpload = async (blob, callback) => {
  try {
    // Toast UI Editor addImageBlobHook 传入的 blob，直接发送
    const file = blob instanceof File ? blob : new File([blob], `image_${Date.now()}.png`, { type: blob.type || 'image/png' })

    const formData = new FormData()
    formData.append('file', file, file.name || 'image.png')

    const response = await fetch(uploadUrl.value, {
      method: 'POST',
      headers: uploadHeaders.value,
      body: formData
    })

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }
    const result = await response.json()

    if (result.code === '200') {
      callback(result.data, file.name)
      ElMessage.success('图片上传成功')
    } else {
      ElMessage.error(result.msg || result.message || '图片上传失败')
    }
  } catch (error) {
    console.error('图片上传失败:', error)
    ElMessage.error(`图片上传失败：${error.message}`)
  }
}

// 触发文件上传
const triggerFileUpload = () => {
  fileInputRef.value?.click()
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

// 处理文件导入
const handleFileImport = async (event) => {
  const file = event.target.files[0]
  if (!file) return

  // 文件类型验证
  const allowedTypes = ['.md', '.markdown', '.txt']
  const fileExtension = '.' + file.name.split('.').pop().toLowerCase()
  
  if (!allowedTypes.includes(fileExtension)) {
    ElMessage.error('只支持 .md、.markdown、.txt 格式的文件')
    return
  }

  // 文件大小验证 (限制为5MB)
  const maxSize = 5 * 1024 * 1024 // 5MB
  if (file.size > maxSize) {
    ElMessage.error('文件大小不能超过 5MB')
    return
  }

  // 读取文件内容
  const reader = new FileReader()
  reader.onload = async (e) => {
    try {
      const content = e.target.result
      if (extractLocalImageUrls(content).length > 0) {
        ElMessage.warning('文档包含本地图片，请选择“导入含图片的文件夹”；当前编辑内容已保留')
        return
      }
      // console.log('文件内容读取成功，长度:', content.length)
      // console.log('文件内容预览:', content.substring(0, 200) + '...')
      
      // 检查是否有图片需要处理
      const imageUrls = extractImageUrls(content)
      let processedContent = content
      
      if (imageUrls.length > 0) {
        ElMessage.info(`检测到 ${imageUrls.length} 张图片，开始自动上传处理...`)
        
        try {
          // 处理图片自动上传
          processedContent = await batchProcessMarkdownImages(content)
          ElMessage.success('图片自动上传处理完成！')
        } catch (error) {
          // console.error('图片处理失败:', error)
          ElMessage.warning('图片自动上传失败，将使用原始内容')
          processedContent = content
        }
      }
      
      // 设置编辑器内容
      if (editor.value) {
        try {
          // 先重置编辑器内容，避免transaction冲突
          editor.value.reset()
          // 使用setMarkdown方法设置内容
          editor.value.setMarkdown(processedContent)
          form.content = processedContent
          ElMessage.success('文件导入成功，左右两边都已更新')
          // console.log('编辑器内容已更新')
        } catch (error) {
          // console.error('设置编辑器内容失败:', error)
          // 如果设置失败，尝试重新初始化编辑器
          form.content = processedContent
          nextTick(() => {
            initEditor()
          })
          ElMessage.success('文件已读取，编辑器将重新初始化')
        }
      } else {
        // 如果编辑器还没初始化，先保存内容
        form.content = processedContent
        ElMessage.success('文件已读取，编辑器初始化后将自动加载')
        // console.log('编辑器未初始化，内容已保存')
      }
    } catch (error) {
      // console.error('文件读取失败:', error)
      ElMessage.error('文件读取失败: ' + error.message)
    }
  }
  
  reader.onerror = (error) => {
    // console.error('文件读取错误:', error)
    ElMessage.error('文件读取失败，请检查文件格式和编码')
  }
  
  // 使用UTF-8编码读取文件
  try {
    reader.readAsText(file, 'UTF-8')
  } catch (error) {
    // console.error('开始读取文件时出错:', error)
    ElMessage.error('无法读取文件: ' + error.message)
  }
  
  // 清空文件输入，允许重复选择同一文件
  event.target.value = ''
}

const handleFolderImport = async (event) => {
  const files = [...event.target.files]
  event.target.value = ''
  const markdownFiles = files.filter(file => /\.(md|markdown|txt)$/i.test(file.name))
  if (markdownFiles.length !== 1) {
    ElMessage.warning('请选择只包含一篇 Markdown 文档及其图片的文件夹')
    return
  }
  const markdownFile = markdownFiles[0]
  if (markdownFile.size > 5 * 1024 * 1024) {
    ElMessage.error('文件大小不能超过 5MB')
    return
  }
  try {
    const content = await markdownFile.text()
    const withRemoteImages = await batchProcessMarkdownImages(content)
    const processedContent = await uploadLocalMarkdownImages(withRemoteImages, files, markdownFile)
    if (editor.value) {
      editor.value.reset()
      editor.value.setMarkdown(processedContent)
    }
    form.content = processedContent
    ElMessage.success('Markdown 和本地图片导入成功')
  } catch (error) {
    ElMessage.error(`导入失败：${error.message}；当前编辑内容已保留`)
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

// 保存草稿
const handleSaveDraft = async () => {
  await saveArticle('2')
}

// 发布文章
const handlePublish = async () => {
  await saveArticle('0')
}

// 保存文章
const saveArticle = async (status) => {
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
    // 确保isTop被正确转换为0或1（0=不置顶，1=置顶）
    const isTopValue = form.isTop === true || form.isTop === 1 ? 1 : 0
    
    const articleData = {
      ...form,
      status,
      isTop: isTopValue
    }
    
    // console.log('保存文章数据:', articleData)
    emit('save', articleData)
  } catch (error) {
    // console.error('保存文章失败:', error)
    ElMessage.error('保存失败')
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
.article-body.live-mode :deep(.ProseMirror) {
  font: 16px/1.85 system-ui, sans-serif;
}
.article-actions {
  margin-top: 16px;
  padding: 12px;
}
.article-actions .el-button { margin: 0; }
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
.live-mode .ProseMirror {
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
      display: none;
    }
  }
  & > div:has(.toastui-editor-md-thematic-break):not(.editing-line) {
    border-bottom: 1px solid #8795a555;
  }
  & .toastui-editor-md-heading1 { font-size: 2em; }
  & .toastui-editor-md-heading2 { font-size: 1.6em; }
  & .toastui-editor-md-heading3 { font-size: 1.3em; }
  & .toastui-editor-md-heading { line-height: 1.45; }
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
