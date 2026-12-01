export type CommitmentStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'completed'

export interface Commitment {
  id: string
  space_id: string
  creator_id: string
  recipient_id: string
  body: string
  due_at: string | null
  status: CommitmentStatus
  last_action_by: string
  last_action_at: string
  created_at: string
  updated_at: string
}

export interface CommitmentMessage {
  id: string
  commitment_id: string
  sender_id: string
  body: string
  created_at: string
}

export interface CommitmentStatusEvent {
  id: string
  commitment_id: string
  from_status: CommitmentStatus
  to_status: CommitmentStatus
  actor_id: string
  created_at: string
}

export interface CommitmentSearchResult extends Commitment {
  latestMessage: CommitmentMessage | null
  matchedMessage: CommitmentMessage | null
}

export interface SpaceMember {
  user_id: string
  display_name: string
  joined_at: string
}

export interface Space {
  id: string
  name: string
  created_by: string
  members: SpaceMember[]
}

export const statusLabels: Record<CommitmentStatus, string> = {
  pending: 'Aguardando resposta',
  confirmed: 'Confirmado',
  declined: 'Não consigo',
  cancelled: 'Cancelado',
  completed: 'Concluído',
}

export function characterLength(value: string): number {
  return Array.from(value).length
}

export function validateCommitment(text: string, dueAt: string | null, now = Date.now()): string | null {
  const length = characterLength(text.trim())
  if (length < 1 || length > 200) return 'O texto deve ter entre 1 e 200 caracteres.'
  if (dueAt && new Date(dueAt).getTime() <= now) return 'Escolha uma data e horário futuros.'
  return null
}

export function validateChatMessage(text: string): string | null {
  const length = characterLength(text.trim())
  if (length < 1 || length > 500) return 'A mensagem deve ter entre 1 e 500 caracteres.'
  return null
}

export function localDateBoundary(value: string, endExclusive = false): string | null {
  if (!value) return null
  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) throw new Error('Informe uma data válida.')
  if (endExclusive) date.setDate(date.getDate() + 1)
  return date.toISOString()
}

export function displayDate(value: string | null): string {
  if (!value) return 'Sem prazo definido'
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

export function displayTimestamp(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}
