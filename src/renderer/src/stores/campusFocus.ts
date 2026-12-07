import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { CampusFocusStatus } from '../../../shared/campusFocusUi'

export const useCampusFocusStore = defineStore('campusFocus', () => {
  const status = ref<CampusFocusStatus>({ endpoint: '', state: 'unconfigured', pending: false, message: '' })
  let subscribed = false

  async function init(): Promise<void> {
    if (subscribed) return
    subscribed = true
    let changed = false
    window.api.campusFocus.onStatus((next) => {
      changed = true
      status.value = next
    })
    const current = await window.api.campusFocus.getStatus()
    if (!changed) status.value = current
  }

  return { status, init }
})
