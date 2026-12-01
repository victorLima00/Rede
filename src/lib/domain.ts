export type CommitmentStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'completed'

export interface Commitment {
  id: string
  space_id: string
  creator_id: string | null
  recipient_id: string | null
  body: string
  due_at: string | null
  status: CommitmentStatus
  last_action_by: string | null
  last_action_at: string
  created_at: string
  updated_at: string
  participants?: CommitmentParticipant[]
}

export interface CommitmentParticipant {
  id: string
  commitment_id: string
  user_id: string | null
  role: 'creator' | 'recipient'
  access_status: 'active' | 'invited' | 'declined'
  response_status: 'pending' | 'confirmed' | 'declined'
  added_by: string | null
  added_at: string
  joined_at: string | null
  display_name: string
  push_enabled: boolean
  reminder_minutes: ReminderMinutes[]
}

export type ReminderMinutes = 5 | 10 | 15 | 30 | 60 | 180 | 360 | 1440
export type DeadlineProposalStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled'

export interface CommitmentDeadlineProposalResponse {
  id: string
  proposal_id: string
  user_id: string | null
  decision: 'accepted' | 'rejected'
  created_at: string
}

export interface CommitmentDeadlineProposal {
  id: string
  commitment_id: string
  proposed_by: string | null
  current_due_at: string | null
  proposed_due_at: string
  status: DeadlineProposalStatus
  created_at: string
  updated_at: string
  resolved_at: string | null
  responses: CommitmentDeadlineProposalResponse[]
}

export interface CommitmentMessage {
  id: string
  commitment_id: string
  sender_id: string | null
  body: string
  created_at: string
  receipts?: CommitmentMessageReceipt[]
}

export interface CommitmentMessageReceipt {
  recipient_id: string
  delivered_at: string | null
  read_at: string | null
}

export interface CommitmentStatusEvent {
  id: string
  commitment_id: string
  from_status: CommitmentStatus
  to_status: CommitmentStatus
  actor_id: string | null
  created_at: string
}

export interface CommitmentParticipantEvent {
  id: string
  commitment_id: string
  actor_id: string | null
  subject_id: string | null
  event_type: 'recipient_invited' | 'participant_joined' | 'invite_declined' | 'response_confirmed' | 'response_declined' | 'account_deleted'
  created_at: string
}

export interface CommitmentSearchResult extends Commitment {
  latestMessage: CommitmentMessage | null
  matchedMessage: CommitmentMessage | null
}

export interface Contact {
  user_id: string
  display_name: string
  description: string
  is_online: boolean
  created_at: string
}

export interface UserProfile {
  display_name: string
  description: string
}

export interface ContactRequest {
  user_id: string
  display_name: string
  direction: 'incoming' | 'outgoing'
  created_at: string
}

export interface SpaceMember {
  user_id: string
  display_name: string
  joined_at: string
}

export interface Space {
  id: string
  name: string
  created_by: string | null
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

export function localDateTimeValue(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
