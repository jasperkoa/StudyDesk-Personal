import { computed } from 'vue'
import { useSchedulesStore } from '@/stores/schedules'
import { dateKey, padNumber } from '@/lib/reviewSchedule'
import { scheduleCountdown, timedScheduleStatus } from '@/lib/scheduleStatus'
import { scheduleEndDate } from '../../../shared/scheduleRange'
import { useClock } from './useClock'

export function useScheduleStatus() {
  const schedules = useSchedulesStore()
  const { now } = useClock()
  const todayKey = computed(() => dateKey(now.value))
  const nowTime = computed(() => `${padNumber(now.value.getHours())}:${padNumber(now.value.getMinutes())}`)

  const status = computed(() => timedScheduleStatus(schedules.upcoming, `${todayKey.value}T${nowTime.value}`))
  const today = computed(() =>
    status.value.today
      .map(({ item, key, start, end }) => ({
        ...item, key, dayStart: start, dayEnd: end, active: item === status.value.current
      }))
      .sort((a, b) => Number(b.allDay) - Number(a.allDay))
  )
  const current = computed(() => status.value.current)
  const currentEndAt = computed(() => status.value.currentEndAt)
  const next = computed(() => status.value.next)
  const nextCountdown = computed(() => next.value ? scheduleCountdown(next.value, now.value) : '')
  const currentEndText = computed(() => {
    const item = current.value
    if (!item) return ''
    const endDate = scheduleEndDate(item)
    return endDate === todayKey.value ? item.end : `${endDate} ${item.end}`
  })

  return { now, todayKey, nowTime, today, current, currentEndAt, currentEndText, next, nextCountdown }
}
