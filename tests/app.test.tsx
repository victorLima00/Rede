import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../src/App'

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
  loadDashboard: vi.fn(),
}))

vi.mock('../src/lib/supabase', () => ({
  supabaseConfigured: true,
  supabase: { auth: mocks.auth },
  friendlyError: (error: unknown) => {
    const message = error instanceof Error ? error.message.toLowerCase() : ''
    return message.includes('invalid login') ? 'E-mail ou senha inválidos.' : 'Sem conexão. Confira a internet e tente novamente.'
  },
}))

vi.mock('../src/lib/api', () => ({
  loadDashboard: mocks.loadDashboard,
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
    mocks.auth.signInWithPassword.mockResolvedValue({ error: null })
    mocks.loadDashboard.mockResolvedValue({ space: null, commitments: [] })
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
})
