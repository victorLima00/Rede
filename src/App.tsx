import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import type { Session } from '@supabase/supabase-js'
import { CommitmentConversation } from './components/CommitmentConversation'
import {
  acceptInvite,
  createCommitment,
  createInvite,
  createSpace,
  loadDashboard,
  manageCommitment,
  respondToCommitment,
  searchCommitments,
} from './lib/api'
import {
  characterLength,
  displayDate,
  displayTimestamp,
  localDateBoundary,
  statusLabels,
  validateCommitment,
  type Commitment,
  type CommitmentMessage,
  type CommitmentSearchResult,
  type Space,
} from './lib/domain'
import { friendlyError, supabase, supabaseConfigured } from './lib/supabase'

type AuthMode = 'login' | 'signup' | 'reset'

function inviteFromUrl(): string | null {
  const fragment = window.location.hash.slice(1)
  const token = new URLSearchParams(fragment).get('convite')
  return token && /^[0-9a-f]{64}$/.test(token) ? token : null
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(!supabaseConfigured)
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [space, setSpace] = useState<Space | null>(null)
  const [commitments, setCommitments] = useState<Commitment[]>([])
  const [latestMessages, setLatestMessages] = useState<CommitmentMessage[]>([])
  const [searchText, setSearchText] = useState('')
  const [participantSearch, setParticipantSearch] = useState('')
  const [createdFrom, setCreatedFrom] = useState('')
  const [createdTo, setCreatedTo] = useState('')
  const [searchResults, setSearchResults] = useState<CommitmentSearchResult[] | null>(null)
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [loadingData, setLoadingData] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const [inviteToken, setInviteToken] = useState<string | null>(inviteFromUrl)
  const [inviteUrl, setInviteUrl] = useState('')
  const [inviteBusy, setInviteBusy] = useState(false)
  const [actionBusy, setActionBusy] = useState<string | null>(null)
  const [showCreateSpace, setShowCreateSpace] = useState(false)
  const [showCommitmentForm, setShowCommitmentForm] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [openCommitmentId, setOpenCommitmentId] = useState<string | null>(null)
  const [dashboardRealtimeConnected, setDashboardRealtimeConnected] = useState(false)
  const [conversationRefreshKey, setConversationRefreshKey] = useState(0)
  const refreshInFlight = useRef(false)
  const searchRequestRef = useRef(0)
  const userId = session?.user.id
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({ immediate: true })

  useEffect(() => {
    if (!supabase) {
      return
    }
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) setError('Não foi possível verificar sua sessão. Atualize a página.')
      setSession(data.session)
      setAuthReady(true)
    }).catch(() => {
      setError('Não foi possível verificar sua sessão. Confira a conexão e atualize a página.')
      setAuthReady(true)
    })
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession)
      if (event === 'PASSWORD_RECOVERY') setRecoveryMode(true)
      if (!nextSession) {
        setSpace(null)
        setCommitments([])
        setLatestMessages([])
        setSearchText('')
        setParticipantSearch('')
        setCreatedFrom('')
        setCreatedTo('')
        setSearchResults(null)
        setLastUpdated(null)
        setOpenCommitmentId(null)
      }
    })
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  const refresh = useCallback(async (quiet = false): Promise<boolean> => {
    if (!userId || refreshInFlight.current) return false
    refreshInFlight.current = true
    if (!quiet) setLoadingData(true)
    try {
      const data = await loadDashboard(userId)
      setSpace(data.space)
      setCommitments(data.commitments)
      setLatestMessages(data.latestMessages ?? [])
      setLastUpdated(new Date())
      setError('')
      return true
    } catch (caught) {
      setError(friendlyError(caught))
      return false
    } finally {
      refreshInFlight.current = false
      setLoadingData(false)
    }
  }, [userId])
  const refreshQuietly = useCallback(async () => {
    await refresh(true)
  }, [refresh])

  useEffect(() => {
    if (!userId) return
    const initialLoad = window.setTimeout(() => void refresh(), 0)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh(true)
    }, 30_000)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
      window.clearTimeout(initialLoad)
    }
  }, [userId, refresh])

  useEffect(() => {
    const db = supabase
    if (!db || !userId || !space?.id) return
    const removeChannel = db.removeChannel.bind(db)
    const channel = db
      .channel(`space-inbox-${space.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'commitments',
        filter: `space_id=eq.${space.id}`,
      }, () => {
        void refreshQuietly()
        setConversationRefreshKey((key) => key + 1)
      })
      .subscribe((status) => {
        setDashboardRealtimeConnected(status === 'SUBSCRIBED')
      })

    return () => {
      setDashboardRealtimeConnected(false)
      void removeChannel(channel)
    }
  }, [space?.id, userId, refreshQuietly])

  const memberNames = useMemo(
    () => new Map((space?.members ?? []).map((member) => [member.user_id, member.display_name])),
    [space?.members],
  )
  const participantOptions = useMemo(() => {
    const participantIds = new Set(commitments.flatMap((item) => [item.creator_id, item.recipient_id]))
    return (space?.members ?? []).filter((member) => participantIds.has(member.user_id))
  }, [commitments, space?.members])
  const selectedPersonId = participantOptions.find(
    (member) => member.display_name.toLocaleLowerCase('pt-BR') === participantSearch.trim().toLocaleLowerCase('pt-BR'),
  )?.user_id ?? null
  const trimmedSearchText = searchText.trim()
  const hasSearchFilters = Boolean(trimmedSearchText || selectedPersonId || createdFrom || createdTo)
  const createdDateRangeError = createdFrom && createdTo && createdFrom > createdTo
    ? 'A data inicial precisa ser anterior ou igual à data final.'
    : ''

  useEffect(() => {
    if (!space?.id || !hasSearchFilters) {
      setSearchResults(null)
      setSearchLoading(false)
      setSearchError('')
      return
    }
    if (createdDateRangeError) {
      setSearchResults([])
      setSearchLoading(false)
      setSearchError(createdDateRangeError)
      return
    }

    const requestId = ++searchRequestRef.current
    setSearchResults(null)
    setSearchLoading(true)
    setSearchError('')
    const timer = window.setTimeout(async () => {
      try {
        const results = await searchCommitments({
          query: trimmedSearchText || null,
          personId: selectedPersonId,
          createdFrom: localDateBoundary(createdFrom),
          createdBefore: localDateBoundary(createdTo, true),
        })
        if (searchRequestRef.current === requestId) setSearchResults(results)
      } catch (caught) {
        if (searchRequestRef.current === requestId) setSearchError(friendlyError(caught))
      } finally {
        if (searchRequestRef.current === requestId) setSearchLoading(false)
      }
    }, 250)

    return () => {
      window.clearTimeout(timer)
      if (searchRequestRef.current === requestId) searchRequestRef.current += 1
    }
  }, [
    conversationRefreshKey,
    createdDateRangeError,
    createdFrom,
    createdTo,
    hasSearchFilters,
    selectedPersonId,
    space?.id,
    trimmedSearchText,
  ])

  async function handleAuth(event: FormEvent<HTMLFormElement>, mode: AuthMode) {
    event.preventDefault()
    if (!supabase) return
    const formData = new FormData(event.currentTarget)
    const email = String(formData.get('email') ?? '').trim()
    const password = String(formData.get('password') ?? '')
    setError('')
    setNotice('')
    try {
      if (mode === 'signup') {
        const displayName = String(formData.get('displayName') ?? '').trim()
        if (!displayName || characterLength(displayName) > 50) {
          setError('Informe um nome de 1 a 50 caracteres.')
          return
        }
        if (password.length < 8) {
          setError('Use uma senha com pelo menos 8 caracteres.')
          return
        }
        const { data, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { display_name: displayName }, emailRedirectTo: window.location.origin },
        })
        if (signUpError) throw signUpError
        if (!data.session) {
          setNotice('Se o endereço puder receber mensagens, enviaremos um link para confirmar o cadastro. Confira sua caixa de entrada e o spam; depois, entre com sua conta.')
        } else {
          setNotice('Conta criada. Confira sua caixa de entrada para confirmar o e-mail.')
        }
      } else if (mode === 'reset') {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin,
        })
        if (resetError) throw resetError
        setNotice('Se a conta puder receber mensagens, enviaremos as instruções de recuperação.')
      } else {
        const { error: loginError } = await supabase.auth.signInWithPassword({ email, password })
        if (loginError) throw loginError
      }
    } catch (caught) {
      const message = friendlyError(caught)
      const signupGeneric = 'Não foi possível criar a conta. Confira os dados e tente novamente.'
      setError(mode === 'signup' && !message.startsWith('Muitas tentativas') && !message.startsWith('Sem conexão') ? signupGeneric : message)
    }
  }

  async function saveNewPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const formData = new FormData(event.currentTarget)
    const password = String(formData.get('newPassword') ?? '')
    if (password.length < 8) {
      setError('Use uma senha com pelo menos 8 caracteres.')
      return
    }
    setError('')
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password })
      if (updateError) throw updateError
      setRecoveryMode(false)
      setNotice('Senha atualizada.')
    } catch (caught) {
      setError(friendlyError(caught))
    }
  }

  async function signOut() {
    if (!supabase) return
    const { error: signOutError } = await supabase.auth.signOut()
    if (signOutError) setError(friendlyError(signOutError))
    else {
      setInviteToken(null)
      setInviteUrl('')
      setOpenCommitmentId(null)
    }
  }

  async function createNewSpace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    const name = String(formData.get('spaceName') ?? '').trim()
    if (!name || characterLength(name) > 40) {
      setError('O nome do espaço deve ter de 1 a 40 caracteres.')
      return
    }
    setError('')
    try {
      await createSpace(name)
      setShowCreateSpace(false)
      setNotice('Espaço criado. Convide a outra pessoa para começar.')
      await refresh()
    } catch (caught) {
      setError(friendlyError(caught))
    }
  }

  async function generateInvite() {
    setError('')
    setInviteBusy(true)
    try {
      const token = await createInvite()
      const url = `${window.location.origin}/#convite=${token}`
      setInviteUrl(url)
      setNotice('Convite válido por 48 horas. Envie o link somente à pessoa convidada.')
    } catch (caught) {
      setError(friendlyError(caught))
    } finally {
      setInviteBusy(false)
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setNotice('Link do convite copiado.')
    } catch {
      setError('Não foi possível copiar. Selecione e copie o link manualmente.')
    }
  }

  async function shareInvite() {
    if (!navigator.share) {
      await copyInvite()
      return
    }
    try {
      await navigator.share({ title: 'Convite para o espaço Rede', url: inviteUrl })
    } catch (caught) {
      if (caught instanceof Error && caught.name === 'AbortError') return
      setError('Não foi possível abrir o compartilhamento do aparelho.')
    }
  }

  async function acceptCurrentInvite() {
    if (!inviteToken) return
    setError('')
    setInviteBusy(true)
    try {
      await acceptInvite(inviteToken)
      setInviteToken(null)
      setInviteUrl('')
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      setNotice('Você entrou no espaço. Os combinados estarão disponíveis após atualizar.')
      await refresh()
    } catch (caught) {
      setError(friendlyError(caught))
    } finally {
      setInviteBusy(false)
    }
  }

  async function createNewCommitment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!space || !session) return
    const formData = new FormData(event.currentTarget)
    const body = String(formData.get('body') ?? '')
    const localDue = String(formData.get('dueAt') ?? '')
    const dueAt = localDue ? new Date(localDue).toISOString() : null
    const validation = validateCommitment(body, dueAt)
    if (validation) {
      setError(validation)
      return
    }
    const recipientId = String(formData.get('recipientId') ?? '')
    if (!recipientId || recipientId === session.user.id) {
      setError('Escolha a outra pessoa do espaço.')
      return
    }
    setError('')
    setActionBusy('create')
    try {
      const commitmentId = await createCommitment(space.id, recipientId, body, dueAt)
      setShowCommitmentForm(false)
      setNotice('Combinado enviado. A conversa está pronta.')
      if (await refresh()) setOpenCommitmentId(commitmentId)
    } catch (caught) {
      setError(friendlyError(caught))
    } finally {
      setActionBusy(null)
    }
  }

  async function commitmentAction(commitment: Commitment, action: 'confirm' | 'decline' | 'cancel' | 'complete') {
    setError('')
    setActionBusy(commitment.id)
    try {
      if (action === 'confirm' || action === 'decline') {
        await respondToCommitment(commitment.id, action)
      } else {
        await manageCommitment(commitment.id, action)
      }
      await refresh()
      setNotice('Combinado atualizado.')
    } catch (caught) {
      setError(friendlyError(caught))
    } finally {
      setActionBusy(null)
    }
  }

  if (!supabaseConfigured || !supabase) {
    return (
      <main className="setup-screen">
        <Brand />
        <section className="panel setup-panel">
          <h1>Conecte o projeto ao Supabase</h1>
          <p>Crie um arquivo <code>.env.local</code> com a URL e a chave publicável do projeto. Veja o passo a passo no README.</p>
        </section>
      </main>
    )
  }

  if (!authReady) return <LoadingScreen />

  if (recoveryMode) {
    return (
      <main className="auth-screen">
        <Brand />
        <section className="panel auth-panel">
          <h1>Defina uma nova senha</h1>
          <form onSubmit={saveNewPassword}>
            <label>Nova senha<input name="newPassword" type="password" autoComplete="new-password" minLength={8} required /></label>
            <button className="button button-primary" type="submit">Salvar senha</button>
          </form>
          <Messages error={error} notice={notice} />
        </section>
      </main>
    )
  }

  if (!session) {
    return (
      <AuthScreen
        inviteToken={inviteToken}
        error={error}
        notice={notice}
        onSubmit={handleAuth}
        onClearMessages={() => { setError(''); setNotice('') }}
      />
    )
  }

  const needsResponse = commitments.filter((item) => item.recipient_id === session.user.id && item.status === 'pending')
  const needsResponseIds = new Set(needsResponse.map((item) => item.id))
  const active = commitments.filter(
    (item) => ['pending', 'confirmed', 'declined'].includes(item.status) && !needsResponseIds.has(item.id),
  )
  const history = commitments.filter((item) => ['completed', 'cancelled'].includes(item.status))
  const latestMessageByCommitment = new Map(latestMessages.map((message) => [message.commitment_id, message]))
  const openCommitment = commitments.find((item) => item.id === openCommitmentId) ?? null

  return (
    <main className="app-shell">
      <header className="topbar">
        <Brand compact />
        <div className="account-actions">
          <span className="account-email">{session.user.email}</span>
          <button className="button button-quiet" onClick={signOut} type="button">Sair</button>
        </div>
      </header>
      <div className="app-content">
        <div className="welcome-row">
          <div>
            <p className="eyebrow">UM ESPAÇO PARA DOIS</p>
            <h1>{space?.name ?? 'Comece seu espaço'}</h1>
          </div>
          <button className="button button-quiet refresh-button" type="button" onClick={() => void refresh()} disabled={loadingData}>
            {loadingData ? 'Atualizando…' : 'Atualizar'}
          </button>
        </div>
        {!online && <div className="offline-banner" role="status">Sem conexão. Os dados podem estar desatualizados. Reconecte-se para fazer alterações.</div>}
        <Messages error={error} notice={notice} />
        {lastUpdated && <p className="sync-label">Última atualização: {lastUpdated.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>}

        {inviteToken && (
          <section className="panel invite-panel" aria-labelledby="invite-title">
            <p className="eyebrow">CONVITE RECEBIDO</p>
            <h2 id="invite-title">Entrar neste espaço?</h2>
            <p>O convite será usado somente quando você confirmar abaixo. Ao entrar, sua conta ficará vinculada a um único espaço.</p>
            {space && <p className="message message-error" role="alert">Sua conta já está vinculada a um espaço. O convite não foi aceito.</p>}
            <button className="button button-primary" type="button" onClick={() => void acceptCurrentInvite()} disabled={inviteBusy || !online || Boolean(space)}>
              {inviteBusy ? 'Verificando convite…' : 'Entrar neste espaço'}
            </button>
          </section>
        )}

        {!space && !loadingData && (
          <section className="panel onboarding-panel">
            {showCreateSpace ? (
              <>
                <h2>Crie o espaço compartilhado</h2>
                <form onSubmit={(event) => void createNewSpace(event)}>
                  <label>Nome do espaço<input name="spaceName" defaultValue="Nosso espaço" maxLength={80} required /></label>
                  <div className="button-row">
                    <button className="button button-primary" type="submit" disabled={!online}>Criar espaço</button>
                    <button className="button button-quiet" type="button" onClick={() => setShowCreateSpace(false)}>Voltar</button>
                  </div>
                </form>
              </>
            ) : (
              <>
                <h2>Seu espaço ainda não existe</h2>
                <p>Uma pessoa cria o espaço e convida a outra. Cada pessoa entra com sua própria conta.</p>
                <button className="button button-primary" type="button" onClick={() => setShowCreateSpace(true)}>Criar espaço</button>
              </>
            )}
          </section>
        )}

        {space && (
          <>
            <section className="panel members-panel">
              <div>
                <p className="eyebrow">PESSOAS NO ESPAÇO</p>
                <p className="member-list">{space.members.map((member) => member.display_name).join(' · ')}</p>
              </div>
              {space.members.length < 2 && (
                <div className="invite-actions">
                  <p>Aguardando a outra pessoa. Combinados ficam desabilitados até ela entrar.</p>
                  <button className="button button-secondary" type="button" onClick={() => void generateInvite()} disabled={inviteBusy || !online}>
                    {inviteBusy ? 'Gerando convite…' : inviteUrl ? 'Gerar novo convite' : 'Criar convite'}
                  </button>
                  {inviteUrl && (
                    <div className="share-link">
                      <label htmlFor="invite-link">Link de uso único (48 horas)</label>
                      <input id="invite-link" value={inviteUrl} readOnly onFocus={(event) => event.currentTarget.select()} />
                      <div className="button-row">
                        <button className="button button-quiet" type="button" onClick={() => void copyInvite()}>Copiar link</button>
                        <button className="button button-quiet" type="button" onClick={() => void shareInvite()}>Compartilhar</button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {space.members.length === 2 && (
                <button className="button button-primary" type="button" onClick={() => {
                  setOpenCommitmentId(null)
                  setShowCommitmentForm((shown) => !shown)
                }} disabled={!online}>
                  {showCommitmentForm ? 'Fechar' : 'Novo combinado'}
                </button>
              )}
            </section>

            {showCommitmentForm && space.members.length === 2 && (
              <section className="panel form-panel">
                <h2>Novo combinado</h2>
                <form onSubmit={(event) => void createNewCommitment(event)}>
                  <label>O que você precisa combinar?
                    <textarea name="body" minLength={1} maxLength={400} rows={3} placeholder="Ex.: Você consegue receber a encomenda amanhã?" required />
                  </label>
                  <p className="field-hint">Até 200 caracteres. O texto não poderá ser editado depois.</p>
                  <label>Para quem?
                    <select name="recipientId" defaultValue="" required>
                      <option value="" disabled>Escolha a outra pessoa</option>
                      {space.members.filter((member) => member.user_id !== session.user.id).map((member) => (
                        <option key={member.user_id} value={member.user_id}>{member.display_name}</option>
                      ))}
                    </select>
                  </label>
                  <label>Prazo (opcional)<input name="dueAt" type="datetime-local" /></label>
                  <p className="field-hint">O horário será interpretado no fuso deste aparelho.</p>
                  <button className="button button-primary" type="submit" disabled={!online || actionBusy === 'create'}>
                    {actionBusy === 'create' ? 'Enviando…' : 'Criar combinado'}
                  </button>
                </form>
              </section>
            )}

            {openCommitmentId && openCommitment ? (
              <CommitmentConversation
                key={openCommitment.id}
                commitment={openCommitment}
                currentUserId={session.user.id}
                memberNames={memberNames}
                busy={actionBusy === openCommitment.id}
                realtimeConnected={dashboardRealtimeConnected}
                refreshKey={conversationRefreshKey}
                onBack={() => setOpenCommitmentId(null)}
                onAction={(action) => commitmentAction(openCommitment, action)}
                onRefresh={refreshQuietly}
              />
            ) : openCommitmentId ? (
              <section className="panel conversation-loading" role="status">Carregando combinado…</section>
            ) : (
              <>
                <section className="panel search-panel" role="search" aria-label="Buscar combinados">
                  <div className="search-fields">
                    <label className="search-content-field" htmlFor="commitment-search">
                      Buscar no combinado ou nas mensagens
                      <input
                        id="commitment-search"
                        type="search"
                        value={searchText}
                        onChange={(event) => setSearchText(event.currentTarget.value)}
                        placeholder="Digite um conteúdo da conversa"
                      />
                    </label>
                    <label htmlFor="participant-search">
                      Pessoa participante
                      <input
                        id="participant-search"
                        type="search"
                        list="commitment-participant-options"
                        value={participantSearch}
                        onChange={(event) => setParticipantSearch(event.currentTarget.value)}
                        placeholder="Digite um nome"
                      />
                      <datalist id="commitment-participant-options">
                        {participantOptions.map((member) => <option key={member.user_id} value={member.display_name} />)}
                      </datalist>
                    </label>
                    <div className="search-date-fields">
                      <label htmlFor="created-from">Criado de
                        <input id="created-from" type="date" value={createdFrom} onChange={(event) => setCreatedFrom(event.currentTarget.value)} />
                      </label>
                      <label htmlFor="created-to">Criado até
                        <input id="created-to" type="date" value={createdTo} onChange={(event) => setCreatedTo(event.currentTarget.value)} />
                      </label>
                    </div>
                    <button
                      className="button button-quiet search-clear"
                      type="button"
                      disabled={!searchText && !participantSearch && !createdFrom && !createdTo}
                      onClick={() => {
                        setSearchText('')
                        setParticipantSearch('')
                        setCreatedFrom('')
                        setCreatedTo('')
                      }}
                    >
                      Limpar filtros
                    </button>
                  </div>
                  <p className="field-hint">A busca inclui pedidos e mensagens. O intervalo usa a data de criação do combinado.</p>
                  {participantSearch.trim() && !selectedPersonId && (
                    <p className="field-hint">Selecione uma pessoa sugerida para filtrar por participante.</p>
                  )}
                  {searchError && <p className="message message-error" role="alert">{searchError}</p>}
                </section>

                {hasSearchFilters ? (
                  <section className="list-section search-results" aria-labelledby="search-results-title">
                    <div className="section-heading">
                      <div><p className="eyebrow">PEDIDOS E CONVERSAS</p><h2 id="search-results-title">Resultados da busca</h2></div>
                      <span className="count">{searchResults?.length ?? 0}</span>
                    </div>
                    {searchLoading ? (
                      <p className="empty-copy" role="status">Buscando combinados…</p>
                    ) : searchError ? null : searchResults?.length ? (
                      <>
                        {searchResults.map((item) => (
                          <CommitmentPreview
                            key={item.id}
                            item={item}
                            currentUserId={session.user.id}
                            memberNames={memberNames}
                            latestMessage={item.matchedMessage ?? item.latestMessage ?? undefined}
                            onOpen={() => setOpenCommitmentId(item.id)}
                          />
                        ))}
                        {searchResults.length >= 1000 && <p className="field-hint">Mostrando até 1.000 resultados. Refine os filtros para localizar outros combinados.</p>}
                      </>
                    ) : (
                      <p className="empty-copy">Nenhum combinado encontrado com esses filtros.</p>
                    )}
                  </section>
                ) : (
                  <>
                <section className="list-section inbox-section">
                  <div className="section-heading">
                    <div><p className="eyebrow">SUAS CONVERSAS</p><h2>Combinados em andamento</h2></div>
                    <span className="count">{needsResponse.length + active.length}</span>
                  </div>
                  <p className="inbox-sync-label" role="status">
                    {dashboardRealtimeConnected ? 'Conectado em tempo real' : 'Atualiza automaticamente enquanto o app estiver aberto'}
                  </p>
                  {needsResponse.length === 0 && active.length === 0 && (
                    <p className="empty-copy">Seus novos combinados e conversas aparecerão aqui.</p>
                  )}
                  {needsResponse.length > 0 && (
                    <div className="inbox-group">
                      <h3>Precisa da sua resposta <span className="count">{needsResponse.length}</span></h3>
                      {needsResponse.map((item) => (
                        <CommitmentPreview
                          key={item.id}
                          item={item}
                          currentUserId={session.user.id}
                          memberNames={memberNames}
                          latestMessage={latestMessageByCommitment.get(item.id)}
                          onOpen={() => setOpenCommitmentId(item.id)}
                        />
                      ))}
                    </div>
                  )}
                  {active.length > 0 && (
                    <div className="inbox-group">
                      <h3>Acompanhando <span className="count">{active.length}</span></h3>
                      {active.map((item) => (
                        <CommitmentPreview
                          key={item.id}
                          item={item}
                          currentUserId={session.user.id}
                          memberNames={memberNames}
                          latestMessage={latestMessageByCommitment.get(item.id)}
                          onOpen={() => setOpenCommitmentId(item.id)}
                        />
                      ))}
                    </div>
                  )}
                </section>

                <section className="list-section history-section">
                  <button className="history-toggle" type="button" onClick={() => setHistoryOpen((open) => !open)} aria-expanded={historyOpen}>
                    <span><span className="eyebrow">FINALIZADOS</span><strong>Histórico ({history.length})</strong></span>
                    <span aria-hidden="true">{historyOpen ? '−' : '+'}</span>
                  </button>
                  {historyOpen && (history.length === 0
                    ? <p className="empty-copy">O histórico está vazio.</p>
                    : history.map((item) => (
                      <CommitmentPreview
                        key={item.id}
                        item={item}
                        currentUserId={session.user.id}
                        memberNames={memberNames}
                        latestMessage={latestMessageByCommitment.get(item.id)}
                        onOpen={() => setOpenCommitmentId(item.id)}
                      />
                    )))}
                  {commitments.length >= 100 && <p className="field-hint">Mostrando os 100 combinados mais recentes.</p>}
                </section>
                  </>
                )}
              </>
            )}
          </>
        )}

        <section className="help-panel">
          <details>
            <summary>Ajuda, instalação e privacidade</summary>
            <div className="help-copy">
              <h3>Instalar no celular</h3>
              <p><strong>iPhone:</strong> abra este endereço no Safari, toque em Compartilhar → Adicionar à Tela de Início e abra pelo novo ícone.</p>
              <p><strong>Android:</strong> abra no Chrome e use Instalar app ou Adicionar à tela inicial, conforme o menu apresentado.</p>
              <p>É necessário estar conectado à internet para consultar e alterar combinados. As mensagens da conversa são visíveis às duas pessoas e não podem ser editadas. As atualizações ao vivo dependem do app aberto e conectado; não há notificações com o app fechado. Este app não é para urgências.</p>
              <h3>Privacidade no piloto</h3>
              <p>Use apenas combinados cotidianos, não urgentes e de baixo risco. Não inclua informações de saúde ou outros dados sensíveis. Antes de usar dados reais, ambas as pessoas devem concordar com este teste. Cada pessoa pode sair pelo botão Sair; para excluir os dados e as contas do piloto, a pessoa responsável pelo projeto deve seguir “Exclusão de dados” no README e remover as contas em Supabase Auth.</p>
              <p>Sem push ou garantia de disponibilidade. A atualização periódica ocorre somente enquanto esta tela estiver visível.</p>
              {import.meta.env.VITE_SUPPORT_CONTACT && <p>Suporte: {import.meta.env.VITE_SUPPORT_CONTACT}</p>}
            </div>
          </details>
        </section>
        <footer className="site-footer">Rede · piloto experimental para duas pessoas</footer>
      </div>
      {needRefresh && (
        <div className="update-banner" role="status">
          <span>Há uma atualização do aplicativo. Salve o que estiver preenchendo antes de atualizar.</span>
          <button className="button button-quiet" onClick={() => void updateServiceWorker(true)} type="button">Atualizar app</button>
        </div>
      )}
    </main>
  )
}

function AuthScreen({
  inviteToken,
  error,
  notice,
  onSubmit,
  onClearMessages,
}: {
  inviteToken: string | null
  error: string
  notice: string
  onSubmit: (event: FormEvent<HTMLFormElement>, mode: AuthMode) => void
  onClearMessages: () => void
}) {
  const [mode, setMode] = useState<AuthMode>('login')
  return (
    <main className="auth-screen">
      <Brand />
      {inviteToken && <div className="invite-reminder" role="status">Você recebeu um convite. Entre ou crie sua conta e depois confirme “Entrar neste espaço”.</div>}
      <section className="panel auth-panel">
        <p className="eyebrow">{mode === 'signup' ? 'UMA CONTA PARA CADA PESSOA' : 'BEM-VINDA(O) DE VOLTA'}</p>
        <h1>{mode === 'signup' ? 'Crie sua conta' : mode === 'reset' ? 'Recuperar senha' : 'Entre na Rede'}</h1>
        <form onSubmit={(event) => void onSubmit(event, mode)}>
          {mode === 'signup' && <label>Como podemos chamar você?<input name="displayName" autoComplete="name" maxLength={100} required /></label>}
          <label>E-mail<input name="email" type="email" autoComplete="email" required /></label>
          {mode !== 'reset' && <label>Senha<input name="password" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} minLength={8} required /></label>}
          <button className="button button-primary full-button" type="submit">{mode === 'signup' ? 'Criar conta' : mode === 'reset' ? 'Enviar instruções' : 'Entrar'}</button>
        </form>
        <Messages error={error} notice={notice} />
        <div className="auth-links">
          {mode === 'login' && <button type="button" onClick={() => { onClearMessages(); setMode('reset') }}>Esqueci minha senha</button>}
          {mode !== 'login' && <button type="button" onClick={() => { onClearMessages(); setMode('login') }}>Voltar para entrar</button>}
          {mode !== 'signup' && <button type="button" onClick={() => { onClearMessages(); setMode('signup') }}>Criar conta</button>}
        </div>
        <p className="auth-footnote">Ao criar sua conta, confira o e-mail de confirmação. O convite precisa ser aceito explicitamente depois de entrar.</p>
      </section>
      <p className="safety-note">Para combinados cotidianos entre adultos. Não use em emergências ou para dados sensíveis.</p>
    </main>
  )
}

function CommitmentPreview({
  item,
  currentUserId,
  memberNames,
  latestMessage,
  onOpen,
}: {
  item: Commitment
  currentUserId: string
  memberNames: Map<string, string>
  latestMessage: CommitmentMessage | undefined
  onOpen: () => void
}) {
  const isRecipient = item.recipient_id === currentUserId
  const otherMemberId = isRecipient ? item.creator_id : item.recipient_id
  const latestMessagePreview = latestMessage
    ? `${latestMessage.sender_id === currentUserId ? 'Você' : memberNames.get(latestMessage.sender_id) ?? 'Pessoa'}: ${latestMessage.body}`
    : null
  return (
    <button className="conversation-preview" type="button" onClick={onOpen} aria-label={`Abrir conversa: ${item.body}`}>
      <span className="preview-avatar" aria-hidden="true">{(memberNames.get(otherMemberId) ?? 'P').slice(0, 1).toLocaleUpperCase('pt-BR')}</span>
      <span className="preview-content">
        <span className="preview-topline">
          <strong>{memberNames.get(otherMemberId) ?? 'Pessoa'}</strong>
          <time dateTime={item.updated_at}>{displayTimestamp(item.updated_at)}</time>
        </span>
        <span className="preview-snippet"><strong>Combinado:</strong> {item.body}</span>
        {latestMessagePreview && <span className="preview-last-message">{latestMessagePreview}</span>}
        <span className="preview-bottomline">
          <span className={`status-pill status-${item.status}`}>{statusLabels[item.status]}</span>
          <span>{displayDate(item.due_at)}</span>
        </span>
      </span>
      <span className="preview-chevron" aria-hidden="true">›</span>
    </button>
  )
}

function Messages({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      {error && <p className="message message-error" role="alert">{error}</p>}
      {notice && <p className="message message-notice" role="status">{notice}</p>}
    </>
  )
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand${compact ? ' brand-compact' : ''}`}>
      <img src="/rede-icon.svg" alt="" width="44" height="44" />
      <div><span>Rede</span><small>combinados claros</small></div>
    </div>
  )
}

function LoadingScreen() {
  return <main className="auth-screen"><Brand /><p role="status">Carregando…</p></main>
}

export default App
