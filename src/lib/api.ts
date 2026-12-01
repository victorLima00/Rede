import { supabase } from './supabase'
import type {
  Commitment,
  CommitmentDeadlineProposal,
  CommitmentMessage,
  CommitmentMessageReceipt,
  CommitmentParticipant,
  CommitmentParticipantEvent,
  CommitmentSearchResult,
  CommitmentStatusEvent,
  Contact,
  ContactRequest,
  ReminderMinutes,
  Space,
  SpaceMember,
  UserProfile,
} from './domain'

interface CommitmentSearchRow extends Commitment {
  latest_message_id: string | null
  latest_message_body: string | null
  latest_message_sender_id: string | null
  latest_message_created_at: string | null
  matched_message_id: string | null
  matched_message_body: string | null
  matched_message_sender_id: string | null
  matched_message_created_at: string | null
}

function client() {
  if (!supabase) throw new Error('Supabase não está configurado.')
  return supabase
}

async function loadParticipants(commitmentIds: string[]): Promise<Map<string, CommitmentParticipant[]>> {
  if (commitmentIds.length === 0) return new Map()
  const db = client()
  const { data, error } = await db
    .from('commitment_participants')
    .select('id,commitment_id,user_id,role,access_status,response_status,added_by,added_at,joined_at,push_enabled,reminder_minutes')
    .in('commitment_id', commitmentIds)
    .order('added_at', { ascending: true })
  if (error) throw error

  const rows = data ?? []
  const userIds = [...new Set(rows
    .map((participant) => participant.user_id)
    .filter((userId): userId is string => userId !== null))]
  const { data: profiles, error: profilesError } = userIds.length
    ? await db.from('profiles').select('user_id,display_name').in('user_id', userIds)
    : { data: [], error: null }
  if (profilesError) throw profilesError

  const names = new Map((profiles ?? []).map((profile) => [profile.user_id, profile.display_name]))
  const result = new Map<string, CommitmentParticipant[]>()
  for (const row of rows) {
    const participants = result.get(row.commitment_id) ?? []
    participants.push({
      id: row.id,
      commitment_id: row.commitment_id,
      user_id: row.user_id,
      role: row.role,
      access_status: row.access_status,
      response_status: row.response_status,
      added_by: row.added_by,
      added_at: row.added_at,
      joined_at: row.joined_at,
      display_name: row.user_id ? names.get(row.user_id) ?? 'Pessoa' : 'Conta excluída',
      push_enabled: row.push_enabled,
      reminder_minutes: row.reminder_minutes as ReminderMinutes[],
    })
    result.set(row.commitment_id, participants)
  }
  return result
}

export async function loadDashboard(userId: string): Promise<{
  space: Space | null
  profile: UserProfile
  contacts: Contact[]
  contactRequests: ContactRequest[]
  commitments: Commitment[]
  latestMessages: CommitmentMessage[]
}> {
  const db = client()
  const { data: homeSpaceId, error: homeSpaceError } = await db.rpc('ensure_home_space')
  if (homeSpaceError) throw homeSpaceError
  if (typeof homeSpaceId !== 'string') throw new Error('O servidor não retornou o espaço pessoal.')

  const { data: spaceRow, error: spaceError } = await db
    .from('spaces')
    .select('id,name,created_by')
    .eq('id', homeSpaceId)
    .single()
  if (spaceError) throw spaceError

  const { data: relationships, error: relationshipsError } = await db
    .from('contacts')
    .select('user_low,user_high,requested_by,status,created_at,responded_at')
    .order('created_at', { ascending: false })
  if (relationshipsError) throw relationshipsError

  const otherIds = [...new Set((relationships ?? []).map((relationship) =>
    relationship.user_low === userId ? relationship.user_high : relationship.user_low,
  ))]
  const profileIds = [...new Set([userId, ...otherIds])]
  const { data: profiles, error: profilesError } = profileIds.length
    ? await db.from('profiles').select('user_id,display_name').in('user_id', profileIds)
    : { data: [], error: null }
  if (profilesError) throw profilesError
  const profileById = new Map((profiles ?? []).map((profile) => [profile.user_id, profile.display_name]))
  const [detailsResult, presenceResult] = await Promise.all([
    db.from('profile_details').select('user_id,description').in('user_id', profileIds),
    db.rpc('get_contact_presence', { p_user_ids: profileIds }),
  ])
  if (detailsResult.error) throw detailsResult.error
  if (presenceResult.error) throw presenceResult.error
  const descriptions = new Map((detailsResult.data ?? []).map((detail) => [detail.user_id, detail.description]))
  const presenceRows: { user_id: string; is_online: boolean }[] = presenceResult.data ?? []
  const onlineUserIds = new Set(presenceRows
    .filter((presence) => presence.is_online)
    .map((presence) => presence.user_id))
  const contacts: Contact[] = (relationships ?? [])
    .filter((relationship) => relationship.status === 'accepted')
    .map((relationship) => {
      const contactId = relationship.user_low === userId ? relationship.user_high : relationship.user_low
      return {
        user_id: contactId,
        display_name: profileById.get(contactId) ?? 'Pessoa',
        description: descriptions.get(contactId) ?? '',
        is_online: onlineUserIds.has(contactId),
        created_at: relationship.responded_at ?? relationship.created_at,
      }
    })
  const contactRequests: ContactRequest[] = (relationships ?? [])
    .filter((relationship) => relationship.status === 'pending')
    .map((relationship) => {
      const contactId = relationship.user_low === userId ? relationship.user_high : relationship.user_low
      return {
        user_id: contactId,
        display_name: profileById.get(contactId) ?? 'Pessoa',
        direction: relationship.requested_by === userId ? 'outgoing' : 'incoming',
        created_at: relationship.created_at,
      }
    })
  const members: SpaceMember[] = [
    { user_id: userId, joined_at: '', display_name: profileById.get(userId) ?? 'Você' },
    ...contacts.map((contact) => ({
      user_id: contact.user_id,
      joined_at: contact.created_at,
      display_name: contact.display_name,
    })),
  ]

  const { data: ownParticipantRows, error: participantError } = await db
    .from('commitment_participants')
    .select('commitment_id')
    .eq('user_id', userId)
    .neq('access_status', 'declined')
  if (participantError) throw participantError
  const visibleCommitmentIds = [...new Set((ownParticipantRows ?? []).map((row) => row.commitment_id))]

  const { data: commitments, error: commitmentsError } = visibleCommitmentIds.length
    ? await db
    .from('commitments')
    .select('id,space_id,creator_id,recipient_id,body,due_at,status,last_action_by,last_action_at,created_at,updated_at')
    .in('id', visibleCommitmentIds)
    .order('updated_at', { ascending: false })
    .limit(100)
    : { data: [], error: null }
  if (commitmentsError) throw commitmentsError
  const commitmentIds = (commitments ?? []).map((commitment) => commitment.id)
  const participantsByCommitment = await loadParticipants(commitmentIds)
  let latestMessages: CommitmentMessage[] = []
  if (commitmentIds.length > 0) {
    const { data, error: messagesError } = await db.rpc('latest_commitment_messages', {
      p_commitment_ids: commitmentIds,
    })
    if (messagesError) throw messagesError
    latestMessages = (data ?? []) as CommitmentMessage[]
  }
  return {
    space: { ...spaceRow, members } as Space,
    profile: {
      display_name: profileById.get(userId) ?? 'Pessoa',
      description: descriptions.get(userId) ?? '',
    },
    contacts,
    contactRequests,
    commitments: (commitments ?? []).map((commitment) => ({
      ...commitment,
      participants: participantsByCommitment.get(commitment.id) ?? [],
    })) as Commitment[],
    latestMessages,
  }
}

export async function loadCalendarCommitments(userId: string): Promise<Commitment[]> {
  const db = client()
  const { data: participantRows, error: participantError } = await db
    .from('commitment_participants')
    .select('commitment_id')
    .eq('user_id', userId)
    .eq('access_status', 'active')
    .limit(1000)
  if (participantError) throw participantError
  const commitmentIds = [...new Set((participantRows ?? []).map((row) => row.commitment_id))]
  if (commitmentIds.length === 0) return []

  const { data, error } = await db
    .from('commitments')
    .select('id,space_id,creator_id,recipient_id,body,due_at,status,last_action_by,last_action_at,created_at,updated_at')
    .in('id', commitmentIds)
    .not('due_at', 'is', null)
    .in('status', ['pending', 'confirmed'])
    .order('due_at', { ascending: true })
    .limit(1000)
  if (error) throw error

  const participantsByCommitment = await loadParticipants((data ?? []).map((commitment) => commitment.id))
  return (data ?? []).map((commitment) => ({
    ...commitment,
    participants: participantsByCommitment.get(commitment.id) ?? [],
  })) as Commitment[]
}

export async function loadCommitmentById(commitmentId: string): Promise<Commitment> {
  const { data, error } = await client()
    .from('commitments')
    .select('id,space_id,creator_id,recipient_id,body,due_at,status,last_action_by,last_action_at,created_at,updated_at')
    .eq('id', commitmentId)
    .single()
  if (error) throw error

  const participantsByCommitment = await loadParticipants([commitmentId])
  return {
    ...data,
    participants: participantsByCommitment.get(commitmentId) ?? [],
  } as Commitment
}

export async function saveMyProfile(displayName: string, description: string): Promise<void> {
  const { error } = await client().rpc('save_my_profile', {
    p_display_name: displayName,
    p_description: description,
  })
  if (error) throw error
}

export async function savePushSubscription(subscription: {
  endpoint: string
  p256dh: string
  auth: string
}): Promise<void> {
  const db = client()
  const { data: userData, error: userError } = await db.auth.getUser()
  if (userError) throw userError
  if (!userData.user) throw new Error('Sua sessão expirou. Entre novamente para ativar notificações.')
  const { error } = await db.from('push_subscriptions').upsert({
    user_id: userData.user.id,
    endpoint: subscription.endpoint,
    p256dh: subscription.p256dh,
    auth: subscription.auth,
  }, { onConflict: 'endpoint' })
  if (error) throw error
}

export async function removePushSubscription(endpoint: string): Promise<void> {
  const { error } = await client()
    .from('push_subscriptions')
    .delete()
    .eq('endpoint', endpoint)
  if (error) throw error
}

export async function touchMyPresence(): Promise<void> {
  const { error } = await client().rpc('touch_my_presence')
  if (error) throw error
}

export async function changeMyPassword(currentPassword: string, newPassword: string): Promise<void> {
  const db = client()
  const { data, error: userError } = await db.auth.getUser()
  if (userError) throw userError
  if (!data.user.email) throw new Error('A conta não possui um e-mail para confirmar a senha atual.')

  const { error: signInError } = await db.auth.signInWithPassword({
    email: data.user.email,
    password: currentPassword,
  })
  if (signInError?.code === 'invalid_credentials') throw new Error('current_password_invalid')
  if (signInError) throw signInError

  const { error: updateError } = await db.auth.updateUser({ password: newPassword })
  if (updateError) throw updateError
}

export async function deleteMyAccount(password: string): Promise<void> {
  const { error } = await client().functions.invoke('delete-account', {
    body: { password },
  })
  if (!error) return

  const context = 'context' in error ? error.context : null
  if (context instanceof Response) {
    let responseBody: unknown
    try {
      responseBody = await context.clone().json()
    } catch {
      throw error
    }
    if (
      typeof responseBody === 'object'
      && responseBody !== null
      && 'code' in responseBody
      && responseBody.code === 'current_password_invalid'
    ) {
      throw new Error('current_password_invalid')
    }
  }
  throw error
}

export async function loadCommitmentConversation(commitmentId: string): Promise<{
  messages: CommitmentMessage[]
  events: CommitmentStatusEvent[]
  participantEvents: CommitmentParticipantEvent[]
  deadlineProposals: CommitmentDeadlineProposal[]
}> {
  const db = client()
  const [messagesResult, eventsResult, participantEventsResult, proposalsResult] = await Promise.all([
    db
      .from('commitment_messages')
      .select('id,commitment_id,sender_id,body,created_at')
      .eq('commitment_id', commitmentId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
    db
      .from('commitment_status_events')
      .select('id,commitment_id,from_status,to_status,actor_id,created_at')
      .eq('commitment_id', commitmentId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
    db
      .from('commitment_participant_events')
      .select('id,commitment_id,actor_id,subject_id,event_type,created_at')
      .eq('commitment_id', commitmentId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
    db
      .from('commitment_due_date_proposals')
      .select('id,commitment_id,proposed_by,current_due_at,proposed_due_at,status,created_at,updated_at,resolved_at')
      .eq('commitment_id', commitmentId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
  ])
  if (messagesResult.error) throw messagesResult.error
  if (eventsResult.error) throw eventsResult.error
  if (participantEventsResult.error) throw participantEventsResult.error
  if (proposalsResult.error) throw proposalsResult.error
  const messageIds = (messagesResult.data ?? []).map((message) => message.id)
  const receiptsResult = messageIds.length
    ? await db
      .from('commitment_message_receipts')
      .select('message_id,recipient_id,delivered_at,read_at')
      .in('message_id', messageIds)
    : { data: [], error: null }
  if (receiptsResult.error) throw receiptsResult.error
  const receiptsByMessage = new Map<string, CommitmentMessageReceipt[]>()
  for (const receipt of receiptsResult.data ?? []) {
    const receipts = receiptsByMessage.get(receipt.message_id) ?? []
    receipts.push({
      recipient_id: receipt.recipient_id,
      delivered_at: receipt.delivered_at,
      read_at: receipt.read_at,
    })
    receiptsByMessage.set(receipt.message_id, receipts)
  }
  const proposalIds = (proposalsResult.data ?? []).map((proposal) => proposal.id)
  const responsesResult = proposalIds.length
    ? await db
      .from('commitment_due_date_proposal_responses')
      .select('id,proposal_id,user_id,decision,created_at')
      .in('proposal_id', proposalIds)
      .order('created_at', { ascending: true })
    : { data: [], error: null }
  if (responsesResult.error) throw responsesResult.error
  const responsesByProposal = new Map<string, CommitmentDeadlineProposal['responses']>()
  for (const response of (responsesResult.data ?? []) as CommitmentDeadlineProposal['responses']) {
    const responses = responsesByProposal.get(response.proposal_id) ?? []
    responses.push(response)
    responsesByProposal.set(response.proposal_id, responses)
  }
  return {
    messages: (messagesResult.data ?? []).map((message) => ({
      ...message,
      receipts: receiptsByMessage.get(message.id) ?? [],
    })) as CommitmentMessage[],
    events: (eventsResult.data ?? []) as CommitmentStatusEvent[],
    participantEvents: (participantEventsResult.data ?? []) as CommitmentParticipantEvent[],
    deadlineProposals: (proposalsResult.data ?? []).map((proposal) => ({
      ...proposal,
      responses: responsesByProposal.get(proposal.id) ?? [],
    })) as CommitmentDeadlineProposal[],
  }
}

export async function searchCommitments(filters: {
  query: string | null
  personId: string | null
  createdFrom: string | null
  createdBefore: string | null
}): Promise<CommitmentSearchResult[]> {
  const { data, error } = await client().rpc('search_commitments', {
    p_query: filters.query,
    p_person_id: filters.personId,
    p_created_from: filters.createdFrom,
    p_created_before: filters.createdBefore,
  })
  if (error) throw error

  const rows = (data ?? []) as CommitmentSearchRow[]
  const participantsByCommitment = await loadParticipants(rows.map((row) => row.id))
  return rows.map((row) => {
    const makeMessage = (
      id: string | null,
      body: string | null,
      senderId: string | null,
      createdAt: string | null,
    ): CommitmentMessage | null => {
      if (!id || !body || !createdAt) return null
      return {
        id,
        commitment_id: row.id,
        sender_id: senderId,
        body,
        created_at: createdAt,
      }
    }

    return {
      id: row.id,
      space_id: row.space_id,
      creator_id: row.creator_id,
      recipient_id: row.recipient_id,
      body: row.body,
      due_at: row.due_at,
      status: row.status,
      last_action_by: row.last_action_by,
      last_action_at: row.last_action_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
      latestMessage: makeMessage(
        row.latest_message_id,
        row.latest_message_body,
        row.latest_message_sender_id,
        row.latest_message_created_at,
      ),
      matchedMessage: makeMessage(
        row.matched_message_id,
        row.matched_message_body,
        row.matched_message_sender_id,
        row.matched_message_created_at,
      ),
      participants: participantsByCommitment.get(row.id) ?? [],
    }
  })
}

export async function requestContactByEmail(email: string): Promise<{
  userId: string
  displayName: string
  status: string
}> {
  const { data, error } = await client().rpc('request_contact_by_email', { p_email: email })
  if (error) throw error
  const result = (data ?? [])[0]
  if (!result) throw new Error('Não encontramos uma conta com esse e-mail.')
  return { userId: result.user_id, displayName: result.display_name, status: result.request_status }
}

export async function respondToContactRequest(userId: string, accept: boolean): Promise<void> {
  const { error } = await client().rpc('respond_to_contact_request', {
    p_contact_user_id: userId,
    p_accept: accept,
  })
  if (error) throw error
}

export async function createSpace(name: string): Promise<void> {
  const { error } = await client().rpc('create_space', { p_name: name })
  if (error) throw error
}

export async function createInvite(): Promise<string> {
  const { data, error } = await client().rpc('create_space_invite')
  if (error) throw error
  if (typeof data !== 'string' || !/^[0-9a-f]{64}$/.test(data)) {
    throw new Error('O servidor retornou um convite inválido.')
  }
  return data
}

export async function createContactInvite(): Promise<string> {
  const { data, error } = await client().rpc('create_contact_invite')
  if (error) throw error
  if (typeof data !== 'string' || !/^[0-9a-f]{64}$/.test(data)) {
    throw new Error('O servidor retornou um convite de contato inválido.')
  }
  return data
}

export async function acceptContactInvite(token: string): Promise<void> {
  const { error } = await client().rpc('accept_contact_invite', { p_token: token })
  if (error) throw error
}

export async function acceptInvite(token: string): Promise<void> {
  const { error } = await client().rpc('accept_space_invite', { p_token: token })
  if (error) throw error
}

export async function createCommitment(
  spaceId: string,
  recipientIds: string[],
  body: string,
  dueAt: string | null,
  pushEnabled = false,
  reminderMinutes: ReminderMinutes[] = [],
): Promise<string> {
  const { data, error } = await client().rpc('create_group_commitment_with_preferences', {
    p_space_id: spaceId,
    p_recipient_ids: recipientIds,
    p_body: body,
    p_due_at: dueAt,
    p_push_enabled: pushEnabled,
    p_reminder_minutes: reminderMinutes,
  })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('O servidor não retornou o combinado criado.')
  return data
}

export async function addCommitmentParticipants(commitmentId: string, userIds: string[]): Promise<void> {
  const { error } = await client().rpc('add_commitment_participants', {
    p_commitment_id: commitmentId,
    p_user_ids: userIds,
  })
  if (error) throw error
}

export async function respondToCommitmentInvite(commitmentId: string, accept: boolean): Promise<void> {
  const { error } = await client().rpc('respond_to_commitment_invite', {
    p_commitment_id: commitmentId,
    p_accept: accept,
  })
  if (error) throw error
}

export async function respondToCommitmentInviteWithPreferences(
  commitmentId: string,
  pushEnabled: boolean,
  reminderMinutes: ReminderMinutes[],
): Promise<void> {
  const { error } = await client().rpc('respond_to_commitment_invite_with_preferences', {
    p_commitment_id: commitmentId,
    p_accept: true,
    p_push_enabled: pushEnabled,
    p_reminder_minutes: reminderMinutes,
  })
  if (error) throw error
}

export async function saveCommitmentNotificationPreferences(
  commitmentId: string,
  pushEnabled: boolean,
  reminderMinutes: ReminderMinutes[],
): Promise<void> {
  const { error } = await client().rpc('set_commitment_notification_preferences', {
    p_commitment_id: commitmentId,
    p_push_enabled: pushEnabled,
    p_reminder_minutes: reminderMinutes,
  })
  if (error) throw error
}

export async function sendCommitmentMessage(commitmentId: string, body: string): Promise<void> {
  const { error } = await client().rpc('send_commitment_message', {
    p_commitment_id: commitmentId,
    p_body: body,
  })
  if (error) throw error
}

export async function markCommitmentMessagesDelivered(commitmentId: string): Promise<void> {
  const { error } = await client().rpc('mark_commitment_messages_delivered', {
    p_commitment_id: commitmentId,
  })
  if (error) throw error
}

export async function markCommitmentMessagesRead(commitmentId: string): Promise<void> {
  const { error } = await client().rpc('mark_commitment_messages_read', {
    p_commitment_id: commitmentId,
  })
  if (error) throw error
}

export async function respondToCommitment(id: string, action: 'confirm' | 'decline'): Promise<void> {
  const { error } = await client().rpc('respond_to_commitment', {
    p_commitment_id: id,
    p_action: action,
  })
  if (error) throw error
}

export async function respondToCommitmentWithPreferences(
  id: string,
  pushEnabled: boolean,
  reminderMinutes: ReminderMinutes[],
): Promise<void> {
  const { error } = await client().rpc('respond_to_commitment_with_preferences', {
    p_commitment_id: id,
    p_action: 'confirm',
    p_push_enabled: pushEnabled,
    p_reminder_minutes: reminderMinutes,
  })
  if (error) throw error
}

export async function proposeCommitmentDueDate(commitmentId: string, proposedDueAt: string): Promise<string> {
  const { data, error } = await client().rpc('propose_commitment_due_date', {
    p_commitment_id: commitmentId,
    p_proposed_due_at: proposedDueAt,
  })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('O servidor não retornou a proposta de prazo.')
  return data
}

export async function updateCommitmentDueDateProposal(proposalId: string, proposedDueAt: string): Promise<void> {
  const { error } = await client().rpc('update_commitment_due_date_proposal', {
    p_proposal_id: proposalId,
    p_proposed_due_at: proposedDueAt,
  })
  if (error) throw error
}

export async function respondToCommitmentDueDateProposal(proposalId: string, accept: boolean): Promise<void> {
  const { error } = await client().rpc('respond_to_commitment_due_date_proposal', {
    p_proposal_id: proposalId,
    p_accept: accept,
  })
  if (error) throw error
}

export async function cancelCommitmentDueDateProposal(proposalId: string): Promise<void> {
  const { error } = await client().rpc('cancel_commitment_due_date_proposal', {
    p_proposal_id: proposalId,
  })
  if (error) throw error
}

export async function manageCommitment(id: string, action: 'cancel' | 'complete'): Promise<void> {
  const { error } = await client().rpc('manage_commitment', {
    p_commitment_id: id,
    p_action: action,
  })
  if (error) throw error
}
