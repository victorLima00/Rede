import type { Commitment } from './domain'

const textEncoder = new TextEncoder()

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
}

function foldIcsLine(line: string): string {
  const folded: string[] = []
  let current = ''
  let byteLength = 0

  for (const character of line) {
    const characterBytes = textEncoder.encode(character).length
    const limit = folded.length === 0 ? 75 : 74
    if (byteLength + characterBytes > limit) {
      folded.push(current)
      current = ` ${character}`
      byteLength = 1 + characterBytes
    } else {
      current += character
      byteLength += characterBytes
    }
  }
  folded.push(current)
  return folded.join('\r\n')
}

function toIcsUtc(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error('Não foi possível exportar um prazo inválido.')
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

export function scheduledCommitments(commitments: Commitment[]): Commitment[] {
  return commitments.filter((commitment) =>
    commitment.due_at !== null && ['pending', 'confirmed'].includes(commitment.status),
  )
}

export function buildCalendarIcs(commitments: Commitment[], generatedAt = new Date()): string {
  const events = scheduledCommitments(commitments).flatMap((commitment) => {
    if (!commitment.due_at) return []
    return [[
      'BEGIN:VEVENT',
      `UID:${commitment.id}@rede.app`,
      `DTSTAMP:${toIcsUtc(generatedAt)}`,
      `DTSTART:${toIcsUtc(commitment.due_at)}`,
      `SUMMARY:${escapeIcsText(commitment.body)}`,
      'DESCRIPTION:Prazo de combinado no Rede.',
      'END:VEVENT',
    ]]
  })
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Rede//Calendario//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...events.flat(),
    'END:VCALENDAR',
  ]
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`
}

export function downloadCalendarIcs(commitments: Commitment[]): void {
  const calendar = buildCalendarIcs(commitments)
  const url = URL.createObjectURL(new Blob([calendar], { type: 'text/calendar;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'rede-combinados.ics'
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
