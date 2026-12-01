import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  addCommitmentParticipants,
  loadCommitmentConversation,
  respondToCommitmentInvite,
  sendCommitmentMessage,
} from '../lib/api'
import {
  characterLength,
  displayDate,
  displayTimestamp,
  statusLabels,
  validateChatMessage,
  type Commitment,
  type CommitmentMessage,
  type CommitmentParticipantEvent,
  type CommitmentStatusEvent,
  type Contact,
} from '../lib/domain'
import { friendlyError } from '../lib/supabase'

type ConversationAction = 'confirm' | 'decline' | 'cancel' | 'complete'

export function CommitmentConversation({
  commitment,
  currentUserId,
  memberNames,
  contacts,
  busy,
  realtimeConnected,
  refreshKey,
  onBack,
  onAction,
  onRefresh,
}: {
  commitment: Commitment
  currentUserId: string
  memberNames: Map<string, string>
  contacts: Contact[]
  busy: boolean
  realtimeConnected: boolean
  refreshKey: number
  onBack: () => void
  onAction: (action: ConversationAction) => Promise<void>
  onRefresh: () => Promise<void>
}) {
  const [messages, setMessages] = useState<CommitmentMessage[]>([])
  const [events, setEvents] = useState<CommitmentStatusEvent[]>([])
  const [participantEvents, setParticipantEvents] = useState<CommitmentParticipantEvent[]>([])
  const [draft, setDraft] = useState('')
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [conversationError, setConversationError] = useState('')
  const [notice, setNotice] = useState('')
  const timelineEndRef = useRef<HTMLDivElement>(null)
  const participants = commitment.participants ?? []
  const visibleParticipants = participants.filter((participant) => participant.access_status !== 'declined')
  const myParticipant = participants.find((participant) => participant.user_id === currentUserId)
  const isRecipient = myParticipant?.role === 'recipient'
  const isCreator = commitment.creator_id === currentUserId
  const isAccessInvite = myParticipant?.access_status === 'invited'
  const isClosed = commitment.status === 'cancelled' || commitment.status === 'completed'
  const existingParticipantIds = new Set(participants.map((participant) => participant.user_id))
  const contactsToAdd = contacts.filter((contact) => !existingParticipantIds.has(contact.user_id))
  const memberName = (userId: string | null, fallback = 'Pessoa') =>
    userId === null ? 'Conta excluída' : memberNames.get(userId) ?? fallback

  const refreshConversation = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const conversation = await loadCommitmentConversation(commitment.id)
      setMessages(conversation.messages)
      setEvents(conversation.events)
      setParticipantEvents(conversation.participantEvents ?? [])
      setConversationError('')
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setLoading(false)
    }
  }, [commitment.id])

  useEffect(() => {
    void refreshConversation()
  }, [refreshKey, refreshConversation])

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshConversation(true)
        void onRefresh()
      }
    }
    const timer = window.setInterval(refreshWhenVisible, 30_000)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [onRefresh, refreshConversation])

  const timeline = useMemo(() => [
    ...messages.map((message) => ({ kind: 'message' as const, item: message, time: message.created_at })),
    ...events.map((event) => ({ kind: 'event' as const, item: event, time: event.created_at })),
    ...participantEvents.map((event) => ({ kind: 'participant-event' as const, item: event, time: event.created_at })),
  ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time)), [events, messages])

  useEffect(() => {
    timelineEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' })
  }, [timeline])

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const validation = validateChatMessage(draft)
    if (validation) {
      setConversationError(validation)
      return
    }
    setConversationError('')
    setNotice('')
    setSending(true)
    try {
      await sendCommitmentMessage(commitment.id, draft)
      setDraft('')
      setNotice('Mensagem enviada.')
      await refreshConversation(true)
      await onRefresh()
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setSending(false)
    }
  }

  async function runAction(action: ConversationAction) {
    setConversationError('')
    await onAction(action)
    await refreshConversation(true)
  }

  async function resolveJoinInvite(accept: boolean) {
    setConversationError('')
    setNotice('')
    setSending(true)
    try {
      await respondToCommitmentInvite(commitment.id, accept)
      if (!accept) {
        onBack()
        await onRefresh()
        return
      }
      setNotice('Você entrou no combinado e agora pode consultar o histórico.')
      await onRefresh()
      await refreshConversation(true)
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setSending(false)
    }
  }

  async function addContacts(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (selectedContactIds.length === 0) return
    setConversationError('')
    setNotice('')
    setSending(true)
    try {
      await addCommitmentParticipants(commitment.id, selectedContactIds)
      setSelectedContactIds([])
      setNotice('Convite enviado. O contato poderá aceitar para ver o histórico.')
      await onRefresh()
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setSending(false)
    }
  }

  const statusActions: ConversationAction[] = isClosed
    ? []
    : isRecipient && myParticipant?.access_status === 'active'
      ? myParticipant.response_status === 'pending'
        ? ['confirm', 'decline']
        : myParticipant.response_status === 'confirmed'
          ? ['decline']
          : []
      : isCreator
        ? commitment.status === 'pending' || commitment.status === 'declined'
          ? ['cancel']
          : commitment.status === 'confirmed'
            ? ['complete', 'cancel']
            : []
      : []

  return (
    <section className="conversation-panel" aria-label={`Conversa: ${commitment.body}`}>
      <header className="conversation-header">
        <button className="button button-quiet conversation-back" type="button" onClick={onBack}>‹ Voltar</button>
        <div className="conversation-heading">
          <strong>{visibleParticipants.length > 2 ? `Grupo · ${visibleParticipants.length} pessoas` : visibleParticipants.find((participant) => participant.user_id !== currentUserId)?.display_name ?? 'Combinado'}</strong>
          <span className={`status-pill status-${commitment.status}`}>{statusLabels[commitment.status]}</span>
        </div>
        <button className="button button-quiet conversation-refresh" type="button" onClick={() => {
          void refreshConversation()
          void onRefresh()
        }} disabled={loading}>
          {loading ? 'Atualizando…' : 'Atualizar'}
        </button>
      </header>

      <div className="conversation-meta">
        <span>{realtimeConnected ? 'Conectado em tempo real' : 'Atualização automática a cada 30 segundos'}</span>
        <span>Notificações push configuráveis no Perfil</span>
      </div>

      <div className="group-participants" aria-label="Participantes do combinado">
        <strong>Participantes</strong>
        {visibleParticipants.map((participant) => (
          <span key={participant.id}>
            {participant.user_id === currentUserId ? 'Você' : participant.display_name}
            {' · '}
            {participant.role === 'creator'
              ? 'Criou o combinado'
              : participant.access_status === 'invited'
                ? 'Convite pendente'
                : participant.access_status === 'declined'
                  ? 'Recusou o convite'
                : participant.response_status === 'pending'
                  ? 'Aguardando resposta'
                  : participant.response_status === 'confirmed'
                    ? 'Confirmou'
                    : 'Não consegue'}
          </span>
        ))}
      </div>

      <div className="conversation-timeline" aria-label="Mensagens e atualizações">
        <article className={`chat-bubble chat-request${commitment.creator_id === currentUserId ? ' chat-own' : ''}`}>
          <p className="chat-request-label">COMBINADO</p>
          <p className="chat-message-body">{commitment.body}</p>
          <p className="chat-request-due">Prazo: {displayDate(commitment.due_at)}</p>
          <span className="chat-message-meta">
            {memberName(commitment.creator_id)} · {displayTimestamp(commitment.created_at)}
          </span>
        </article>

        {isAccessInvite ? (
          <div className="join-history-invite">
            <p>Você foi adicionado a este combinado. Ao aceitar, poderá participar e ver as mensagens anteriores.</p>
            <div className="button-row">
              <button className="button button-primary" type="button" onClick={() => void resolveJoinInvite(true)} disabled={sending || !navigator.onLine}>Aceitar e ver conversa</button>
              <button className="button button-quiet" type="button" onClick={() => void resolveJoinInvite(false)} disabled={sending || !navigator.onLine}>Recusar</button>
            </div>
          </div>
        ) : timeline.map((entry) => entry.kind === 'message' ? (
          <article
            className={`chat-bubble${entry.item.sender_id === currentUserId ? ' chat-own' : ''}`}
            key={`message-${entry.item.id}`}
          >
            <p className="chat-message-body">{entry.item.body}</p>
            <span className="chat-message-meta">
              {memberName(entry.item.sender_id)} · {displayTimestamp(entry.item.created_at)}
            </span>
          </article>
        ) : entry.kind === 'event' ? (
          <p className="status-event" key={`event-${entry.item.id}`}>
            {memberName(entry.item.actor_id)} mudou o status de{' '}
            <strong>{statusLabels[entry.item.from_status]}</strong> para{' '}
            <strong>{statusLabels[entry.item.to_status]}</strong>
            <time dateTime={entry.item.created_at}>{displayTimestamp(entry.item.created_at)}</time>
          </p>
        ) : (
          <p className="status-event" key={`participant-event-${entry.item.id}`}>
            {entry.item.event_type === 'account_deleted'
              ? 'Um participante cancelou sua participação ao excluir a conta.'
              : entry.item.event_type === 'recipient_invited'
              ? `${memberName(entry.item.actor_id)} adicionou ${memberName(entry.item.subject_id, 'uma pessoa')} ao combinado`
              : entry.item.event_type === 'participant_joined'
                ? `${memberName(entry.item.subject_id, 'Uma pessoa')} entrou no combinado e recebeu acesso ao histórico`
                : entry.item.event_type === 'invite_declined'
                  ? `${memberName(entry.item.subject_id, 'Uma pessoa')} recusou o convite para entrar no combinado`
                : entry.item.event_type === 'response_confirmed'
                  ? `${memberName(entry.item.subject_id, 'Uma pessoa')} confirmou o combinado`
                  : `${memberName(entry.item.subject_id, 'Uma pessoa')} não consegue realizar o combinado`}
            <time dateTime={entry.item.created_at}>{displayTimestamp(entry.item.created_at)}</time>
          </p>
        ))}
        {!isAccessInvite && loading && timeline.length === 0 && <p className="empty-copy">Carregando conversa…</p>}
        <div ref={timelineEndRef} />
      </div>

      <div className="conversation-controls">
        {statusActions.length > 0 && (
          <div className="conversation-actions">
            {statusActions.map((action) => (
              <button
                className={`button ${action === 'confirm' || action === 'complete' ? 'button-primary' : 'button-quiet'}`}
                key={action}
                type="button"
                disabled={busy || !navigator.onLine}
                onClick={() => void runAction(action)}
              >
                {action === 'confirm' ? 'Confirmar' :
                  action === 'decline' ? (commitment.status === 'confirmed' ? 'Não consigo mais' : 'Não consigo') :
                    action === 'complete' ? 'Marcar como concluído' : 'Cancelar'}
              </button>
            ))}
          </div>
        )}

        {isCreator && !isClosed && contactsToAdd.length > 0 && (
          <form className="add-participants-form" onSubmit={(event) => void addContacts(event)}>
            <fieldset className="recipient-options">
              <legend>Adicionar contato ao combinado</legend>
              {contactsToAdd.map((contact) => (
                <label key={contact.user_id}>
                  <input
                    type="checkbox"
                    checked={selectedContactIds.includes(contact.user_id)}
                    onChange={(event) => setSelectedContactIds((ids) => event.currentTarget.checked
                      ? [...ids, contact.user_id]
                      : ids.filter((id) => id !== contact.user_id))}
                  />
                  {contact.display_name}
                </label>
              ))}
            </fieldset>
            <button className="button button-secondary" type="submit" disabled={sending || !navigator.onLine || selectedContactIds.length === 0}>
              Adicionar selecionados
            </button>
          </form>
        )}

        {isClosed ? (
          <p className="conversation-closed">Este combinado foi finalizado. A conversa continua disponível para consulta.</p>
        ) : (
          <form className="message-composer" onSubmit={(event) => void sendMessage(event)}>
            <label className="visually-hidden" htmlFor="conversation-message">Escreva uma mensagem (até 500 caracteres)</label>
            <textarea
              id="conversation-message"
              value={draft}
              onChange={(event) => setDraft(event.currentTarget.value)}
              maxLength={1000}
              rows={2}
              placeholder="Escreva uma mensagem…"
              disabled={!navigator.onLine || sending}
            />
            <button className="button button-primary" type="submit" disabled={!navigator.onLine || sending || !draft.trim()}>
              {sending ? 'Enviando…' : 'Enviar'}
            </button>
          </form>
        )}
        {conversationError && <p className="message message-error" role="alert">{conversationError}</p>}
        {notice && <p className="message message-notice" role="status">{notice}</p>}
        {!isClosed && <p className="field-hint">{characterLength(draft)} / 500 caracteres · Mensagens não podem ser editadas; envie outra mensagem para corrigir algo.</p>}
      </div>
    </section>
  )
}
