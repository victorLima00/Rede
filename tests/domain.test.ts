import { describe, expect, it } from 'vitest'
import {
  displayDate,
  localDateBoundary,
  localDateTimeValue,
  statusLabels,
  validateChatMessage,
  validateCommitment,
} from '../src/lib/domain'

describe('validateCommitment', () => {
  const now = new Date('2026-11-30T12:00:00.000Z').getTime()

  it('rejects empty and whitespace-only text', () => {
    expect(validateCommitment('', null, now)).toBe('O texto deve ter entre 1 e 200 caracteres.')
    expect(validateCommitment('   ', null, now)).toBe('O texto deve ter entre 1 e 200 caracteres.')
  })

  it('accepts 200 characters and rejects longer text', () => {
    expect(validateCommitment('a'.repeat(200), null, now)).toBeNull()
    expect(validateCommitment('a'.repeat(201), null, now)).toBe('O texto deve ter entre 1 e 200 caracteres.')
    expect(validateCommitment('😀'.repeat(100), null, now)).toBeNull()
    expect(validateCommitment('😀'.repeat(201), null, now)).toBe('O texto deve ter entre 1 e 200 caracteres.')
  })

  it('rejects a past or current due date and accepts a future due date', () => {
    expect(validateCommitment('Pedido', new Date(now).toISOString(), now)).toBe('Escolha uma data e horário futuros.')
    expect(validateCommitment('Pedido', new Date(now - 1).toISOString(), now)).toBe('Escolha uma data e horário futuros.')
    expect(validateCommitment('Pedido', new Date(now + 1).toISOString(), now)).toBeNull()
  })
})

describe('displayDate', () => {
  it('does not invent a due date when none exists', () => {
    expect(displayDate(null)).toBe('Sem prazo definido')
  })

  it('provides labels for every server-side status', () => {
    expect(Object.keys(statusLabels)).toEqual(['pending', 'confirmed', 'declined', 'cancelled', 'completed'])
  })
})

describe('validateChatMessage', () => {
  it('accepts messages up to 500 characters and rejects blank or oversized messages', () => {
    expect(validateChatMessage('  Olá  ')).toBeNull()
    expect(validateChatMessage('😀'.repeat(500))).toBeNull()
    expect(validateChatMessage(' \n ')).toBe('A mensagem deve ter entre 1 e 500 caracteres.')
    expect(validateChatMessage('a'.repeat(501))).toBe('A mensagem deve ter entre 1 e 500 caracteres.')
  })
})

describe('localDateBoundary', () => {
  it('creates local-day inclusive starts and exclusive ends', () => {
    const start = localDateBoundary('2026-12-01')
    const end = localDateBoundary('2026-12-01', true)

    expect(start).toBe(new Date('2026-12-01T00:00:00').toISOString())
    expect(end).toBe(new Date('2026-12-02T00:00:00').toISOString())
    expect(localDateBoundary('')).toBeNull()
  })
})

describe('localDateTimeValue', () => {
  it('formats an ISO timestamp for a local date-time input without changing the instant', () => {
    const timestamp = '2026-12-01T10:20:00.000Z'
    const inputValue = localDateTimeValue(timestamp)

    expect(new Date(inputValue).toISOString()).toBe(timestamp)
    expect(localDateTimeValue('invalid')).toBe('')
  })
})
