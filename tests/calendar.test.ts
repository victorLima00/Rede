import { describe, expect, it } from 'vitest'
import type { Commitment } from '../src/lib/domain'
import { buildCalendarIcs, scheduledCommitments } from '../src/lib/calendar'

function makeCommitment(overrides: Partial<Commitment> = {}): Commitment {
  return {
    id: 'commitment-1',
    space_id: 'space-1',
    creator_id: 'user-1',
    recipient_id: 'user-2',
    body: 'Buscar café, por favor; obrigado',
    due_at: '2026-03-14T15:30:00.000Z',
    status: 'pending',
    last_action_by: 'user-1',
    last_action_at: '2026-03-01T10:00:00.000Z',
    created_at: '2026-03-01T10:00:00.000Z',
    updated_at: '2026-03-01T10:00:00.000Z',
    ...overrides,
  }
}

describe('calendar export', () => {
  it('exports scheduled pending and confirmed commitments with escaped text and UTC dates', () => {
    const calendar = buildCalendarIcs([
      makeCommitment(),
      makeCommitment({ id: 'commitment-2', status: 'confirmed', body: 'Outra tarefa' }),
      makeCommitment({ id: 'commitment-3', status: 'cancelled' }),
      makeCommitment({ id: 'commitment-4', due_at: null }),
    ], new Date('2026-03-01T10:00:00.000Z'))

    expect(calendar).toContain('DTSTART:20260314T153000Z')
    expect(calendar).toContain('SUMMARY:Buscar café\\, por favor\\; obrigado')
    expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(2)
    expect(calendar).not.toContain('commitment-3@rede.app')
    expect(calendar).not.toContain('commitment-4@rede.app')
    expect(calendar.endsWith('\r\n')).toBe(true)
  })

  it('folds long UTF-8 lines without splitting characters beyond the iCalendar byte limit', () => {
    const calendar = buildCalendarIcs([
      makeCommitment({ body: 'á'.repeat(100) }),
    ])
    const summaryLines = calendar.split('\r\n').filter((line) => line.startsWith('SUMMARY:') || line.startsWith(' '))

    expect(summaryLines.length).toBeGreaterThan(1)
    expect(summaryLines.every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true)
    expect(scheduledCommitments([makeCommitment(), makeCommitment({ status: 'completed' })])).toHaveLength(1)
  })
})
