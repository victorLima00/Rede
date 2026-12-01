import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../src/App'
import { localDateBoundary } from '../src/lib/domain'

const mocks = vi.hoisted(() => ({
  auth: {
    getSession: vi.fn(),
    onAuthStateChange: vi.fn(),
    signInWithPassword: vi.fn(),
    signUp: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    updateUser: vi.fn(),
    signOut: vi.fn(),
  },
  realtimeChannel: {
    on: vi.fn(),
    subscribe: vi.fn(),
  },
  loadDashboard: vi.fn(),
  loadCommitmentConversation: vi.fn(),
  sendCommitmentMessage: vi.fn(),
  searchCommitments: vi.fn(),
}))

vi.mock('../src/lib/supabase', () => ({
  supabaseConfigured: true,
  supabase: {
    auth: mocks.auth,
    channel: vi.fn(() => mocks.realtimeChannel),
    removeChannel: vi.fn(),
  },
  friendlyError: (error: unknown) => {
    const message = error instanceof Error ? error.message.toLowerCase() : ''
    return message.includes('invalid login') ? 'E-mail ou senha inválidos.' : 'Sem conexão. Confira a internet e tente novamente.'
  },
}))

vi.mock('../src/lib/api', () => ({
  loadDashboard: mocks.loadDashboard,
  loadCommitmentConversation: mocks.loadCommitmentConversation,
  sendCommitmentMessage: mocks.sendCommitmentMessage,
  searchCommitments: mocks.searchCommitments,
  acceptInvite: vi.fn(),
  createCommitment: vi.fn(),
  createInvite: vi.fn(),
  createSpace: vi.fn(),
  manageCommitment: vi.fn(),
  respondToCommitment: vi.fn(),
}))

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [false, vi.fn()], updateServiceWorker: vi.fn() }),
}))

const signedInSession = {
  user: { id: 'user-test-1', email: 'person@example.invalid' },
  access_token: 'test-token',
  refresh_token: 'test-refresh',
  token_type: 'bearer',
  expires_in: 3600,
}

describe('App feedback and authentication states', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth.getSession.mockResolvedValue({ data: { session: null } })
    mocks.auth.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    })
    mocks.realtimeChannel.on.mockReturnValue(mocks.realtimeChannel)
    mocks.realtimeChannel.subscribe.mockReturnValue(mocks.realtimeChannel)
    mocks.auth.signInWithPassword.mockResolvedValue({ error: null })
    mocks.loadDashboard.mockResolvedValue({ space: null, commitments: [], latestMessages: [] })
    mocks.loadCommitmentConversation.mockResolvedValue({ messages: [], events: [] })
    mocks.sendCommitmentMessage.mockResolvedValue(undefined)
    mocks.searchCommitments.mockResolvedValue([])
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  })

  it('shows the signed-out screen and a generic sign-in error', async () => {
    render(<App />)
    await screen.findByRole('heading', { name: 'Entre na Rede' })
    mocks.auth.signInWithPassword.mockResolvedValue({ error: new Error('Invalid login credentials') })

    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'person@example.invalid' } })
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: 'not-a-real-password' } })
    fireEvent.click(screen.getByRole('button', { name: /^Entrar$/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent('E-mail ou senha inválidos.')
    expect(screen.queryByText(/person@example\.invalid.*cadastrado/i)).not.toBeInTheDocument()
  })

  it('shows the empty onboarding state only after a successful server response', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Seu espaço ainda não existe' })).toBeVisible()
    expect(mocks.loadDashboard).toHaveBeenCalledWith('user-test-1')
  })

  it('shows a network error and never presents failed data loading as a successful refresh', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    mocks.loadDashboard.mockRejectedValue(new Error('Failed to fetch'))
    render(<App />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Sem conexão. Confira a internet e tente novamente.')
    expect(screen.getByRole('status')).toHaveTextContent('Sem conexão. Os dados podem estar desatualizados.')
    expect(screen.queryByText(/Última atualização:/)).not.toBeInTheDocument()
  })

  it('renders the empty state rather than a false data error when the server confirms no space', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    mocks.loadDashboard.mockResolvedValue({ space: null, commitments: [] })
    render(<App />)

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Seu espaço ainda não existe' })).toBeVisible())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('opens a commitment conversation and sends a persisted message', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    mocks.loadDashboard.mockResolvedValue({
      space: {
        id: 'space-test',
        name: 'Nosso espaço',
        created_by: 'user-test-1',
        members: [
          { user_id: 'user-test-1', display_name: 'Pessoa A', joined_at: '2026-12-01T10:00:00Z' },
          { user_id: 'user-test-2', display_name: 'Pessoa B', joined_at: '2026-12-01T10:01:00Z' },
        ],
      },
      commitments: [{
        id: 'commitment-test',
        space_id: 'space-test',
        creator_id: 'user-test-1',
        recipient_id: 'user-test-2',
        body: 'Você consegue receber a encomenda?',
        due_at: null,
        status: 'confirmed',
        last_action_by: 'user-test-2',
        last_action_at: '2026-12-01T10:05:00Z',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T10:00:00Z',
      }],
      latestMessages: [],
    })
    mocks.loadCommitmentConversation.mockResolvedValue({
      messages: [],
      events: [{
        id: 'event-test',
        commitment_id: 'commitment-test',
        from_status: 'pending',
        to_status: 'confirmed',
        actor_id: 'user-test-2',
        created_at: '2026-12-01T10:05:00Z',
      }],
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Abrir conversa: Você consegue receber a encomenda?' }))
    expect(await screen.findByText('COMBINADO')).toBeVisible()
    expect(await screen.findByText(/mudou o status de/)).toBeVisible()
    fireEvent.change(screen.getByLabelText('Escreva uma mensagem (até 500 caracteres)'), {
      target: { value: 'Sim, posso receber.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))

    await waitFor(() => {
      expect(mocks.sendCommitmentMessage).toHaveBeenCalledWith('commitment-test', 'Sim, posso receber.')
    })
  })

  it('keeps the original commitment visible in history alongside its latest message', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    mocks.loadDashboard.mockResolvedValue({
      space: {
        id: 'space-test',
        name: 'Nosso espaço',
        created_by: 'user-test-1',
        members: [
          { user_id: 'user-test-1', display_name: 'Pessoa A', joined_at: '2026-12-01T10:00:00Z' },
          { user_id: 'user-test-2', display_name: 'Rachel Cáceres', joined_at: '2026-12-01T10:01:00Z' },
        ],
      },
      commitments: [{
        id: 'commitment-cancelled',
        space_id: 'space-test',
        creator_id: 'user-test-1',
        recipient_id: 'user-test-2',
        body: 'Buscar o pacote na portaria',
        due_at: null,
        status: 'cancelled',
        last_action_by: 'user-test-1',
        last_action_at: '2026-12-01T11:50:00Z',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T11:50:00Z',
      }],
      latestMessages: [{
        id: 'message-latest',
        commitment_id: 'commitment-cancelled',
        sender_id: 'user-test-2',
        body: 'Pode',
        created_at: '2026-12-01T11:49:00Z',
      }],
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: /Histórico \(1\)/ }))
    const preview = await screen.findByRole('button', { name: 'Abrir conversa: Buscar o pacote na portaria' })
    expect(preview).toHaveTextContent('Combinado: Buscar o pacote na portaria')
    expect(preview).toHaveTextContent('Rachel Cáceres: Pode')
  })

  it('searches commitment text and applies the selected participant and creation-date range', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    const commitment = {
      id: 'commitment-search',
      space_id: 'space-test',
      creator_id: 'user-test-1',
      recipient_id: 'user-test-2',
      body: 'Você consegue receber a encomenda?',
      due_at: null,
      status: 'pending' as const,
      last_action_by: 'user-test-1',
      last_action_at: '2026-12-01T10:00:00Z',
      created_at: '2026-12-01T10:00:00Z',
      updated_at: '2026-12-01T10:00:00Z',
    }
    mocks.loadDashboard.mockResolvedValue({
      space: {
        id: 'space-test',
        name: 'Nosso espaço',
        created_by: 'user-test-1',
        members: [
          { user_id: 'user-test-1', display_name: 'Pessoa A', joined_at: '2026-12-01T10:00:00Z' },
          { user_id: 'user-test-2', display_name: 'Pessoa B', joined_at: '2026-12-01T10:01:00Z' },
        ],
      },
      commitments: [commitment],
      latestMessages: [],
    })
    mocks.searchCommitments.mockResolvedValue([{
      ...commitment,
      latestMessage: null,
      matchedMessage: null,
    }])
    render(<App />)

    fireEvent.change(screen.getByLabelText('Buscar no combinado ou nas mensagens'), {
      target: { value: 'encomenda' },
    })
    fireEvent.change(screen.getByLabelText('Pessoa participante'), {
      target: { value: 'Pessoa B' },
    })
    fireEvent.change(screen.getByLabelText('Criado de'), {
      target: { value: '2026-12-01' },
    })
    fireEvent.change(screen.getByLabelText('Criado até'), {
      target: { value: '2026-12-02' },
    })

    await waitFor(() => {
      expect(mocks.searchCommitments).toHaveBeenLastCalledWith({
        query: 'encomenda',
        personId: 'user-test-2',
        createdFrom: localDateBoundary('2026-12-01'),
        createdBefore: localDateBoundary('2026-12-02', true),
      })
    }, { timeout: 3000 })
    expect(await screen.findByRole('heading', { name: 'Resultados da busca' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Abrir conversa: Você consegue receber a encomenda?' })).toBeVisible()
  })
})
