<template>
  <el-button link :aria-label="themeStore.isDark ? '切换到日间模式' : '切换到夜间模式'" @click="themeStore.toggleTheme()" class="theme-toggle-button">
    <el-icon v-if="themeStore.isDark"><Moon /></el-icon>
    <el-icon v-else><Sunny /></el-icon>
  </el-button>
</template>

<script setup>
import { useThemeStore } from '@/stores/theme'
import { Moon, Sunny } from '@element-plus/icons-vue'

const themeStore = useThemeStore()
</script>
