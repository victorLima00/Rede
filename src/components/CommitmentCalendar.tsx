import { useMemo, useState } from 'react'
import { displayDate, statusLabels, type Commitment } from '../lib/domain'
import { downloadCalendarIcs, scheduledCommitments } from '../lib/calendar'

const weekdays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function monthLabel(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(date)
}

export function CommitmentCalendar({
  commitments,
  onOpen,
  loading,
  error,
}: {
  commitments: Commitment[]
  onOpen: (commitment: Commitment) => void
  loading: boolean
  error: string
}) {
  const [month, setMonth] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })
  const [selectedDate, setSelectedDate] = useState(() => new Date())
  const scheduled = useMemo(() => scheduledCommitments(commitments), [commitments])
  const commitmentsByDate = useMemo(() => {
    const byDate = new Map<string, Commitment[]>()
    for (const commitment of scheduled) {
      if (!commitment.due_at) continue
      const key = dateKey(new Date(commitment.due_at))
      byDate.set(key, [...(byDate.get(key) ?? []), commitment])
    }
    return byDate
  }, [scheduled])
  const firstDayOffset = (month.getDay() + 6) % 7
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cellCount = Math.ceil((firstDayOffset + daysInMonth) / 7) * 7
  const cells = Array.from({ length: cellCount }, (_, index) => {
    const day = index - firstDayOffset + 1
    return day > 0 && day <= daysInMonth
      ? new Date(month.getFullYear(), month.getMonth(), day)
      : null
  })
  const selectedCommitments = commitmentsByDate.get(dateKey(selectedDate)) ?? []
  const currentMonthHasEvents = scheduled.some((commitment) => {
    if (!commitment.due_at) return false
    const dueAt = new Date(commitment.due_at)
    return dueAt.getFullYear() === month.getFullYear() && dueAt.getMonth() === month.getMonth()
  })

  function changeMonth(offset: number) {
    const nextMonth = new Date(month.getFullYear(), month.getMonth() + offset, 1)
    setMonth(nextMonth)
    setSelectedDate(nextMonth)
  }

  return (
    <section className="panel commitment-calendar" aria-labelledby="calendar-title">
      <div className="calendar-heading">
        <div>
          <p className="eyebrow">SEUS PRAZOS</p>
          <h2 id="calendar-title">Calendário</h2>
        </div>
        <button
          className="button button-secondary"
          type="button"
          disabled={scheduled.length === 0}
          onClick={() => downloadCalendarIcs(scheduled)}
        >
          Exportar .ics
        </button>
      </div>
      <div className="calendar-month-controls">
        <button className="button button-quiet" type="button" aria-label="Mês anterior" onClick={() => changeMonth(-1)}>‹</button>
        <h3 aria-live="polite">{monthLabel(month)}</h3>
        <button className="button button-quiet" type="button" aria-label="Próximo mês" onClick={() => changeMonth(1)}>›</button>
      </div>
      <div className="calendar-grid" role="grid" aria-label={`Calendário de ${monthLabel(month)}`}>
        {weekdays.map((weekday) => (
          <span className="calendar-weekday" role="columnheader" key={weekday}>{weekday}</span>
        ))}
        {cells.map((date, index) => {
          if (!date) return <span className="calendar-empty-day" role="gridcell" key={`empty-${index}`} />
          const dateCommitments = commitmentsByDate.get(dateKey(date)) ?? []
          const isSelected = dateKey(date) === dateKey(selectedDate)
          return (
            <button
              className={`calendar-day${isSelected ? ' is-selected' : ''}${dateCommitments.length ? ' has-events' : ''}`}
              type="button"
              role="gridcell"
              key={dateKey(date)}
              aria-label={`${new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full' }).format(date)}${dateCommitments.length ? `, ${dateCommitments.length} ${dateCommitments.length === 1 ? 'combinado' : 'combinados'}` : ''}`}
              aria-pressed={isSelected}
              onClick={() => setSelectedDate(date)}
            >
              <span>{date.getDate()}</span>
              {dateCommitments.length > 0 && <span className="calendar-day-count">{dateCommitments.length}</span>}
            </button>
          )
        })}
      </div>
      <div className="calendar-events" aria-live="polite">
        <h3>{new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full' }).format(selectedDate)}</h3>
        {error && <p className="message message-error" role="alert">{error}</p>}
        {error ? null : loading ? (
          <p className="empty-copy" role="status">Carregando prazos…</p>
        ) : selectedCommitments.length === 0 ? (
          <p className="empty-copy">Nenhum combinado com prazo neste dia.</p>
        ) : selectedCommitments.map((commitment) => (
          <button
            className="calendar-event"
            type="button"
            key={commitment.id}
            onClick={() => onOpen(commitment)}
          >
            <span>
              <strong>{commitment.body}</strong>
              <small>{displayDate(commitment.due_at)} · {statusLabels[commitment.status]}</small>
            </span>
            <span aria-hidden="true">›</span>
          </button>
        ))}
        {!loading && !error && !currentMonthHasEvents && scheduled.length > 0 && (
          <p className="field-hint">Não há prazos neste mês. Use as setas para navegar.</p>
        )}
      </div>
      <p className="field-hint">Os horários são exibidos no fuso local do aparelho. O arquivo .ics inclui o texto dos combinados pendentes e confirmados; importe-o somente em um calendário de sua confiança.</p>
    </section>
  )
}
