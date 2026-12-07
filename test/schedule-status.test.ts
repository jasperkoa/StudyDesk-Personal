import { describe, expect, it } from 'vitest'
import { timedScheduleStatus } from '../src/renderer/src/lib/scheduleStatus'
import type { ScheduleItem } from '../src/renderer/src/types'

const overnight: ScheduleItem = {
  id: 'overnight', date: '2026-12-31', endDate: '2027-01-01', start: '22:00', end: '01:00',
  title: '跨年备考', allDay: false, location: '', note: '', color: '#4f8fd8', createdAt: 0, updatedAt: 0
}

describe('desktop schedule status', () => {
  it('keeps the same schedule active at midnight until its actual end', () => {
    expect(timedScheduleStatus([overnight], '2026-12-31T21:59').next).toBe(overnight)
    for (const now of ['2026-12-31T23:59', '2027-01-01T00:00']) {
      expect(timedScheduleStatus([overnight], now)).toMatchObject({
        current: overnight,
        currentEndAt: new Date(2027, 0, 1, 1).getTime()
      })
    }
    expect(timedScheduleStatus([overnight], '2027-01-01T01:00').current).toBeNull()
  })

  it('keeps next within today while skipping a malformed old date', () => {
    const invalid = { ...overnight, date: '' }
    const next = timedScheduleStatus([invalid, overnight], '2026-12-31T21:00').next
    expect(next).toBe(overnight)
    expect(timedScheduleStatus([overnight], '2026-12-30T21:00').next).toBeNull()
  })
})
