<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useCampusFocusStore } from '@/stores/campusFocus'

const campus = useCampusFocusStore()
const endpoint = ref('')
const token = ref('')
const saving = ref(false)
const error = ref('')

const labels = {
  unconfigured: '未连接',
  connecting: '正在连接',
  connected: '已连接',
  offline: '暂时离线'
}

onMounted(() => void campus.init())
watch(() => campus.status.endpoint, (value) => { endpoint.value = value }, { immediate: true })

async function connect(): Promise<void> {
  saving.value = true
  error.value = ''
  try {
    await window.api.campusFocus.configure({ endpoint: endpoint.value, token: token.value })
  } catch (failure) {
    error.value = (failure as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  } finally {
    token.value = ''
    saving.value = false
  }
}

async function disconnect(): Promise<void> {
  saving.value = true
  error.value = ''
  try {
    await window.api.campusFocus.disconnect()
    token.value = ''
  } catch (failure) {
    error.value = (failure as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, '')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <h3 class="section-title campus-heading">跨设备专注</h3>
  <form class="card campus-connection" @submit.prevent="connect">
    <p role="status">{{ labels[campus.status.state] }}<template v-if="campus.status.message"> · {{ campus.status.message }}</template></p>
    <label>
      同步服务地址
      <input v-model.trim="endpoint" class="input" type="url" autocomplete="off" required :disabled="saving" />
    </label>
    <label>
      同步令牌
      <input v-model.trim="token" class="input" type="password" autocomplete="off" required :disabled="saving" />
    </label>
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="row">
      <button class="btn btn-sm" type="submit" :disabled="saving || campus.status.pending">
        {{ saving ? '处理中…' : '连接' }}
      </button>
      <button
        v-if="campus.status.endpoint"
        class="btn btn-secondary btn-sm"
        type="button"
        :disabled="saving || campus.status.pending"
        @click="disconnect"
      >
        断开此设备
      </button>
    </div>
  </form>
</template>

<style scoped>
.campus-heading { margin-top: 22px; }
.campus-connection { display: grid; gap: 10px; }
.campus-connection p { margin: 0; color: var(--text-secondary); }
.campus-connection p[role='alert'] { color: var(--text-primary); }
.campus-connection label { display: grid; gap: 4px; max-width: 470px; }
</style>
