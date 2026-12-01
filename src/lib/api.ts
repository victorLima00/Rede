import { supabase } from './supabase'
import type { Commitment, Space, SpaceMember } from './domain'

function client() {
  if (!supabase) throw new Error('Supabase não está configurado.')
  return supabase
}

export async function loadDashboard(userId: string): Promise<{ space: Space | null; commitments: Commitment[] }> {
  const db = client()
  const { data: membership, error: membershipError } = await db
    .from('space_members')
    .select('space_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (membershipError) throw membershipError
  if (!membership) return { space: null, commitments: [] }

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
  return {
    space: { ...spaceRow, members } as Space,
    commitments: (commitments ?? []) as Commitment[],
  }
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
): Promise<void> {
  const { error } = await client().rpc('create_commitment', {
    p_space_id: spaceId,
    p_recipient_id: recipientId,
    p_body: body,
    p_due_at: dueAt,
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
