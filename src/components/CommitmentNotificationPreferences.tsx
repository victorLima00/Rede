import type { ReminderMinutes } from '../lib/domain'

export const reminderPeriods: { minutes: ReminderMinutes; label: string }[] = [
  { minutes: 1440, label: '24 horas antes' },
  { minutes: 360, label: '6 horas antes' },
  { minutes: 180, label: '3 horas antes' },
  { minutes: 60, label: '1 hora antes' },
  { minutes: 30, label: '30 minutos antes' },
  { minutes: 15, label: '15 minutos antes' },
  { minutes: 10, label: '10 minutos antes' },
  { minutes: 5, label: '5 minutos antes' },
]

export function CommitmentNotificationPreferences({
  enabled,
  reminderMinutes,
  onEnabledChange,
  onReminderMinutesChange,
  disabled = false,
}: {
  enabled: boolean
  reminderMinutes: ReminderMinutes[]
  onEnabledChange: (enabled: boolean) => void
  onReminderMinutesChange: (minutes: ReminderMinutes[]) => void
  disabled?: boolean
}) {
  function togglePeriod(minutes: ReminderMinutes, checked: boolean) {
    onReminderMinutesChange(checked
      ? [...new Set([...reminderMinutes, minutes])].sort((a, b) => a - b)
      : reminderMinutes.filter((period) => period !== minutes))
  }

  return (
    <section className="commitment-notification-preferences" aria-label="Preferências de notificações deste combinado">
      <label className="commitment-push-toggle">
        <input
          type="checkbox"
          checked={enabled}
          disabled={disabled}
          onChange={(event) => {
            const checked = event.currentTarget.checked
            onEnabledChange(checked)
            if (!checked) onReminderMinutesChange([])
          }}
        />
        Receber notificações push deste combinado
      </label>
      <p className="field-hint">
        Inclui mensagens, atualizações e propostas. Convites iniciais podem ser enviados antes da configuração.
      </p>
      <p className="field-hint">O aparelho também precisa ter permissão para notificações push. Você pode ativá-las no Perfil.</p>
      <fieldset className="reminder-periods" disabled={!enabled || disabled}>
        <legend>Lembretes de prazo (opcionais)</legend>
        <div className="reminder-period-options">
          {reminderPeriods.map(({ minutes, label }) => (
            <label key={minutes}>
              <input
                type="checkbox"
                checked={reminderMinutes.includes(minutes)}
                onChange={(event) => togglePeriod(minutes, event.currentTarget.checked)}
              />
              {label}
            </label>
          ))}
        </div>
        <p className="field-hint">Nenhum período fica selecionado por padrão. Os lembretes só funcionam quando há um prazo.</p>
      </fieldset>
    </section>
  )
}
