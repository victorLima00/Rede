import { supabase } from './supabase'
import type {
  Commitment,
  CommitmentMessage,
  CommitmentSearchResult,
  CommitmentStatusEvent,
  Space,
  SpaceMember,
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

export async function loadDashboard(userId: string): Promise<{
  space: Space | null
  commitments: Commitment[]
  latestMessages: CommitmentMessage[]
}> {
  const db = client()
  const { data: membership, error: membershipError } = await db
    .from('space_members')
    .select('space_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (membershipError) throw membershipError
  if (!membership) return { space: null, commitments: [], latestMessages: [] }

  const { data: spaceRow, error: spaceError } = await db
    .from('spaces')
    .select('id,name,created_by')
    .eq('id', membership.space_id)
    .single()
  if (spaceError) throw spaceError

  const { data: memberships, error: membersError } = await db
    .from('space_members')
    .select('user_id,joined_at')
    .eq('space_id', membership.space_id)
    .order('joined_at', { ascending: true })
  if (membersError) throw membersError

  const memberIds = (memberships ?? []).map((member) => member.user_id)
  const { data: profiles, error: profilesError } = await db
    .from('profiles')
    .select('user_id,display_name')
    .in('user_id', memberIds)
  if (profilesError) throw profilesError

  const profileById = new Map((profiles ?? []).map((profile) => [profile.user_id, profile.display_name]))
  const members: SpaceMember[] = (memberships ?? []).map((member) => ({
    user_id: member.user_id,
    joined_at: member.joined_at,
    display_name: profileById.get(member.user_id) || 'Pessoa',
  }))

  const { data: commitments, error: commitmentsError } = await db
    .from('commitments')
    .select('id,space_id,creator_id,recipient_id,body,due_at,status,last_action_by,last_action_at,created_at,updated_at')
    .eq('space_id', membership.space_id)
    .order('updated_at', { ascending: false })
    .limit(100)
  if (commitmentsError) throw commitmentsError
  const commitmentIds = (commitments ?? []).map((commitment) => commitment.id)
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
    commitments: (commitments ?? []) as Commitment[],
    latestMessages,
  }
}

export async function loadCommitmentConversation(commitmentId: string): Promise<{
  messages: CommitmentMessage[]
  events: CommitmentStatusEvent[]
}> {
  const db = client()
  const [messagesResult, eventsResult] = await Promise.all([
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
  ])
  if (messagesResult.error) throw messagesResult.error
  if (eventsResult.error) throw eventsResult.error
  return {
    messages: (messagesResult.data ?? []) as CommitmentMessage[],
    events: (eventsResult.data ?? []) as CommitmentStatusEvent[],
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

  return ((data ?? []) as CommitmentSearchRow[]).map((row) => {
    const makeMessage = (
      id: string | null,
      body: string | null,
      senderId: string | null,
      createdAt: string | null,
    ): CommitmentMessage | null => {
      if (!id || !body || !senderId || !createdAt) return null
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
    }
  })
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

export async function acceptInvite(token: string): Promise<void> {
  const { error } = await client().rpc('accept_space_invite', { p_token: token })
  if (error) throw error
}

export async function createCommitment(
  spaceId: string,
  recipientId: string,
  body: string,
  dueAt: string | null,
): Promise<string> {
  const { data, error } = await client().rpc('create_commitment', {
    p_space_id: spaceId,
    p_recipient_id: recipientId,
    p_body: body,
    p_due_at: dueAt,
  })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('O servidor não retornou o combinado criado.')
  return data
}

export async function sendCommitmentMessage(commitmentId: string, body: string): Promise<void> {
  const { error } = await client().rpc('send_commitment_message', {
    p_commitment_id: commitmentId,
    p_body: body,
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

export async function manageCommitment(id: string, action: 'cancel' | 'complete'): Promise<void> {
  const { error } = await client().rpc('manage_commitment', {
    p_commitment_id: id,
    p_action: action,
  })
  if (error) throw error
}
