import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { loadCommitmentConversation, sendCommitmentMessage } from '../lib/api'
import {
  characterLength,
  displayDate,
  displayTimestamp,
  statusLabels,
  validateChatMessage,
  type Commitment,
  type CommitmentMessage,
  type CommitmentStatusEvent,
} from '../lib/domain'
import { friendlyError } from '../lib/supabase'

type ConversationAction = 'confirm' | 'decline' | 'cancel' | 'complete'

export function CommitmentConversation({
  commitment,
  currentUserId,
  memberNames,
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
  busy: boolean
  realtimeConnected: boolean
  refreshKey: number
  onBack: () => void
  onAction: (action: ConversationAction) => Promise<void>
  onRefresh: () => Promise<void>
}) {
  const [messages, setMessages] = useState<CommitmentMessage[]>([])
  const [events, setEvents] = useState<CommitmentStatusEvent[]>([])
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [conversationError, setConversationError] = useState('')
  const [notice, setNotice] = useState('')
  const timelineEndRef = useRef<HTMLDivElement>(null)
  const isRecipient = commitment.recipient_id === currentUserId
  const isClosed = commitment.status === 'cancelled' || commitment.status === 'completed'
  const otherMemberId = isRecipient ? commitment.creator_id : commitment.recipient_id
  const otherMemberName = memberNames.get(otherMemberId) ?? 'Pessoa'

  const refreshConversation = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const conversation = await loadCommitmentConversation(commitment.id)
      setMessages(conversation.messages)
      setEvents(conversation.events)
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

  const statusActions: ConversationAction[] = isRecipient
    ? commitment.status === 'pending'
      ? ['confirm', 'decline']
      : commitment.status === 'confirmed'
        ? ['decline']
        : []
    : commitment.status === 'pending' || commitment.status === 'declined'
      ? ['cancel']
      : commitment.status === 'confirmed'
        ? ['complete', 'cancel']
        : []

  return (
    <section className="conversation-panel" aria-label={`Conversa: ${commitment.body}`}>
      <header className="conversation-header">
        <button className="button button-quiet conversation-back" type="button" onClick={onBack}>‹ Voltar</button>
        <div className="conversation-heading">
          <strong>{otherMemberName}</strong>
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
        <span>Sem notificações com o app fechado</span>
      </div>

      <div className="conversation-timeline" aria-label="Mensagens e atualizações">
        <article className={`chat-bubble chat-request${commitment.creator_id === currentUserId ? ' chat-own' : ''}`}>
          <p className="chat-request-label">COMBINADO</p>
          <p className="chat-message-body">{commitment.body}</p>
          <p className="chat-request-due">Prazo: {displayDate(commitment.due_at)}</p>
          <span className="chat-message-meta">
            {memberNames.get(commitment.creator_id) ?? 'Pessoa'} · {displayTimestamp(commitment.created_at)}
          </span>
        </article>

        {timeline.map((entry) => entry.kind === 'message' ? (
          <article
            className={`chat-bubble${entry.item.sender_id === currentUserId ? ' chat-own' : ''}`}
            key={`message-${entry.item.id}`}
          >
            <p className="chat-message-body">{entry.item.body}</p>
            <span className="chat-message-meta">
              {memberNames.get(entry.item.sender_id) ?? 'Pessoa'} · {displayTimestamp(entry.item.created_at)}
            </span>
          </article>
        ) : (
          <p className="status-event" key={`event-${entry.item.id}`}>
            {memberNames.get(entry.item.actor_id) ?? 'Pessoa'} mudou o status de{' '}
            <strong>{statusLabels[entry.item.from_status]}</strong> para{' '}
            <strong>{statusLabels[entry.item.to_status]}</strong>
            <time dateTime={entry.item.created_at}>{displayTimestamp(entry.item.created_at)}</time>
          </p>
        ))}
        {loading && timeline.length === 0 && <p className="empty-copy">Carregando conversa…</p>}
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
