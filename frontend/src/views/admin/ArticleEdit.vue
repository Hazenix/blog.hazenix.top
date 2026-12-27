<template>
  <div class="article-edit">
    <div v-if="loading" class="flex justify-center py-8">
      <LoadingSpinner />
    </div>
    <ToastUIEditor
      v-else-if="article"
      :article="article"
      :submit="data => adminApi.updateArticle(article.id, data)"
      @saved="backToList"
      @cancel="backToList"
    />
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { adminApi } from '@/api/admin'
import LoadingSpinner from '@/components/common/LoadingSpinner.vue'
import ToastUIEditor from '@/components/admin/ToastUIEditor.vue'
import { ElMessage } from 'element-plus'
import { isSuccess } from '@/utils/helpers'

const route = useRoute()
const router = useRouter()

// 响应式数据
const loading = ref(true)
const article = ref(null)
const backToList = () => router.push('/admin/articles')

onMounted(async () => {
  try {
    const response = await adminApi.getArticle(route.params.id)
    if (!isSuccess(response) || !response.data?.id) throw new Error('获取文章详情失败')
    article.value = response.data
  } catch {
    ElMessage.error('获取文章详情失败')
    backToList()
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
.article-edit {
  min-height: 100vh;
  background-color: #f8fafc;
}

.dark .article-edit {
  background-color: #1a202c;
}
</style>
