export const WELLNESS_KINDS = ['water', 'sit', 'eye'] as const

export type WellnessKind = (typeof WELLNESS_KINDS)[number]
export type WellnessAction = 'done' | 'snooze' | 'skip'

export interface WellnessDay {
  longestActiveSeconds: number
  totalActiveSeconds?: number
  reminders: Record<WellnessKind, { prompted: number; done: number; skipped: number }>
}
