<template>
  <div class="article-create">
    <ToastUIEditor
      :submit="adminApi.createArticle"
      @saved="backToList"
      @cancel="backToList"
    />
  </div>
</template>

<script setup>
import { useRouter } from 'vue-router'
import { adminApi } from '@/api/admin'
import ToastUIEditor from '@/components/admin/ToastUIEditor.vue'

const router = useRouter()

const backToList = () => router.push('/admin/articles')
</script>

<style scoped>
.article-create {
  min-height: 100vh;
  background-color: #f8fafc;
}

.dark .article-create {
  background-color: #1a202c;
}
</style>
