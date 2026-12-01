import { useEffect, useRef, useState } from 'react'
import { AppDialog } from './AppDialog'
import { removePushSubscription, savePushSubscription } from '../lib/api'
import { friendlyError } from '../lib/supabase'

const actionablePushErrors = new Set([
  'Este navegador não oferece suporte a notificações push.',
  'As notificações ainda não foram configuradas neste ambiente.',
  'As notificações estão bloqueadas nas permissões do navegador.',
  'Permissão para notificações não concedida.',
  'O navegador não retornou os dados necessários da assinatura push.',
  'Sua sessão expirou. Entre novamente para ativar notificações.',
])

function pushErrorMessage(error: unknown): string {
  if (error instanceof Error && actionablePushErrors.has(error.message)) return error.message
  return friendlyError(error)
}

function decodeVapidKey(value: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - value.length % 4) % 4)
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  return Uint8Array.from(raw, (character) => character.charCodeAt(0))
}

export async function activatePushNotifications(publicKey: string): Promise<void> {
  const supported = typeof window !== 'undefined'
    && 'Notification' in window
    && 'serviceWorker' in navigator
    && 'PushManager' in window
  if (!supported) throw new Error('Este navegador não oferece suporte a notificações push.')
  if (Notification.permission === 'denied') {
    throw new Error('As notificações estão bloqueadas nas permissões do navegador.')
  }

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Permissão para notificações não concedida.')

  const registration = await navigator.serviceWorker.ready
  const existingSubscription = await registration.pushManager.getSubscription()
  const subscription = existingSubscription ?? await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeVapidKey(publicKey),
  })
  const keys = subscription.toJSON().keys
  if (!subscription.endpoint || !keys?.p256dh || !keys.auth) {
    throw new Error('O navegador não retornou os dados necessários da assinatura push.')
  }
  await savePushSubscription({
    endpoint: subscription.endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
  })
}

export function PushPermissionPrompt({
  userId,
  online,
  promptOnStart,
}: {
  userId: string
  online: boolean
  promptOnStart: boolean
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const promptKey = `rede.push-permission-prompt.${userId}`
  const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY
  const supported = typeof window !== 'undefined'
    && 'Notification' in window
    && 'serviceWorker' in navigator
    && 'PushManager' in window
  const checkedPromptKey = useRef<string | null>(null)

  useEffect(() => {
    if (!promptOnStart || !supported || !publicKey || checkedPromptKey.current === promptKey) return
    if (Notification.permission !== 'default') {
      checkedPromptKey.current = promptKey
      return
    }
    try {
      if (window.localStorage.getItem(promptKey) === 'dismissed') {
        checkedPromptKey.current = promptKey
        return
      }
    } catch (caught) {
      setError(pushErrorMessage(caught))
      setOpen(true)
      checkedPromptKey.current = promptKey
      return
    }

    let cancelled = false
    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => {
        if (!cancelled) {
          checkedPromptKey.current = promptKey
          if (!subscription) setOpen(true)
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setError(pushErrorMessage(caught))
          setOpen(true)
          checkedPromptKey.current = promptKey
        }
      })
    return () => {
      cancelled = true
    }
  }, [promptKey, promptOnStart, publicKey, supported])

  function dismiss() {
    try {
      window.localStorage.setItem(promptKey, 'dismissed')
      setOpen(false)
    } catch (caught) {
      setError(pushErrorMessage(caught))
    }
  }

  async function enable() {
    if (!publicKey) return
    setError('')
    setBusy(true)
    try {
      await activatePushNotifications(publicKey)
      setOpen(false)
      try {
        window.localStorage.setItem(promptKey, 'dismissed')
      } catch (caught) {
        setError(pushErrorMessage(caught))
      }
    } catch (caught) {
      setError(pushErrorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AppDialog open={open} title="Ativar notificações?" onClose={dismiss} closeDisabled={busy}>
      <p className="app-dialog-copy">Receba avisos e lembretes do Rede neste aparelho. Você poderá escolher os avisos de cada combinado separadamente.</p>
      {error && <p className="message message-error" role="alert">{error}</p>}
      <div className="app-dialog-actions">
        <button className="button button-quiet" type="button" onClick={dismiss} disabled={busy}>Agora não</button>
        <button className="button button-primary" type="button" onClick={() => void enable()} disabled={!online || busy}>
          {busy ? 'Ativando…' : 'Ativar notificações'}
        </button>
      </div>
    </AppDialog>
  )
}

export function PushSettings({ online }: { online: boolean }) {
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY
  const supported = typeof window !== 'undefined'
    && 'Notification' in window
    && 'serviceWorker' in navigator
    && 'PushManager' in window
  const [checking, setChecking] = useState(supported)

  useEffect(() => {
    let cancelled = false
    if (!supported) return

    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => {
        if (!cancelled) setEnabled(Boolean(subscription))
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(pushErrorMessage(caught))
      })
      .finally(() => {
        if (!cancelled) setChecking(false)
      })

    return () => {
      cancelled = true
    }
  }, [supported])

  async function enableNotifications() {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      if (!supported) throw new Error('Este navegador não oferece suporte a notificações push.')
      if (!publicKey) throw new Error('As notificações ainda não foram configuradas neste ambiente.')
      await activatePushNotifications(publicKey)
      setEnabled(true)
      setNotice('Notificações ativadas neste aparelho.')
    } catch (caught) {
      setError(pushErrorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  async function disableNotifications() {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      if (subscription) {
        await subscription.unsubscribe()
        setEnabled(false)
        await removePushSubscription(subscription.endpoint)
      }
      setEnabled(false)
      setNotice('Notificações desativadas neste aparelho.')
    } catch (caught) {
      setError(pushErrorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel push-settings" aria-labelledby="push-settings-title">
      <p className="eyebrow">ALERTAS DO APLICATIVO</p>
      <h2 id="push-settings-title">Notificações neste aparelho</h2>
      <p className="field-hint">Receba avisos de atualizações e os lembretes escolhidos em cada combinado. Os avisos não exibem o conteúdo dos combinados.</p>
      {!supported ? (
        <p className="field-hint">Este navegador não oferece suporte a notificações push. Em iPhone, instale o app pela Tela de Início e use iOS 16.4 ou posterior.</p>
      ) : (
        <>
          {enabled && <p className="push-state" role="status">Ativadas neste aparelho.</p>}
          {error && <p className="message message-error" role="alert">{error}</p>}
          {notice && <p className="message message-notice" role="status">{notice}</p>}
          <button
            className={enabled ? 'button button-quiet' : 'button button-secondary'}
            type="button"
            disabled={!online || busy || checking || !publicKey}
            onClick={() => void (enabled ? disableNotifications() : enableNotifications())}
          >
            {checking ? 'Verificando…' : busy ? 'Salvando…' : enabled ? 'Desativar neste aparelho' : 'Ativar notificações'}
          </button>
          {!publicKey && <p className="field-hint">Este ambiente ainda não configurou as notificações.</p>}
        </>
      )}
    </section>
  )
}
