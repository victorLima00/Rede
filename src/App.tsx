import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import type { Session } from '@supabase/supabase-js'
import { AppDialog } from './components/AppDialog'
import { CommitmentCalendar } from './components/CommitmentCalendar'
import { CommitmentConversation } from './components/CommitmentConversation'
import { CommitmentNotificationPreferences } from './components/CommitmentNotificationPreferences'
import { ProfileSettings } from './components/ProfileSettings'
import { PushPermissionPrompt } from './components/PushSettings'
import {
  acceptContactInvite,
  acceptInvite,
  createContactInvite,
  createCommitment,
  createSpace,
  loadCalendarCommitments,
  loadCommitmentById,
  loadDashboard,
  manageCommitment,
  requestContactByEmail,
  respondToContactRequest,
  respondToCommitment,
  respondToCommitmentWithPreferences,
  searchCommitments,
  touchMyPresence,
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
  type Contact,
  type ContactRequest,
  type Space,
  type UserProfile,
  type ReminderMinutes,
} from './lib/domain'
import { friendlyError, supabase, supabaseConfigured } from './lib/supabase'

type AuthMode = 'login' | 'signup' | 'reset'

function inviteFromUrl(): string | null {
  const fragment = window.location.hash.slice(1)
  const token = new URLSearchParams(fragment).get('convite')
  return token && /^[0-9a-f]{64}$/.test(token) ? token : null
}

function contactInviteFromUrl(): string | null {
  const fragment = window.location.hash.slice(1)
  const token = new URLSearchParams(fragment).get('contato')
  return token && /^[0-9a-f]{64}$/.test(token) ? token : null
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(!supabaseConfigured)
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [space, setSpace] = useState<Space | null>(null)
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [activePage, setActivePage] = useState<'contacts' | 'commitments' | 'history' | 'calendar' | 'profile'>('commitments')
  const [contacts, setContacts] = useState<Contact[]>([])
  const [contactRequests, setContactRequests] = useState<ContactRequest[]>([])
  const [commitments, setCommitments] = useState<Commitment[]>([])
  const [latestMessages, setLatestMessages] = useState<CommitmentMessage[]>([])
  const [searchText, setSearchText] = useState('')
  const [participantSearch, setParticipantSearch] = useState('')
  const [createdFrom, setCreatedFrom] = useState('')
  const [createdTo, setCreatedTo] = useState('')
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false)
  const [searchResults, setSearchResults] = useState<CommitmentSearchResult[] | null>(null)
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [loadingData, setLoadingData] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const [inviteToken, setInviteToken] = useState<string | null>(inviteFromUrl)
  const [contactInviteToken, setContactInviteToken] = useState<string | null>(contactInviteFromUrl)
  const [inviteUrl, setInviteUrl] = useState('')
  const [inviteBusy, setInviteBusy] = useState(false)
  const [contactEmail, setContactEmail] = useState('')
  const [actionBusy, setActionBusy] = useState<string | null>(null)
  const [showCreateSpace, setShowCreateSpace] = useState(false)
  const [showCommitmentForm, setShowCommitmentForm] = useState(false)
  const [newCommitmentPushEnabled, setNewCommitmentPushEnabled] = useState(false)
  const [newCommitmentReminderMinutes, setNewCommitmentReminderMinutes] = useState<ReminderMinutes[]>([])
  const [pendingNewCommitment, setPendingNewCommitment] = useState<{
    body: string
    dueAt: string | null
    recipientIds: string[]
  } | null>(null)
  const [createPreferencesOpen, setCreatePreferencesOpen] = useState(false)
  const [createPreferencesError, setCreatePreferencesError] = useState('')
  const [calendarCommitments, setCalendarCommitments] = useState<Commitment[]>([])
  const [calendarLoading, setCalendarLoading] = useState(false)
  const [calendarError, setCalendarError] = useState('')
  const [openCommitmentId, setOpenCommitmentId] = useState<string | null>(null)
  const [dashboardRealtimeConnected, setDashboardRealtimeConnected] = useState(false)
  const [presenceError, setPresenceError] = useState('')
  const [pageVisible, setPageVisible] = useState(document.visibilityState === 'visible')
  const [conversationRefreshKey, setConversationRefreshKey] = useState(0)
  const refreshInFlight = useRef(false)
  const searchRequestRef = useRef(0)
  const deepLinkAttempted = useRef<string | null>(null)
  const activeUserIdRef = useRef<string | undefined>(undefined)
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
      activeUserIdRef.current = data.session?.user.id
      setSession(data.session)
      setAuthReady(true)
    }).catch(() => {
      setError('Não foi possível verificar sua sessão. Confira a conexão e atualize a página.')
      setAuthReady(true)
    })
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      activeUserIdRef.current = nextSession?.user.id
      setSession(nextSession)
      if (event === 'PASSWORD_RECOVERY') setRecoveryMode(true)
      if (!nextSession) {
        setSpace(null)
        setProfile(null)
        setActivePage('commitments')
        setPresenceError('')
        setContacts([])
        setContactRequests([])
        setCommitments([])
        setLatestMessages([])
        setSearchText('')
        setParticipantSearch('')
        setCreatedFrom('')
        setCreatedTo('')
        setAdvancedFiltersOpen(false)
        setSearchResults(null)
        setLastUpdated(null)
        setOpenCommitmentId(null)
        deepLinkAttempted.current = null
        setCalendarCommitments([])
        setCalendarError('')
        setPendingNewCommitment(null)
        setCreatePreferencesOpen(false)
        setCreatePreferencesError('')
        setNewCommitmentPushEnabled(false)
        setNewCommitmentReminderMinutes([])
        setShowCommitmentForm(false)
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
      setProfile(data.profile)
      setContacts(data.contacts ?? [])
      setContactRequests(data.contactRequests ?? [])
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
    const url = new URL(window.location.href)
    const commitmentId = url.searchParams.get('commitment')
    if (!commitmentId || !userId || !lastUpdated) return
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(commitmentId)) {
      url.searchParams.delete('commitment')
      window.history.replaceState(window.history.state, '', url)
      return
    }
    if (deepLinkAttempted.current === commitmentId) return
    const target = commitments.find((commitment) => commitment.id === commitmentId)
    deepLinkAttempted.current = commitmentId
    const openCommitment = (commitment: Commitment) => {
      if (activeUserIdRef.current !== userId) return
      setCommitments((current) => current.some((item) => item.id === commitment.id)
        ? current
        : [commitment, ...current])
      setActivePage('commitments')
      setOpenCommitmentId(commitment.id)
      url.searchParams.delete('commitment')
      window.history.replaceState(window.history.state, '', url)
    }

    if (target) {
      openCommitment(target)
      return
    }
    void loadCommitmentById(commitmentId)
      .then(openCommitment)
      .catch((caught) => {
        if (activeUserIdRef.current !== userId) return
        setError(friendlyError(caught))
        url.searchParams.delete('commitment')
        window.history.replaceState(window.history.state, '', url)
      })
  }, [commitments, lastUpdated, userId])

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const heartbeat = async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      try {
        await touchMyPresence()
        if (!cancelled) setPresenceError('')
      } catch (caught) {
        if (!cancelled) setPresenceError(friendlyError(caught))
      }
    }
    const handleVisibility = () => {
      const visible = document.visibilityState === 'visible'
      setPageVisible(visible)
      if (visible) void heartbeat()
    }
    const handleOnline = () => void heartbeat()
    void heartbeat()
    const timer = window.setInterval(() => void heartbeat(), 30_000)
    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('online', handleOnline)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('online', handleOnline)
    }
  }, [userId])

  useEffect(() => {
    if (!userId || !space?.id || activePage !== 'calendar') return
    let cancelled = false
    setCalendarLoading(true)
    setCalendarError('')
    loadCalendarCommitments(userId)
      .then((items) => {
        if (!cancelled) setCalendarCommitments(items)
      })
      .catch((caught) => {
        if (!cancelled) setCalendarError(friendlyError(caught))
      })
      .finally(() => {
        if (!cancelled) setCalendarLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [activePage, lastUpdated, space?.id, userId])

  useEffect(() => {
    const db = supabase
    if (!db || !userId || !space?.id) return
    const removeChannel = db.removeChannel.bind(db)
    const channel = db
      .channel(`user-inbox-${userId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'commitments',
      }, () => {
        void refreshQuietly()
        setConversationRefreshKey((key) => key + 1)
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'contacts',
      }, () => {
        void refreshQuietly()
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'profiles',
      }, () => {
        void refreshQuietly()
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'profile_details',
      }, () => {
        void refreshQuietly()
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'commitment_participants',
        filter: `user_id=eq.${userId}`,
      }, () => {
        void refreshQuietly()
        setConversationRefreshKey((key) => key + 1)
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'commitment_due_date_proposals',
      }, () => {
        setConversationRefreshKey((key) => key + 1)
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'commitment_due_date_proposal_responses',
      }, () => {
        setConversationRefreshKey((key) => key + 1)
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'commitment_due_date_proposal_events',
      }, () => {
        setConversationRefreshKey((key) => key + 1)
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'commitment_message_receipts',
      }, () => {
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
    () => new Map([
      ...(space?.members ?? []).map((member) => [member.user_id, member.display_name] as const),
      ...commitments.flatMap((item) => (item.participants ?? [])
        .flatMap((participant) => participant.user_id
          ? [[participant.user_id, participant.display_name] as const]
          : [])),
      ...(searchResults ?? []).flatMap((item) => (item.participants ?? [])
        .flatMap((participant) => participant.user_id
          ? [[participant.user_id, participant.display_name] as const]
          : [])),
    ]),
    [commitments, searchResults, space?.members],
  )
  const participantOptions = useMemo(() => {
    return (space?.members ?? []).filter((member) => member.user_id !== userId)
  }, [space?.members, userId])
  const selectedPersonId = participantOptions.find(
    (member) => member.display_name.toLocaleLowerCase('pt-BR') === participantSearch.trim().toLocaleLowerCase('pt-BR'),
  )?.user_id ?? null
  const trimmedSearchText = searchText.trim()
  const hasSearchFilters = Boolean(trimmedSearchText || selectedPersonId || createdFrom || createdTo)
  const advancedFilterCount = Number(Boolean(participantSearch.trim())) + Number(Boolean(createdFrom)) + Number(Boolean(createdTo))
  const searchResultsForPage = (searchResults ?? []).filter(
    (item) => activePage !== 'history' || ['completed', 'cancelled'].includes(item.status),
  )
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
      setNotice('Espaço pessoal criado. Agora você pode adicionar contatos.')
      await refresh()
    } catch (caught) {
      setError(friendlyError(caught))
    }
  }

  async function generateInvite() {
    setError('')
    setInviteBusy(true)
    try {
      const token = await createContactInvite()
      const url = `${window.location.origin}/#contato=${token}`
      setInviteUrl(url)
      setNotice('Link para adicionar contato válido por 48 horas.')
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
      await navigator.share({ title: 'Adicionar contato na Rede', url: inviteUrl })
    } catch (caught) {
      if (caught instanceof Error && caught.name === 'AbortError') return
      setError('Não foi possível abrir o compartilhamento do aparelho.')
    }
  }

  async function acceptCurrentInvite() {
    if (!inviteToken && !contactInviteToken) return
    setError('')
    setInviteBusy(true)
    try {
      if (contactInviteToken) await acceptContactInvite(contactInviteToken)
      else if (inviteToken) await acceptInvite(inviteToken)
      setInviteToken(null)
      setContactInviteToken(null)
      setInviteUrl('')
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      setNotice('Contato adicionado. Seus combinados estarão disponíveis após atualizar.')
      await refresh()
    } catch (caught) {
      setError(friendlyError(caught))
    } finally {
      setInviteBusy(false)
    }
  }

  async function sendContactRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const email = contactEmail.trim()
    if (!email) {
      setError('Informe o e-mail da conta que deseja adicionar.')
      return
    }
    setError('')
    setInviteBusy(true)
    try {
      const result = await requestContactByEmail(email)
      setContactEmail('')
      setNotice(result.status === 'accepted'
        ? `${result.displayName} já está nos seus contatos.`
        : result.status === 'incoming'
          ? `${result.displayName} já enviou um pedido. Aceite-o na lista de pedidos recebidos.`
          : `Pedido enviado para ${result.displayName}. Aguarde o aceite.`)
      await refresh()
    } catch (caught) {
      setError(friendlyError(caught))
    } finally {
      setInviteBusy(false)
    }
  }

  async function resolveContactRequest(contact: ContactRequest, accept: boolean) {
    setError('')
    setInviteBusy(true)
    try {
      await respondToContactRequest(contact.user_id, accept)
      setNotice(accept ? `${contact.display_name} foi adicionado aos seus contatos.` : 'Pedido de contato recusado.')
      await refresh()
    } catch (caught) {
      setError(friendlyError(caught))
    } finally {
      setInviteBusy(false)
    }
  }

  function prepareNewCommitment(event: FormEvent<HTMLFormElement>) {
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
    const recipientIds = formData.getAll('recipientIds').map(String)
    if (recipientIds.length === 0 || recipientIds.some((id) => !contacts.some((contact) => contact.user_id === id))) {
      setError('Escolha pelo menos um contato aceito.')
      return
    }
    setError('')
    setCreatePreferencesError('')
    setPendingNewCommitment({ body, dueAt, recipientIds })
    setCreatePreferencesOpen(true)
  }

  async function createPendingCommitment() {
    if (!space || !session || !pendingNewCommitment) return
    setCreatePreferencesError('')
    setActionBusy('create')
    try {
      const commitmentId = await createCommitment(
        space.id,
        pendingNewCommitment.recipientIds,
        pendingNewCommitment.body,
        pendingNewCommitment.dueAt,
        newCommitmentPushEnabled,
        newCommitmentReminderMinutes,
      )
      setShowCommitmentForm(false)
      setCreatePreferencesOpen(false)
      setPendingNewCommitment(null)
      setNewCommitmentPushEnabled(false)
      setNewCommitmentReminderMinutes([])
      try {
        window.localStorage.setItem(`rede.commitment-notification-prompt.${session.user.id}.${commitmentId}`, 'handled')
      } catch {
        setError('O combinado foi criado, mas não foi possível salvar esta preferência neste aparelho.')
      }
      setNotice('Combinado enviado. A conversa está pronta.')
      if (await refresh()) setOpenCommitmentId(commitmentId)
    } catch (caught) {
      setCreatePreferencesError(friendlyError(caught))
    } finally {
      setActionBusy(null)
    }
  }

  async function commitmentAction(
    commitment: Commitment,
    action: 'confirm' | 'decline' | 'cancel' | 'complete',
    preferences?: { pushEnabled: boolean; reminderMinutes: ReminderMinutes[] },
  ) {
    setError('')
    setActionBusy(commitment.id)
    try {
      if (action === 'confirm' || action === 'decline') {
        if (action === 'confirm' && preferences) {
          await respondToCommitmentWithPreferences(
            commitment.id,
            preferences.pushEnabled,
            preferences.reminderMinutes,
          )
        } else {
          await respondToCommitment(commitment.id, action)
        }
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

  function openSearchResult(commitment: Commitment) {
    setCommitments((current) => [
      commitment,
      ...current.filter((item) => item.id !== commitment.id),
    ].slice(0, 100))
    setOpenCommitmentId(commitment.id)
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
        inviteToken={inviteToken ?? contactInviteToken}
        contactInvite={Boolean(contactInviteToken)}
        error={error}
        notice={notice}
        onSubmit={handleAuth}
        onClearMessages={() => { setError(''); setNotice('') }}
      />
    )
  }

  const needsResponse = commitments.filter((item) => {
    const mine = item.participants?.find((participant) => participant.user_id === session.user.id)
    return ['pending', 'confirmed', 'declined'].includes(item.status)
      && (mine?.access_status === 'invited'
        || (mine?.role === 'recipient' && mine.access_status === 'active' && mine.response_status === 'pending'))
  })
  const needsResponseIds = new Set(needsResponse.map((item) => item.id))
  const active = commitments.filter(
    (item) => ['pending', 'confirmed', 'declined'].includes(item.status) && !needsResponseIds.has(item.id),
  )
  const history = commitments.filter((item) => ['completed', 'cancelled'].includes(item.status))
  const incomingContactRequestCount = contactRequests.filter((request) => request.direction === 'incoming').length
  const latestMessageByCommitment = new Map(latestMessages.map((message) => [message.commitment_id, message]))
  const openCommitment = commitments.find((item) => item.id === openCommitmentId) ?? null
  const pageTitle = {
    contacts: 'Contatos',
    commitments: 'Combinados',
    history: 'Histórico',
    calendar: 'Calendário',
    profile: 'Meu perfil',
  }[activePage]

  return (
    <main className="app-shell">
      <header className="topbar">
        <Brand compact />
        <div className="account-actions">
          <span className="account-email">{session.user.email}</span>
          <button className="button button-quiet" onClick={signOut} type="button">Sair</button>
        </div>
      </header>
      <div className="app-content" data-page={activePage} data-conversation={openCommitmentId ? 'true' : undefined}>
        <div className="welcome-row">
          <div>
            <p className="eyebrow">SUA REDE</p>
            <h1>{pageTitle}</h1>
          </div>
          <div className="page-actions">
            {activePage === 'commitments' && space && !openCommitmentId && contacts.length > 0 && (
              <button
                className="button button-primary"
                type="button"
                onClick={() => setShowCommitmentForm((shown) => !shown)}
              >
                {showCommitmentForm ? 'Fechar' : 'Novo combinado'}
              </button>
            )}
            <button className="button button-quiet refresh-button" type="button" onClick={() => void refresh()} disabled={loadingData}>
              {loadingData ? 'Atualizando…' : 'Atualizar'}
            </button>
          </div>
        </div>
        {!online && <div className="offline-banner" role="status">Sem conexão. Os dados podem estar desatualizados. Reconecte-se para fazer alterações.</div>}
        <Messages error={error} notice={notice} />
        {activePage === 'profile' ? (
          profile ? (
            <ProfileSettings
              profile={profile}
              email={session.user.email ?? ''}
              isOnline={online && pageVisible && !presenceError}
              online={online}
              presenceError={presenceError}
              onSaved={refresh}
              onAccountDeleted={async () => {
                if (!supabase) return
                const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
                if (signOutError) throw signOutError
                setSession(null)
              }}
            />
          ) : (
            <section className="panel conversation-loading" aria-label="Perfil indisponível">
              {loadingData ? 'Carregando perfil…' : 'Não foi possível carregar o perfil.'}
              <button className="button button-quiet" type="button" onClick={() => void refresh()} disabled={loadingData}>
                Tentar novamente
              </button>
            </section>
          )
        ) : (
          <>
        {lastUpdated && <p className="sync-label">Última atualização: {lastUpdated.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</p>}

        {(inviteToken || contactInviteToken) && (
          <section className="panel invite-panel" aria-labelledby="invite-title">
            <p className="eyebrow">CONVITE RECEBIDO</p>
            <h2 id="invite-title">{contactInviteToken ? 'Adicionar aos seus contatos?' : 'Aceitar convite?'}</h2>
            <p>{contactInviteToken
              ? 'Ao confirmar, vocês poderão enviar combinados um ao outro.'
              : 'Ao confirmar, você adicionará a pessoa aos seus contatos.'}</p>
            <button className="button button-primary" type="button" onClick={() => void acceptCurrentInvite()} disabled={inviteBusy || !online}>
              {inviteBusy ? 'Verificando convite…' : 'Aceitar convite'}
            </button>
          </section>
        )}

        {!space && !loadingData && (
          <section className="panel onboarding-panel">
            {showCreateSpace ? (
              <>
                <h2>Prepare sua conta</h2>
                <form onSubmit={(event) => void createNewSpace(event)}>
                  <label>Nome do espaço pessoal<input name="spaceName" defaultValue="Meu espaço" maxLength={40} required /></label>
                  <div className="button-row">
                    <button className="button button-primary" type="submit" disabled={!online}>Criar espaço</button>
                    <button className="button button-quiet" type="button" onClick={() => setShowCreateSpace(false)}>Voltar</button>
                  </div>
                </form>
              </>
            ) : (
              <>
                <h2>Seu espaço pessoal ainda não existe</h2>
                <p>Prepare seu espaço para criar combinados com seus contatos.</p>
                <button className="button button-primary" type="button" onClick={() => setShowCreateSpace(true)}>Criar espaço pessoal</button>
              </>
            )}
          </section>
        )}

        {space && (
          <>
            {activePage === 'contacts' && (
            <section className="panel contacts-panel">
              <div className="contacts-heading">
                <div>
                  <p className="eyebrow">SUA REDE</p>
                  <h2>Contatos ({contacts.length})</h2>
                </div>
              </div>
              {contacts.length ? (
                <div className="contact-list" aria-label="Contatos aceitos">
                  {contacts.map((contact) => (
                    <article className="contact-card" key={contact.user_id}>
                      <span className="preview-avatar" aria-hidden="true">
                        {contact.display_name.slice(0, 1).toLocaleUpperCase('pt-BR')}
                      </span>
                      <span className="contact-card-details">
                        <span className="contact-card-name">
                          <strong>{contact.display_name}</strong>
                          <span className={`presence-label${contact.is_online ? ' is-online' : ''}`}>
                            <span className="presence-indicator" aria-hidden="true" />
                            {contact.is_online ? 'Online' : 'Offline'}
                          </span>
                        </span>
                        {contact.description && <span className="contact-description">{contact.description}</span>}
                      </span>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="empty-copy">Adicione um contato para começar a criar combinados.</p>
              )}
              <form className="contact-search-form" onSubmit={(event) => void sendContactRequest(event)}>
                <label htmlFor="contact-email">Adicionar contato pelo e-mail
                  <input
                    id="contact-email"
                    type="email"
                    value={contactEmail}
                    onChange={(event) => setContactEmail(event.currentTarget.value)}
                    placeholder="pessoa@exemplo.com"
                    required
                  />
                </label>
                <button className="button button-secondary" type="submit" disabled={!online || inviteBusy}>
                  {inviteBusy ? 'Enviando…' : 'Enviar pedido'}
                </button>
              </form>
              {contactRequests.length > 0 && (
                <div className="contact-requests">
                  <h3>Pedidos de contato</h3>
                  {contactRequests.map((request) => (
                    <div className="contact-request-row" key={request.user_id}>
                      <span>
                        <strong>{request.display_name}</strong>
                        <small>{request.direction === 'incoming' ? 'Quer adicionar você' : 'Aguardando resposta'}</small>
                      </span>
                      {request.direction === 'incoming' && (
                        <span className="button-row">
                          <button className="button button-primary" type="button" onClick={() => void resolveContactRequest(request, true)} disabled={inviteBusy}>Aceitar</button>
                          <button className="button button-quiet" type="button" onClick={() => void resolveContactRequest(request, false)} disabled={inviteBusy}>Recusar</button>
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <div className="contact-link-actions">
                <button className="button button-quiet" type="button" onClick={() => void generateInvite()} disabled={inviteBusy || !online}>
                  {inviteBusy ? 'Gerando link…' : inviteUrl ? 'Gerar novo link' : 'Convidar por link'}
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
            </section>
            )}

            {activePage === 'commitments' && showCommitmentForm && contacts.length > 0 && (
              <section className="panel form-panel">
                <h2>Novo combinado</h2>
                <form onSubmit={prepareNewCommitment}>
                  <label>O que você precisa combinar?
                    <textarea name="body" minLength={1} maxLength={200} rows={3} placeholder="Ex.: Você consegue receber a encomenda amanhã?" required />
                  </label>
                  <p className="field-hint">Até 200 caracteres. O texto não poderá ser editado depois.</p>
                  <fieldset className="recipient-options">
                    <legend>Para quem? Selecione uma ou mais pessoas</legend>
                    {contacts.map((contact) => (
                      <label key={contact.user_id}>
                        <input type="checkbox" name="recipientIds" value={contact.user_id} />
                        {contact.display_name}
                      </label>
                    ))}
                  </fieldset>
                  <label>Prazo (opcional)<input name="dueAt" type="datetime-local" /></label>
                  <p className="field-hint">O horário será interpretado no fuso deste aparelho.</p>
                  <button className="button button-primary" type="submit" disabled={!online || actionBusy === 'create'}>
                    Continuar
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
                contacts={contacts}
                busy={actionBusy === openCommitment.id}
                realtimeConnected={dashboardRealtimeConnected}
                refreshKey={conversationRefreshKey}
                onBack={() => setOpenCommitmentId(null)}
                onAction={(action, preferences) => commitmentAction(openCommitment, action, preferences)}
                onRefresh={refreshQuietly}
              />
            ) : openCommitmentId ? (
              <section className="panel conversation-loading" role="status">Carregando combinado…</section>
            ) : activePage === 'calendar' ? (
              <CommitmentCalendar
                commitments={calendarCommitments}
                loading={calendarLoading}
                error={calendarError}
                onOpen={(commitment) => {
                  setCommitments((current) => current.some((item) => item.id === commitment.id)
                    ? current
                    : [commitment, ...current])
                  setOpenCommitmentId(commitment.id)
                }}
              />
            ) : (
              <>
                <section className="panel search-panel" role="search" aria-label="Buscar combinados">
                  <div className="search-primary-row">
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
                    <button
                      className="button button-quiet search-filter-toggle"
                      type="button"
                      aria-expanded={advancedFiltersOpen}
                      aria-controls="advanced-search-filters"
                      onClick={() => setAdvancedFiltersOpen((open) => !open)}
                    >
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                        <path d="M4 7h16M7 12h10m-7 5h4" />
                      </svg>
                      Filtros{advancedFilterCount > 0 ? ` (${advancedFilterCount})` : ''}
                    </button>
                  </div>
                  <div id="advanced-search-filters" className="search-advanced-filters" hidden={!advancedFiltersOpen}>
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
                      disabled={!searchText.trim() && !participantSearch.trim() && !createdFrom && !createdTo}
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
                  <p className="field-hint">
                    A busca inclui o combinado e as mensagens. {activePage === 'history' ? 'No histórico, mostra apenas combinados concluídos ou cancelados. ' : ''}
                    O intervalo usa a data de criação.
                  </p>
                  {participantSearch.trim() && !selectedPersonId && (
                    <p className="field-hint">Selecione uma pessoa sugerida para filtrar por participante.</p>
                  )}
                  {searchError && <p className="message message-error" role="alert">{searchError}</p>}
                </section>

                {hasSearchFilters && (activePage === 'commitments' || activePage === 'history') ? (
                  <section className="list-section search-results" aria-labelledby="search-results-title">
                    <div className="section-heading">
                      <div>
                        <p className="eyebrow">{activePage === 'history' ? 'COMBINADOS FINALIZADOS' : 'PEDIDOS E CONVERSAS'}</p>
                        <h2 id="search-results-title">{activePage === 'history' ? 'Resultados do histórico' : 'Resultados da busca'}</h2>
                      </div>
                      <span className="count">{searchLoading ? 0 : searchResultsForPage.length}</span>
                    </div>
                    {searchLoading ? (
                      <p className="empty-copy" role="status">Buscando combinados…</p>
                    ) : searchError ? null : searchResultsForPage.length ? (
                      <>
                        {searchResultsForPage.map((item) => (
                          <CommitmentPreview
                            key={item.id}
                            item={item}
                            currentUserId={session.user.id}
                            memberNames={memberNames}
                            latestMessage={item.matchedMessage ?? item.latestMessage ?? undefined}
                            onOpen={() => openSearchResult(item)}
                          />
                        ))}
                      </>
                    ) : (
                      <p className="empty-copy">
                        {activePage === 'history'
                          ? 'Nenhum combinado finalizado ou cancelado encontrado com esses filtros.'
                          : 'Nenhum combinado encontrado com esses filtros.'}
                      </p>
                    )}
                    {!searchLoading && (searchResults?.length ?? 0) >= 1000 && (
                      <p className="field-hint">A busca considera até 1.000 resultados mais recentes. Refine os filtros para localizar outros combinados.</p>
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
                  <div className="section-heading">
                    <div><p className="eyebrow">FINALIZADOS</p><h2>Histórico</h2></div>
                    <span className="count">{history.length}</span>
                  </div>
                  {history.length === 0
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
                    ))}
                  {commitments.length >= 100 && <p className="field-hint">Mostrando os 100 combinados mais recentes.</p>}
                </section>
                  </>
                )}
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
              <p>É necessário estar conectado à internet para consultar e alterar combinados. As mensagens são visíveis aos participantes ativos; pessoas adicionadas depois precisam aceitar o convite antes de acessar o histórico. As mensagens não podem ser editadas. As atualizações ao vivo dependem do app aberto e conectado. Ative as notificações push quando o diálogo aparecer ou no Perfil e escolha, ao criar ou entrar em cada combinado, quais avisos e lembretes quer receber; convites iniciais podem chegar antes dessa escolha. A entrega não é garantida e este app não é para urgências.</p>
              <h3>Privacidade no piloto</h3>
              <p>Use apenas combinados cotidianos, não urgentes e de baixo risco. Não inclua informações de saúde ou outros dados sensíveis. Cada contato precisa aceitar o pedido e cada participante aceita explicitamente o combinado. Quem cria um combinado pode adicionar contatos depois; quem aceita vê também as mensagens anteriores. Cada pessoa pode sair pelo botão Sair; para excluir os dados e as contas do piloto, a pessoa responsável pelo projeto deve seguir “Exclusão de dados” no README e remover as contas em Supabase Auth.</p>
              <p>Notificações push são opcionais, dependem do navegador e da conexão e não garantem entrega. A atualização periódica ocorre somente enquanto esta tela estiver visível.</p>
              {import.meta.env.VITE_SUPPORT_CONTACT && <p>Suporte: {import.meta.env.VITE_SUPPORT_CONTACT}</p>}
            </div>
          </details>
        </section>
        <footer className="site-footer">Rede · piloto experimental para grupos pequenos</footer>
      </div>
      {userId && !recoveryMode && (
        <PushPermissionPrompt
          userId={userId}
          online={online}
          promptOnStart={Boolean(lastUpdated && space && !openCommitmentId && !showCommitmentForm && !createPreferencesOpen && actionBusy !== 'create')}
        />
      )}
      <AppDialog
        open={createPreferencesOpen}
        title="Notificações deste combinado"
        onClose={() => setCreatePreferencesOpen(false)}
        closeDisabled={actionBusy === 'create'}
      >
        <p className="app-dialog-copy">Escolha se deseja receber notificações push para este combinado. Você pode ajustar essas preferências depois.</p>
        <CommitmentNotificationPreferences
          enabled={newCommitmentPushEnabled}
          reminderMinutes={newCommitmentReminderMinutes}
          onEnabledChange={setNewCommitmentPushEnabled}
          onReminderMinutesChange={setNewCommitmentReminderMinutes}
          disabled={actionBusy === 'create'}
        />
        {createPreferencesError && <p className="message message-error" role="alert">{createPreferencesError}</p>}
        <div className="app-dialog-actions">
          <button className="button button-quiet" type="button" onClick={() => setCreatePreferencesOpen(false)} disabled={actionBusy === 'create'}>Voltar</button>
          <button className="button button-primary" type="button" onClick={() => void createPendingCommitment()} disabled={!online || actionBusy === 'create'}>
            {actionBusy === 'create' ? 'Enviando…' : 'Criar combinado'}
          </button>
        </div>
      </AppDialog>
      {!openCommitmentId && (
        <nav className="bottom-nav" aria-label="Navegação principal">
          {([
            { page: 'commitments', label: 'Combinados', badge: needsResponse.length },
            { page: 'history', label: 'Histórico', badge: 0 },
            { page: 'calendar', label: 'Calendário', badge: 0 },
            { page: 'contacts', label: 'Contatos', badge: incomingContactRequestCount },
            { page: 'profile', label: 'Perfil', badge: 0 },
          ] as const).map(({ page, label, badge }) => (
            <button
              key={page}
              className="bottom-nav-item"
              type="button"
              onClick={() => {
                setActivePage(page)
                setOpenCommitmentId(null)
                if (page !== 'commitments') setShowCommitmentForm(false)
              }}
              aria-current={activePage === page ? 'page' : undefined}
            >
              <NavIcon page={page} />
              <span>{label}</span>
              {badge > 0 && <span className="bottom-nav-badge">{badge > 99 ? '99+' : badge}</span>}
            </button>
          ))}
        </nav>
      )}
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
  contactInvite,
  error,
  notice,
  onSubmit,
  onClearMessages,
}: {
  inviteToken: string | null
  contactInvite: boolean
  error: string
  notice: string
  onSubmit: (event: FormEvent<HTMLFormElement>, mode: AuthMode) => void
  onClearMessages: () => void
}) {
  const [mode, setMode] = useState<AuthMode>('login')
  return (
    <main className="auth-screen">
      <Brand />
      {inviteToken && <div className="invite-reminder" role="status">
        {contactInvite
          ? 'Você recebeu um convite para adicionar um contato. Entre ou crie sua conta e depois aceite o convite.'
          : 'Você recebeu um convite. Entre ou crie sua conta e depois aceite o convite.'}
      </div>}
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
  const participants = (item.participants ?? []).filter((participant) => participant.access_status !== 'declined')
  const otherParticipants = participants.filter((participant) => participant.user_id !== currentUserId)
  const otherMemberNames = otherParticipants.map((participant) => participant.display_name)
  const counterpartLabel = otherMemberNames.length > 2
    ? `${otherMemberNames.slice(0, 2).join(', ')} +${otherMemberNames.length - 2}`
    : otherMemberNames.join(', ') || (item.creator_id ? memberNames.get(item.creator_id) : 'Conta excluída') || 'Pessoa'
  const recipientParticipants = participants.filter((participant) => participant.role === 'recipient')
  const confirmedParticipants = recipientParticipants.filter((participant) => participant.response_status === 'confirmed').length
  const latestMessagePreview = latestMessage
    ? `${latestMessage.sender_id === currentUserId ? 'Você' : latestMessage.sender_id ? memberNames.get(latestMessage.sender_id) ?? 'Pessoa' : 'Conta excluída'}: ${latestMessage.body}`
    : null
  return (
    <button className="conversation-preview" type="button" onClick={onOpen} aria-label={`Abrir conversa: ${item.body}`}>
      <span className="preview-avatar" aria-hidden="true">{(otherMemberNames[0] ?? 'P').slice(0, 1).toLocaleUpperCase('pt-BR')}</span>
      <span className="preview-content">
        <span className="preview-topline">
          <strong>{counterpartLabel}</strong>
          <time dateTime={item.updated_at}>{displayTimestamp(item.updated_at)}</time>
        </span>
        <span className="preview-snippet"><strong>Combinado:</strong> {item.body}</span>
        {latestMessagePreview && <span className="preview-last-message">{latestMessagePreview}</span>}
        <span className="preview-bottomline">
          <span className={`status-pill status-${item.status}`}>{statusLabels[item.status]}</span>
          {recipientParticipants.length > 1 && <span className="participant-summary">{confirmedParticipants}/{recipientParticipants.length} confirmaram</span>}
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

function NavIcon({ page }: { page: 'contacts' | 'commitments' | 'history' | 'calendar' | 'profile' }) {
  const paths = {
    contacts: <><circle cx="9" cy="8" r="3" /><path d="M3.5 19v-1.2a5.5 5.5 0 0 1 11 0V19z" /><path d="M16 5.5a3 3 0 0 1 0 5.8M17 14a5 5 0 0 1 3.5 4.8V19h-4" /></>,
    commitments: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.2-3.1A7.5 7.5 0 1 1 20 11.5Z" /><path d="M8 11.5h.01M12 11.5h.01M16 11.5h.01" /></>,
    history: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></>,
    calendar: <><rect x="3.5" y="5" width="17" height="16" rx="2" /><path d="M8 3v4m8-4v4M3.5 10h17M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01" /></>,
    profile: <><circle cx="12" cy="8" r="3.5" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></>,
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[page]}
    </svg>
  )
}

function LoadingScreen() {
  return <main className="auth-screen"><Brand /><p role="status">Carregando…</p></main>
}

export default App
