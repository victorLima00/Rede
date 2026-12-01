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
  loadCalendarCommitments: vi.fn(),
  loadCommitmentById: vi.fn(),
  loadCommitmentConversation: vi.fn(),
  markCommitmentMessagesDelivered: vi.fn(),
  markCommitmentMessagesRead: vi.fn(),
  sendCommitmentMessage: vi.fn(),
  createCommitment: vi.fn(),
  requestContactByEmail: vi.fn(),
  respondToContactRequest: vi.fn(),
  createContactInvite: vi.fn(),
  acceptContactInvite: vi.fn(),
  addCommitmentParticipants: vi.fn(),
  respondToCommitmentInvite: vi.fn(),
  respondToCommitmentInviteWithPreferences: vi.fn(),
  respondToCommitmentWithPreferences: vi.fn(),
  saveCommitmentNotificationPreferences: vi.fn(),
  proposeCommitmentDueDate: vi.fn(),
  updateCommitmentDueDateProposal: vi.fn(),
  respondToCommitmentDueDateProposal: vi.fn(),
  cancelCommitmentDueDateProposal: vi.fn(),
  searchCommitments: vi.fn(),
  saveMyProfile: vi.fn(),
  deleteMyAccount: vi.fn(),
  savePushSubscription: vi.fn(),
  removePushSubscription: vi.fn(),
  changeMyPassword: vi.fn(),
  touchMyPresence: vi.fn(),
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
  loadCalendarCommitments: mocks.loadCalendarCommitments,
  loadCommitmentById: mocks.loadCommitmentById,
  loadCommitmentConversation: mocks.loadCommitmentConversation,
  markCommitmentMessagesDelivered: mocks.markCommitmentMessagesDelivered,
  markCommitmentMessagesRead: mocks.markCommitmentMessagesRead,
  sendCommitmentMessage: mocks.sendCommitmentMessage,
  createCommitment: mocks.createCommitment,
  requestContactByEmail: mocks.requestContactByEmail,
  respondToContactRequest: mocks.respondToContactRequest,
  createContactInvite: mocks.createContactInvite,
  acceptContactInvite: mocks.acceptContactInvite,
  addCommitmentParticipants: mocks.addCommitmentParticipants,
  respondToCommitmentInvite: mocks.respondToCommitmentInvite,
  respondToCommitmentInviteWithPreferences: mocks.respondToCommitmentInviteWithPreferences,
  respondToCommitmentWithPreferences: mocks.respondToCommitmentWithPreferences,
  saveCommitmentNotificationPreferences: mocks.saveCommitmentNotificationPreferences,
  proposeCommitmentDueDate: mocks.proposeCommitmentDueDate,
  updateCommitmentDueDateProposal: mocks.updateCommitmentDueDateProposal,
  respondToCommitmentDueDateProposal: mocks.respondToCommitmentDueDateProposal,
  cancelCommitmentDueDateProposal: mocks.cancelCommitmentDueDateProposal,
  searchCommitments: mocks.searchCommitments,
  saveMyProfile: mocks.saveMyProfile,
  deleteMyAccount: mocks.deleteMyAccount,
  savePushSubscription: mocks.savePushSubscription,
  removePushSubscription: mocks.removePushSubscription,
  changeMyPassword: mocks.changeMyPassword,
  touchMyPresence: mocks.touchMyPresence,
  acceptInvite: vi.fn(),
  createInvite: vi.fn(),
  createSpace: vi.fn(),
  manageCommitment: vi.fn(),
  respondToCommitment: vi.fn(),
}))

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [false, vi.fn()], updateServiceWorker: vi.fn() }),
}))

const signedInSession = {
  user: {
    id: 'user-test-1',
    email: 'person@example.invalid',
  },
  access_token: 'test-token',
  refresh_token: 'test-refresh',
  token_type: 'bearer',
  expires_in: 3600,
}

describe('App feedback and authentication states', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    mocks.auth.getSession.mockResolvedValue({ data: { session: null } })
    mocks.auth.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    })

    mocks.realtimeChannel.on.mockReturnValue(mocks.realtimeChannel)
    mocks.realtimeChannel.subscribe.mockReturnValue(mocks.realtimeChannel)
    mocks.auth.signInWithPassword.mockResolvedValue({ error: null })
    mocks.auth.signOut.mockResolvedValue({ error: null })
    mocks.loadDashboard.mockResolvedValue({ space: null, contacts: [], contactRequests: [], commitments: [], latestMessages: [] })
    mocks.loadCalendarCommitments.mockResolvedValue([])
    mocks.loadCommitmentConversation.mockResolvedValue({ messages: [], events: [], participantEvents: [] })
    mocks.markCommitmentMessagesDelivered.mockResolvedValue(undefined)
    mocks.markCommitmentMessagesRead.mockResolvedValue(undefined)
    mocks.sendCommitmentMessage.mockResolvedValue(undefined)
    mocks.createCommitment.mockResolvedValue('commitment-created')
    mocks.requestContactByEmail.mockResolvedValue({
      userId: 'user-test-2',
      displayName: 'Pessoa B',
      status: 'pending',
    })
    mocks.respondToContactRequest.mockResolvedValue(undefined)
    mocks.createContactInvite.mockResolvedValue('a'.repeat(64))
    mocks.acceptContactInvite.mockResolvedValue(undefined)
    mocks.addCommitmentParticipants.mockResolvedValue(undefined)
    mocks.respondToCommitmentInvite.mockResolvedValue(undefined)
    mocks.respondToCommitmentInviteWithPreferences.mockResolvedValue(undefined)
    mocks.respondToCommitmentWithPreferences.mockResolvedValue(undefined)
    mocks.saveCommitmentNotificationPreferences.mockResolvedValue(undefined)
    mocks.proposeCommitmentDueDate.mockResolvedValue('proposal-test')
    mocks.updateCommitmentDueDateProposal.mockResolvedValue(undefined)
    mocks.respondToCommitmentDueDateProposal.mockResolvedValue(undefined)
    mocks.cancelCommitmentDueDateProposal.mockResolvedValue(undefined)
    mocks.searchCommitments.mockResolvedValue([])
    mocks.saveMyProfile.mockResolvedValue(undefined)
    mocks.deleteMyAccount.mockResolvedValue(undefined)
    mocks.savePushSubscription.mockResolvedValue(undefined)
    mocks.removePushSubscription.mockResolvedValue(undefined)
    mocks.changeMyPassword.mockResolvedValue(undefined)
    mocks.touchMyPresence.mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
  })

  it('updates profile details and changes the password from the profile screen', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    mocks.loadDashboard.mockResolvedValue({
      space: {
        id: 'space-test',
        name: 'Meu espaço',
        created_by: 'user-test-1',
        members: [{ user_id: 'user-test-1', display_name: 'Pessoa A', joined_at: '' }],
      },
      profile: { display_name: 'Pessoa A', description: 'Descrição atual' },
      contacts: [],
      contactRequests: [],
      commitments: [],
      latestMessages: [],
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Perfil' }))
    expect(await screen.findByText('Status: Online')).toBeVisible()
    expect(screen.getByLabelText('E-mail')).toHaveValue('person@example.invalid')
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('readonly')

    fireEvent.change(screen.getByLabelText('Nome do perfil'), { target: { value: '  Pessoa Editada  ' } })
    fireEvent.change(screen.getByLabelText('Descrição'), { target: { value: '  Nova descrição  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar perfil' }))
    await waitFor(() => {
      expect(mocks.saveMyProfile).toHaveBeenCalledWith('Pessoa Editada', 'Nova descrição')
    })
    expect(await screen.findByText('Perfil atualizado.')).toBeVisible()

    fireEvent.change(screen.getByLabelText('Senha atual'), { target: { value: 'current-password' } })
    fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'new-password-123' } })
    fireEvent.change(screen.getByLabelText('Confirme a nova senha'), { target: { value: 'new-password-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar senha' }))
    await waitFor(() => {
      expect(mocks.changeMyPassword).toHaveBeenCalledWith('current-password', 'new-password-123')
    })
    expect(await screen.findByText('Senha atualizada.')).toBeVisible()

    fireEvent.change(screen.getByLabelText('Senha atual'), { target: { value: 'same-password' } })
    fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'same-password' } })
    fireEvent.change(screen.getByLabelText('Confirme a nova senha'), { target: { value: 'same-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar senha' }))
    expect(await screen.findByText('Escolha uma senha diferente da atual.')).toBeVisible()
    expect(mocks.changeMyPassword).toHaveBeenCalledTimes(1)
  })

  it('keeps phone registration temporarily disabled', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    mocks.loadDashboard.mockResolvedValue({
      space: {
        id: 'space-test',
        name: 'Meu espaço',
        created_by: 'user-test-1',
        members: [{ user_id: 'user-test-1', display_name: 'Pessoa A', joined_at: '' }],
      },
      profile: { display_name: 'Pessoa A', description: '' },
      contacts: [],
      contactRequests: [],
      commitments: [],
      latestMessages: [],
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Perfil' }))
    expect(await screen.findByRole('heading', { name: 'Número de celular' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Indisponível temporariamente' })).toBeDisabled()
    expect(screen.queryByLabelText('Celular')).not.toBeInTheDocument()
  })

  it('requires password and typed confirmation before deleting the account', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    mocks.loadDashboard.mockResolvedValue({
      space: {
        id: 'space-test',
        name: 'Meu espaço',
        created_by: 'user-test-1',
        members: [{ user_id: 'user-test-1', display_name: 'Pessoa A', joined_at: '' }],
      },
      profile: { display_name: 'Pessoa A', description: '' },
      contacts: [],
      contactRequests: [],
      commitments: [],
      latestMessages: [],
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Perfil' }))
    const deleteButton = await screen.findByRole('button', { name: 'Excluir minha conta' })
    expect(deleteButton).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Senha atual', { selector: '#account-deletion-password' }), {
      target: { value: 'current-password' },
    })
    fireEvent.change(screen.getByLabelText('Digite EXCLUIR para confirmar'), {
      target: { value: 'EXCLUI' },
    })
    expect(deleteButton).toBeDisabled()
    expect(mocks.deleteMyAccount).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Digite EXCLUIR para confirmar'), {
      target: { value: 'EXCLUIR' },
    })
    fireEvent.click(deleteButton)

    await waitFor(() => {
      expect(mocks.deleteMyAccount).toHaveBeenCalledWith('current-password')
      expect(mocks.auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
    })
  })

  it('switches between the five primary pages from the bottom navigation', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    render(<App />)

    const commitmentsButton = await screen.findByRole('button', { name: 'Combinados' })
    expect(commitmentsButton).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('navigation', { name: 'Navegação principal' }).querySelectorAll('button')).toHaveLength(5)

    fireEvent.click(screen.getByRole('button', { name: 'Contatos' }))
    expect(screen.getByRole('heading', { name: 'Contatos' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Contatos' })).toHaveAttribute('aria-current', 'page')

    fireEvent.click(screen.getByRole('button', { name: 'Histórico' }))
    expect(screen.getByRole('heading', { name: 'Histórico', level: 1 })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Histórico' })).toHaveAttribute('aria-current', 'page')

    fireEvent.click(screen.getByRole('button', { name: 'Calendário' }))
    expect(screen.getByRole('heading', { name: 'Calendário', level: 1 })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Calendário' })).toHaveAttribute('aria-current', 'page')
  })

  it('opens a scheduled commitment from the calendar', async () => {
    const commitment = {
      id: '30000000-0000-4000-8000-000000000001',
      space_id: 'space-test',
      creator_id: 'user-test-1',
      recipient_id: 'user-test-2',
      body: 'Levar a chave',
      due_at: new Date().toISOString(),
      status: 'pending' as const,
      last_action_by: 'user-test-1',
      last_action_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      participants: [],
    }
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    mocks.loadDashboard.mockResolvedValue({
      space: {
        id: 'space-test',
        name: 'Meu espaço',
        created_by: 'user-test-1',
        members: [{ user_id: 'user-test-1', display_name: 'Pessoa A', joined_at: '' }],
      },
      profile: { display_name: 'Pessoa A', description: '' },
      contacts: [],
      contactRequests: [],
      commitments: [],
      latestMessages: [],
    })
    mocks.loadCalendarCommitments.mockResolvedValue([commitment])
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Calendário' }))
    expect(await screen.findByRole('heading', { name: 'Calendário' })).toBeVisible()
    expect(mocks.loadCalendarCommitments).toHaveBeenCalledWith('user-test-1')
    fireEvent.click(await screen.findByRole('button', { name: /Levar a chave/ }))
    expect(await screen.findByLabelText('Conversa: Levar a chave')).toBeVisible()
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

  it('sends an exact-email contact request and refreshes the dashboard', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    mocks.loadDashboard.mockResolvedValue({
      space: {
        id: 'space-test',
        name: 'Meu espaço',
        created_by: 'user-test-1',
        members: [{ user_id: 'user-test-1', display_name: 'Pessoa A', joined_at: '' }],
      },
      contacts: [],
      contactRequests: [],
      commitments: [],
      latestMessages: [],
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Contatos' }))
    fireEvent.change(await screen.findByLabelText('Adicionar contato pelo e-mail'), {
      target: { value: 'friend@example.invalid' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar pedido' }))

    await waitFor(() => {
      expect(mocks.requestContactByEmail).toHaveBeenCalledWith('friend@example.invalid')
    })
    expect(await screen.findByText('Pedido enviado para Pessoa B.')).toBeVisible()
  })

  it('creates a group commitment for the selected contacts', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    const space = {
      id: 'space-test',
      name: 'Meu espaço',
      created_by: 'user-test-1',
      members: [
        { user_id: 'user-test-1', display_name: 'Pessoa A', joined_at: '' },
        { user_id: 'user-test-2', display_name: 'Pessoa B', joined_at: '2026-12-01T10:00:00Z' },
        { user_id: 'user-test-3', display_name: 'Pessoa C', joined_at: '2026-12-01T10:01:00Z' },
      ],
    }
    mocks.loadDashboard.mockResolvedValue({
      space,
      contacts: [
        { user_id: 'user-test-2', display_name: 'Pessoa B', description: '', is_online: false, created_at: '2026-12-01T10:00:00Z' },
        { user_id: 'user-test-3', display_name: 'Pessoa C', description: '', is_online: true, created_at: '2026-12-01T10:01:00Z' },
      ],
      contactRequests: [],
      commitments: [],
      latestMessages: [],
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Novo combinado' }))
    fireEvent.change(screen.getByLabelText('O que você precisa combinar?'), {
      target: { value: 'Organizar o almoço' },
    })
    fireEvent.click(screen.getByLabelText('Pessoa B'))
    fireEvent.click(screen.getByLabelText('Pessoa C'))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    fireEvent.click(screen.getByLabelText('Receber notificações push deste combinado'))
    fireEvent.click(screen.getByLabelText('15 minutos antes'))
    fireEvent.click(screen.getByRole('button', { name: 'Criar combinado' }))

    await waitFor(() => {
      expect(mocks.createCommitment).toHaveBeenCalledWith(
        'space-test',
        ['user-test-2', 'user-test-3'],
        'Organizar o almoço',
        null,
        true,
        [15],
      )
    })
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
        participants: [{
          id: 'participant-test',
          commitment_id: 'commitment-test',
          user_id: 'user-test-1',
          role: 'creator',
          access_status: 'active',
          response_status: 'confirmed',
          added_by: null,
          added_at: '2026-12-01T10:00:00Z',
          joined_at: '2026-12-01T10:00:00Z',
          display_name: 'Pessoa A',
          push_enabled: false,
          reminder_minutes: [],
        }, {
          id: 'participant-test-2',
          commitment_id: 'commitment-test',
          user_id: 'user-test-2',
          role: 'recipient',
          access_status: 'active',
          response_status: 'confirmed',
          added_by: 'user-test-1',
          added_at: '2026-12-01T10:00:00Z',
          joined_at: '2026-12-01T10:01:00Z',
          display_name: 'Pessoa B',
          push_enabled: true,
          reminder_minutes: [],
        }, {
          id: 'participant-test-3',
          commitment_id: 'commitment-test',
          user_id: 'user-test-3',
          role: 'recipient',
          access_status: 'active',
          response_status: 'confirmed',
          added_by: 'user-test-1',
          added_at: '2026-12-01T10:00:00Z',
          joined_at: '2026-12-01T10:01:00Z',
          display_name: 'Pessoa C',
          push_enabled: true,
          reminder_minutes: [],
        }],
      }],
      latestMessages: [],
    })
    mocks.loadCommitmentConversation.mockResolvedValue({
      messages: [{
        id: 'message-test',
        commitment_id: 'commitment-test',
        sender_id: 'user-test-1',
        body: 'Mensagem de grupo',
        created_at: '2026-12-01T10:03:00Z',
        receipts: [
          {
            recipient_id: 'user-test-2',
            delivered_at: '2026-12-01T10:04:00Z',
            read_at: '2026-12-01T10:05:00Z',
          },
          {
            recipient_id: 'user-test-3',
            delivered_at: null,
            read_at: null,
          },
        ],
      }],
      events: [{
        id: 'event-test',
        commitment_id: 'commitment-test',
        from_status: 'pending',
        to_status: 'confirmed',
        actor_id: 'user-test-2',
        created_at: '2026-12-01T10:05:00Z',
      }],
      deadlineProposals: [],
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Abrir conversa: Você consegue receber a encomenda?' }))
    expect(await screen.findByText('COMBINADO')).toBeVisible()
    expect(await screen.findByText(/mudou o status de/)).toBeVisible()
    const receiptSummary = await screen.findByLabelText('Status da mensagem: Entregue 1/2 · Visualizada 1/2')
    expect(receiptSummary).toBeVisible()
    fireEvent.click(receiptSummary)
    expect(screen.getByText('Pessoa B · Visualizada')).toBeVisible()
    expect(screen.getByText('Pessoa C · Enviada')).toBeVisible()
    await waitFor(() => {
      expect(mocks.markCommitmentMessagesDelivered).toHaveBeenCalledWith('commitment-test')
      expect(mocks.markCommitmentMessagesRead).toHaveBeenCalledWith('commitment-test')
    })
    expect(await screen.findByRole('dialog', { name: 'Notificações deste combinado' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Agora não' }))
    const composer = screen.getByLabelText('Escreva uma mensagem (até 500 caracteres)')
    fireEvent.change(composer, {
      target: { value: 'Sim, posso receber.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))

    await waitFor(() => {
      expect(mocks.sendCommitmentMessage).toHaveBeenCalledWith('commitment-test', 'Sim, posso receber.')
    })
    await waitFor(() => expect(composer).toHaveFocus())

    fireEvent.click(screen.getByRole('button', { name: 'Propor prazo' }))
    expect(screen.getByRole('dialog', { name: 'Propor alteração de prazo' })).toBeVisible()
    const newDue = '2099-12-01T12:00'
    fireEvent.change(screen.getByLabelText('Novo prazo'), { target: { value: newDue } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar proposta' }))
    await waitFor(() => {
      expect(mocks.proposeCommitmentDueDate).toHaveBeenCalledWith(
        'commitment-test',
        new Date(newDue).toISOString(),
      )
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

  it('keeps cancelled commitments out of the active inbox even when a participant is pending', async () => {
    mocks.auth.getSession.mockResolvedValue({ data: { session: signedInSession } })
    mocks.loadDashboard.mockResolvedValue({
      space: {
        id: 'space-test',
        name: 'Nosso espaço',
        created_by: 'user-test-2',
        members: [
          { user_id: 'user-test-1', display_name: 'Pessoa A', joined_at: '2026-12-01T10:00:00Z' },
          { user_id: 'user-test-2', display_name: 'Rachel Cáceres', joined_at: '2026-12-01T10:01:00Z' },
        ],
      },
      commitments: [{
        id: 'commitment-cancelled-pending',
        space_id: 'space-test',
        creator_id: 'user-test-2',
        recipient_id: 'user-test-1',
        body: 'Combinado cancelado',
        due_at: null,
        status: 'cancelled',
        last_action_by: 'user-test-2',
        last_action_at: '2026-12-01T11:50:00Z',
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T11:50:00Z',
        participants: [{
          commitment_id: 'commitment-cancelled-pending',
          user_id: 'user-test-1',
          role: 'recipient',
          access_status: 'active',
          response_status: 'pending',
          added_by: 'user-test-2',
          added_at: '2026-12-01T10:00:00Z',
          joined_at: '2026-12-01T10:00:00Z',
          display_name: 'Pessoa A',
        }],
      }],
      latestMessages: [],
    })
    render(<App />)

    await screen.findByRole('heading', { name: 'Combinados em andamento' })
    expect(screen.queryByRole('heading', { name: /Precisa da sua resposta/ })).not.toBeInTheDocument()
    expect(screen.getByText('Seus novos combinados e conversas aparecerão aqui.')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: /Histórico/ }))
    expect(await screen.findByRole('button', { name: 'Abrir conversa: Combinado cancelado' })).toBeVisible()
  })

  it('searches commitments and filters history results to completed commitments', async () => {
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
    const completedCommitment = {
      ...commitment,
      id: 'commitment-search-completed',
      body: 'Combinado já finalizado',
      status: 'completed' as const,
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
    mocks.searchCommitments.mockResolvedValue([
      { ...commitment, latestMessage: null, matchedMessage: null },
      { ...completedCommitment, latestMessage: null, matchedMessage: null },
    ])
    render(<App />)

    expect(screen.queryByRole('searchbox', { name: 'Pessoa participante' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Filtros' }))
    expect(screen.getByLabelText('Pessoa participante')).toBeVisible()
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
    fireEvent.click(screen.getByRole('button', { name: 'Histórico' }))
    expect(await screen.findByRole('heading', { name: 'Resultados do histórico' })).toBeVisible()
    expect(screen.getByLabelText('Buscar no combinado ou nas mensagens')).toHaveValue('encomenda')
    expect(screen.getByRole('button', { name: 'Filtros (3)' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Abrir conversa: Combinado já finalizado' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Abrir conversa: Você consegue receber a encomenda?' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Filtros (3)' }))
    expect(screen.queryByRole('searchbox', { name: 'Pessoa participante' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Filtros (3)' }))
    expect(screen.getByLabelText('Pessoa participante')).toHaveValue('Pessoa B')
  })
})
