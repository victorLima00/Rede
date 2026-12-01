import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  addCommitmentParticipants,
  cancelCommitmentDueDateProposal,
  loadCommitmentConversation,
  markCommitmentMessagesDelivered,
  markCommitmentMessagesRead,
  proposeCommitmentDueDate,
  respondToCommitmentDueDateProposal,
  respondToCommitmentInvite,
  respondToCommitmentInviteWithPreferences,
  saveCommitmentNotificationPreferences,
  sendCommitmentMessage,
  updateCommitmentDueDateProposal,
} from '../lib/api'
import { AppDialog } from './AppDialog'
import { CommitmentNotificationPreferences } from './CommitmentNotificationPreferences'
import {
  characterLength,
  displayDate,
  displayTimestamp,
  localDateTimeValue,
  statusLabels,
  validateChatMessage,
  type Commitment,
  type CommitmentDeadlineProposal,
  type CommitmentMessage,
  type CommitmentMessageReceipt,
  type CommitmentParticipant,
  type CommitmentParticipantEvent,
  type CommitmentStatusEvent,
  type Contact,
  type ReminderMinutes,
} from '../lib/domain'
import { friendlyError } from '../lib/supabase'

type ConversationAction = 'confirm' | 'decline' | 'cancel' | 'complete'

function receiptState(receipt: CommitmentMessageReceipt): string {
  if (receipt.read_at) return 'Visualizada'
  if (receipt.delivered_at) return 'Entregue'
  return 'Enviada'
}

function messageReceiptSummary(receipts: CommitmentMessageReceipt[]) {
  const deliveredCount = receipts.filter((receipt) => receipt.delivered_at).length
  const readCount = receipts.filter((receipt) => receipt.read_at).length
  if (receipts.length === 0) {
    return { ticks: '✓', label: 'Enviada', state: 'sent' }
  }
  if (receipts.length === 1) {
    const state = receiptState(receipts[0])
    return {
      ticks: state === 'Visualizada' || state === 'Entregue' ? '✓✓' : '✓',
      label: state,
      state: state === 'Visualizada' ? 'read' : state === 'Entregue' ? 'delivered' : 'sent',
    }
  }
  return {
    ticks: deliveredCount > 0 ? '✓✓' : '✓',
    label: `Entregue ${deliveredCount}/${receipts.length} · Visualizada ${readCount}/${receipts.length}`,
    state: readCount === receipts.length ? 'read' : deliveredCount > 0 ? 'delivered' : 'sent',
  }
}

function MessageReceiptDetails({
  message,
  currentUserId,
  memberNames,
}: {
  message: CommitmentMessage
  currentUserId: string
  memberNames: Map<string, string>
}) {
  if (message.sender_id !== currentUserId) return null
  const receipts = message.receipts ?? []
  const summary = messageReceiptSummary(receipts)
  return (
    <details className={`chat-message-receipts receipt-${summary.state}`}>
      <summary aria-label={`Status da mensagem: ${summary.label}`}>
        <span aria-hidden="true" className="receipt-ticks">{summary.ticks}</span>
        <span>{summary.label}</span>
      </summary>
      {receipts.length > 0 && (
        <div className="message-receipt-list">
          {receipts.map((receipt) => (
            <span key={receipt.recipient_id}>
              {memberNames.get(receipt.recipient_id) ?? 'Pessoa'} · {receiptState(receipt)}
            </span>
          ))}
        </div>
      )}
    </details>
  )
}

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
  onAction: (
    action: ConversationAction,
    preferences?: { pushEnabled: boolean; reminderMinutes: ReminderMinutes[] },
  ) => Promise<void>
  onRefresh: () => Promise<void>
}) {
  const [messages, setMessages] = useState<CommitmentMessage[]>([])
  const [events, setEvents] = useState<CommitmentStatusEvent[]>([])
  const [participantEvents, setParticipantEvents] = useState<CommitmentParticipantEvent[]>([])
  const [deadlineProposals, setDeadlineProposals] = useState<CommitmentDeadlineProposal[]>([])
  const [draft, setDraft] = useState('')
  const [pushEnabled, setPushEnabled] = useState(false)
  const [reminderMinutes, setReminderMinutes] = useState<ReminderMinutes[]>([])
  const [notificationSaving, setNotificationSaving] = useState(false)
  const [deadlineDraft, setDeadlineDraft] = useState('')
  const [deadlineEditId, setDeadlineEditId] = useState<string | null>(null)
  const [deadlineEditDraft, setDeadlineEditDraft] = useState('')
  const [deadlineBusy, setDeadlineBusy] = useState(false)
  const [deadlineDialogOpen, setDeadlineDialogOpen] = useState(false)
  const [notificationDialogOpen, setNotificationDialogOpen] = useState(false)
  const [joinInviteDialogOpen, setJoinInviteDialogOpen] = useState(false)
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [conversationError, setConversationError] = useState('')
  const [notice, setNotice] = useState('')
  const timelineRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const shouldStickToBottomRef = useRef(true)
  const initialTimelineScrollRef = useRef(false)
  const refocusComposerRef = useRef(false)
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
      setDeadlineProposals(conversation.deadlineProposals ?? [])
      if (myParticipant?.access_status === 'active') {
        await markCommitmentMessagesDelivered(commitment.id)
        if (document.visibilityState === 'visible') {
          await markCommitmentMessagesRead(commitment.id)
        }
      }
      setConversationError('')
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setLoading(false)
    }
  }, [commitment.id, myParticipant?.access_status])

  useEffect(() => {
    setPushEnabled(myParticipant?.push_enabled ?? false)
    setReminderMinutes(myParticipant?.reminder_minutes ?? [])
  }, [myParticipant?.push_enabled, myParticipant?.reminder_minutes, myParticipant?.id])

  useEffect(() => {
    void refreshConversation(true)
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
    ...deadlineProposals.map((proposal) => ({ kind: 'deadline-proposal' as const, item: proposal, time: proposal.updated_at })),
  ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time)), [deadlineProposals, events, messages, participantEvents])

  useEffect(() => {
    const timelineElement = timelineRef.current
    if (!timelineElement || loading) return
    if (!initialTimelineScrollRef.current || shouldStickToBottomRef.current) {
      timelineElement.scrollTop = timelineElement.scrollHeight
      initialTimelineScrollRef.current = true
    }
  }, [loading, timeline])

  useEffect(() => {
    if (sending || !refocusComposerRef.current) return
    refocusComposerRef.current = false
    composerRef.current?.focus({ preventScroll: true })
  }, [sending])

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
      refocusComposerRef.current = true
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setSending(false)
    }
  }

  async function saveNotificationPreferences() {
    setConversationError('')
    setNotice('')
    setNotificationSaving(true)
    try {
      await saveCommitmentNotificationPreferences(commitment.id, pushEnabled, reminderMinutes)
      setNotice('Preferências de notificação salvas.')
      markNotificationPreferencesHandled()
      setNotificationDialogOpen(false)
      await onRefresh()
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setNotificationSaving(false)
    }
  }

  async function createDeadlineProposal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const proposedDate = new Date(deadlineDraft)
    if (!deadlineDraft || Number.isNaN(proposedDate.getTime()) || proposedDate.getTime() <= Date.now()) {
      setConversationError('Escolha uma data e horário futuros.')
      return
    }
    setConversationError('')
    setNotice('')
    setDeadlineBusy(true)
    try {
      await proposeCommitmentDueDate(commitment.id, proposedDate.toISOString())
      setDeadlineDraft('')
      setDeadlineDialogOpen(false)
      setNotice('Proposta de prazo enviada para aprovação dos demais participantes.')
      await refreshConversation(true)
      await onRefresh()
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setDeadlineBusy(false)
    }
  }

  async function answerDeadlineProposal(proposal: CommitmentDeadlineProposal, accept: boolean) {
    setConversationError('')
    setNotice('')
    setDeadlineBusy(true)
    try {
      await respondToCommitmentDueDateProposal(proposal.id, accept)
      setNotice(accept ? 'Aprovação registrada.' : 'Proposta rejeitada; o prazo atual foi mantido.')
      await refreshConversation(true)
      await onRefresh()
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setDeadlineBusy(false)
    }
  }

  function startEditingDeadlineProposal(proposal: CommitmentDeadlineProposal) {
    setDeadlineEditDraft(localDateTimeValue(proposal.proposed_due_at))
    setDeadlineEditId(proposal.id)
    setDeadlineDialogOpen(true)
  }

  function closeDeadlineDialog() {
    setDeadlineDialogOpen(false)
    setDeadlineEditId(null)
    setDeadlineEditDraft('')
  }

  async function editDeadlineProposal(event: FormEvent<HTMLFormElement>, proposal: CommitmentDeadlineProposal) {
    event.preventDefault()
    const proposedDate = new Date(deadlineEditDraft)
    if (!deadlineEditDraft || Number.isNaN(proposedDate.getTime()) || proposedDate.getTime() <= Date.now()) {
      setConversationError('Escolha uma data e horário futuros.')
      return
    }
    setConversationError('')
    setNotice('')
    setDeadlineBusy(true)
    try {
      await updateCommitmentDueDateProposal(proposal.id, proposedDate.toISOString())
      setDeadlineEditId(null)
      setDeadlineEditDraft('')
      setDeadlineDialogOpen(false)
      setNotice('Proposta editada. As aprovações anteriores foram reiniciadas.')
      await refreshConversation(true)
      await onRefresh()
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setDeadlineBusy(false)
    }
  }

  async function withdrawDeadlineProposal(proposal: CommitmentDeadlineProposal) {
    setConversationError('')
    setNotice('')
    setDeadlineBusy(true)
    try {
      await cancelCommitmentDueDateProposal(proposal.id)
      setNotice('Proposta retirada. Você pode criar uma nova.')
      await refreshConversation(true)
      await onRefresh()
    } catch (caught) {
      setConversationError(friendlyError(caught))
    } finally {
      setDeadlineBusy(false)
    }
  }

  const pendingDeadlineProposal = deadlineProposals.find((proposal) => proposal.status === 'pending')
  const activeParticipant = myParticipant?.access_status === 'active'
  const hasOtherActiveParticipant = participants.some((participant) =>
    participant.access_status === 'active'
    && participant.user_id !== null
    && participant.user_id !== currentUserId,
  )

  useEffect(() => {
    if (isAccessInvite) {
      setJoinInviteDialogOpen(true)
      return
    }
    if (!activeParticipant || isClosed || myParticipant?.push_enabled || (myParticipant?.reminder_minutes.length ?? 0) > 0) return
    const promptKey = `rede.commitment-notification-prompt.${currentUserId}.${commitment.id}`
    try {
      if (window.localStorage.getItem(promptKey) === 'handled') return
    } catch {
      setConversationError('Não foi possível verificar as preferências salvas neste aparelho.')
      return
    }
    setNotificationDialogOpen(true)
  }, [
    activeParticipant,
    commitment.id,
    currentUserId,
    isAccessInvite,
    isClosed,
    myParticipant?.push_enabled,
    myParticipant?.reminder_minutes,
  ])

  function markNotificationPreferencesHandled() {
    const promptKey = `rede.commitment-notification-prompt.${currentUserId}.${commitment.id}`
    try {
      window.localStorage.setItem(promptKey, 'handled')
    } catch {
      setConversationError('Não foi possível salvar esta preferência neste aparelho.')
    }
  }

  function dismissNotificationPreferences() {
    markNotificationPreferencesHandled()
    setNotificationDialogOpen(false)
  }

  function deadlineProposalCard(proposal: CommitmentDeadlineProposal) {
    const voterIds = new Set(participants
      .filter((participant): participant is CommitmentParticipant & { user_id: string } =>
        participant.access_status === 'active'
        && participant.user_id !== null
        && (proposal.proposed_by === null || participant.user_id !== proposal.proposed_by))
      .map((participant) => participant.user_id))
    const acceptedCount = proposal.responses.filter((response) =>
      response.decision === 'accepted' && response.user_id !== null && voterIds.has(response.user_id),
    ).length
    const voterCount = voterIds.size
    const acceptedVoterIds = new Set(proposal.responses
      .filter((response) => response.decision === 'accepted' && response.user_id !== null && voterIds.has(response.user_id))
      .map((response) => response.user_id))
    const pendingVoterNames = participants
      .filter((participant) => participant.user_id !== null
        && voterIds.has(participant.user_id)
        && !acceptedVoterIds.has(participant.user_id))
      .map((participant) => participant.user_id === currentUserId ? 'Você' : participant.display_name)
    const myResponse = proposal.responses.find((response) => response.user_id === currentUserId)
    const canRespond = proposal.status === 'pending'
      && !isClosed
      && activeParticipant
      && proposal.proposed_by !== currentUserId
      && !myResponse
    const canWithdraw = proposal.status === 'pending'
      && !isClosed
      && (isCreator || proposal.proposed_by === currentUserId)
    const statusText = proposal.status === 'pending'
      ? `${acceptedCount} de ${voterCount} aprovações · aguardando os demais`
      : proposal.status === 'accepted'
        ? 'Aprovada por todos; prazo atualizado'
        : proposal.status === 'rejected'
          ? 'Rejeitada; prazo atual mantido'
          : 'Retirada; prazo atual mantido'

    return (
      <article className="deadline-proposal-card" key={`deadline-${proposal.id}`}>
        <h3>Proposta de prazo · {memberName(proposal.proposed_by)}</h3>
        <p>Prazo atual: {displayDate(proposal.current_due_at)}</p>
        <p>Novo prazo proposto: <strong>{displayDate(proposal.proposed_due_at)}</strong></p>
        <p>{statusText}</p>
        {proposal.status === 'pending' && pendingVoterNames.length > 0 && (
          <p>Aguardando aprovação: {pendingVoterNames.join(', ')}</p>
        )}
        {myResponse && proposal.status === 'pending' && (
          <p>Você {myResponse.decision === 'accepted' ? 'aprovou' : 'rejeitou'} esta proposta.</p>
        )}
        {canRespond && (
          <div className="deadline-proposal-actions">
            <button className="button button-primary" type="button" disabled={deadlineBusy || !navigator.onLine} onClick={() => void answerDeadlineProposal(proposal, true)}>
              Aprovar prazo
            </button>
            <button className="button button-quiet" type="button" disabled={deadlineBusy || !navigator.onLine} onClick={() => void answerDeadlineProposal(proposal, false)}>
              Rejeitar
            </button>
          </div>
        )}
        {canWithdraw && (
          <div className="deadline-proposal-actions">
            <button className="button button-secondary" type="button" disabled={deadlineBusy || !navigator.onLine} onClick={() => startEditingDeadlineProposal(proposal)}>
              Editar proposta
            </button>
            <button className="button button-quiet" type="button" disabled={deadlineBusy || !navigator.onLine} onClick={() => void withdrawDeadlineProposal(proposal)}>
              Retirar proposta
            </button>
          </div>
        )}
        <span className="chat-message-meta">{displayTimestamp(proposal.updated_at)}</span>
      </article>
    )
  }

  async function runAction(action: ConversationAction) {
    setConversationError('')
    if (action === 'confirm') {
      await onAction(action, { pushEnabled, reminderMinutes })
    } else {
      await onAction(action)
    }
    await refreshConversation(true)
  }

  async function resolveJoinInvite(accept: boolean) {
    setConversationError('')
    setNotice('')
    setSending(true)
    try {
      if (accept) {
        await respondToCommitmentInviteWithPreferences(commitment.id, pushEnabled, reminderMinutes)
        markNotificationPreferencesHandled()
        setJoinInviteDialogOpen(false)
      } else {
        await respondToCommitmentInvite(commitment.id, false)
      }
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
      </div>

      {!isAccessInvite && !isClosed && activeParticipant && (
        <div className="conversation-quick-actions">
          <button className="button button-quiet" type="button" onClick={() => setNotificationDialogOpen(true)}>
            Notificações
          </button>
          {hasOtherActiveParticipant && !pendingDeadlineProposal && (
            <button className="button button-quiet" type="button" onClick={() => setDeadlineDialogOpen(true)}>
              Propor prazo
            </button>
          )}
        </div>
      )}

      <details className="group-participants" aria-label="Participantes do combinado">
        <summary>Participantes ({visibleParticipants.length})</summary>
        <div className="group-participants-content">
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
      </details>

      <div
        ref={timelineRef}
        className="conversation-timeline"
        aria-label="Mensagens e atualizações"
        onScroll={(event) => {
          const timelineElement = event.currentTarget
          shouldStickToBottomRef.current = timelineElement.scrollHeight
            - timelineElement.scrollTop
            - timelineElement.clientHeight < 80
        }}
      >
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
            <button className="button button-secondary" type="button" onClick={() => setJoinInviteDialogOpen(true)}>Configurar e responder</button>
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
            <MessageReceiptDetails
              message={entry.item}
              currentUserId={currentUserId}
              memberNames={memberNames}
            />
          </article>
        ) : entry.kind === 'event' ? (
          <p className="status-event" key={`event-${entry.item.id}`}>
            {memberName(entry.item.actor_id)} mudou o status de{' '}
            <strong>{statusLabels[entry.item.from_status]}</strong> para{' '}
            <strong>{statusLabels[entry.item.to_status]}</strong>
            <time dateTime={entry.item.created_at}>{displayTimestamp(entry.item.created_at)}</time>
          </p>
        ) : entry.kind === 'participant-event' ? (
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
        ) : deadlineProposalCard(entry.item))}
        {!isAccessInvite && loading && timeline.length === 0 && <p className="empty-copy">Carregando conversa…</p>}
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
          <details className="conversation-more-options">
            <summary>Mais opções</summary>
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
          </details>
        )}

        {isClosed ? (
          <p className="conversation-closed">Este combinado foi finalizado. A conversa continua disponível para consulta.</p>
        ) : isAccessInvite ? (
          <p className="conversation-closed">Aceite o convite para participar da conversa.</p>
        ) : (
          <form className="message-composer" onSubmit={(event) => void sendMessage(event)}>
            <label className="visually-hidden" htmlFor="conversation-message">Escreva uma mensagem (até 500 caracteres)</label>
            <textarea
              ref={composerRef}
              id="conversation-message"
              value={draft}
              onChange={(event) => setDraft(event.currentTarget.value)}
              maxLength={500}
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

      <AppDialog
        open={notificationDialogOpen}
        title="Notificações deste combinado"
        onClose={dismissNotificationPreferences}
        closeDisabled={notificationSaving}
      >
        <p className="app-dialog-copy">Escolha se deseja receber notificações sobre mensagens, atualizações e propostas deste combinado.</p>
        <CommitmentNotificationPreferences
          enabled={pushEnabled}
          reminderMinutes={reminderMinutes}
          onEnabledChange={setPushEnabled}
          onReminderMinutesChange={setReminderMinutes}
          disabled={notificationSaving}
        />
        {conversationError && <p className="message message-error" role="alert">{conversationError}</p>}
        <div className="app-dialog-actions">
          <button className="button button-quiet" type="button" onClick={dismissNotificationPreferences} disabled={notificationSaving}>Agora não</button>
          <button className="button button-primary" type="button" onClick={() => void saveNotificationPreferences()} disabled={notificationSaving || !navigator.onLine}>
            {notificationSaving ? 'Salvando…' : 'Salvar preferências'}
          </button>
        </div>
      </AppDialog>

      <AppDialog
        open={joinInviteDialogOpen && isAccessInvite}
        title="Entrar neste combinado?"
        onClose={() => setJoinInviteDialogOpen(false)}
        closeDisabled={sending}
      >
        <p className="app-dialog-copy">Ao aceitar, você poderá participar e ver as mensagens anteriores. Escolha também quais notificações deseja receber.</p>
        <CommitmentNotificationPreferences
          enabled={pushEnabled}
          reminderMinutes={reminderMinutes}
          onEnabledChange={setPushEnabled}
          onReminderMinutesChange={setReminderMinutes}
          disabled={sending}
        />
        {conversationError && <p className="message message-error" role="alert">{conversationError}</p>}
        <div className="app-dialog-actions">
          <button className="button button-quiet" type="button" onClick={() => void resolveJoinInvite(false)} disabled={sending || !navigator.onLine}>
            Recusar convite
          </button>
          <button className="button button-primary" type="button" onClick={() => void resolveJoinInvite(true)} disabled={sending || !navigator.onLine}>
            {sending ? 'Salvando…' : 'Aceitar e ver conversa'}
          </button>
        </div>
      </AppDialog>

      <AppDialog
        open={deadlineDialogOpen}
        title={deadlineEditId ? 'Editar proposta de prazo' : 'Propor alteração de prazo'}
        onClose={closeDeadlineDialog}
        closeDisabled={deadlineBusy}
      >
        <p className="app-dialog-copy">
          {deadlineEditId
            ? 'Editar reinicia todas as aprovações. O prazo só muda depois da aprovação unânime dos demais participantes ativos.'
            : 'A alteração só vale depois da aprovação de todos os demais participantes ativos.'}
        </p>
        <form className="deadline-proposal-form" onSubmit={(event) => {
          if (!deadlineEditId) {
            void createDeadlineProposal(event)
            return
          }
          const proposal = deadlineProposals.find((item) => item.id === deadlineEditId)
          if (!proposal) {
            event.preventDefault()
            setConversationError('Esta proposta não está mais disponível. Atualize a conversa.')
            return
          }
          void editDeadlineProposal(event, proposal)
        }}>
          <label htmlFor="conversation-proposed-deadline">Novo prazo
            <input
              id="conversation-proposed-deadline"
              type="datetime-local"
              value={deadlineEditId ? deadlineEditDraft : deadlineDraft}
              onChange={(event) => deadlineEditId
                ? setDeadlineEditDraft(event.currentTarget.value)
                : setDeadlineDraft(event.currentTarget.value)}
              required
            />
          </label>
          {conversationError && <p className="message message-error" role="alert">{conversationError}</p>}
          <div className="app-dialog-actions">
            <button className="button button-quiet" type="button" onClick={closeDeadlineDialog} disabled={deadlineBusy}>Cancelar</button>
            <button className="button button-primary" type="submit" disabled={deadlineBusy || !navigator.onLine || !(deadlineEditId ? deadlineEditDraft : deadlineDraft)}>
              {deadlineBusy ? 'Enviando…' : deadlineEditId ? 'Salvar proposta' : 'Enviar proposta'}
            </button>
          </div>
        </form>
      </AppDialog>
    </section>
  )
}
