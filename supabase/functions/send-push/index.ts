import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

interface ClaimedNotification {
  id: string
  recipient_id: string
  commitment_id: string
  event_type: 'message' | 'status' | 'participant' | 'invitation' | 'reminder'
  reminder_minutes: number | null
}

interface PushSubscriptionRow {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

function response(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status })
}

function notificationContent(notification: ClaimedNotification): { title: string; body: string } {
  if (notification.event_type === 'invitation') {
    return { title: 'Novo convite no Rede', body: 'Abra o aplicativo para ver o convite recebido.' }
  }
  if (notification.event_type === 'reminder') {
    if (notification.reminder_minutes === null) {
      throw new Error('reminder_minutes_missing')
    }
    const when = notification.reminder_minutes >= 60
      ? `${notification.reminder_minutes / 60} ${notification.reminder_minutes === 60 ? 'hora' : 'horas'}`
      : `${notification.reminder_minutes} minutos`
    return { title: 'Lembrete de prazo', body: `Um combinado tem prazo em ${when}. Abra o Rede para ver os detalhes.` }
  }
  return {
    title: notification.event_type === 'message' ? 'Nova atividade no Rede' : 'Combinado atualizado',
    body: 'Abra o aplicativo para ver a atualização.',
  }
}

function webPushStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return null
  const status = error.statusCode
  return typeof status === 'number' ? status : null
}

function isTrustedPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
      return false
    }
    const host = url.hostname.toLowerCase()
    return host === 'fcm.googleapis.com'
      || host === 'updates.push.services.mozilla.com'
      || host === 'web.push.apple.com'
      || host.endsWith('.push.apple.com')
      || host === 'notify.windows.com'
      || host.endsWith('.notify.windows.com')
  } catch {
    return false
  }
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return response({ error: 'method_not_allowed' }, 405)

  const dispatchSecret = Deno.env.get('PUSH_DISPATCH_SECRET')
  if (!dispatchSecret) return response({ error: 'push_dispatch_secret_not_configured' }, 500)
  if (request.headers.get('x-push-dispatch-secret') !== dispatchSecret) {
    return response({ error: 'not_authorized' }, 401)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  let serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (secretKeys) {
    try {
      const keys = JSON.parse(secretKeys) as Record<string, string>
      serviceRoleKey = keys.default ?? serviceRoleKey
    } catch {
      return response({ error: 'supabase_secret_keys_invalid' }, 500)
    }
  }
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY')
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY')
  const vapidSubject = Deno.env.get('VAPID_SUBJECT')
  if (!supabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    return response({ error: 'push_configuration_incomplete' }, 500)
  }

  try {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey)
  } catch {
    return response({ error: 'vapid_configuration_invalid' }, 500)
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: remindersAdded, error: reminderError } = await supabase.rpc('enqueue_due_commitment_reminders')
  if (reminderError) {
    console.error('Unable to queue due commitment reminders')
    return response({ error: 'reminder_enqueue_failed' }, 500)
  }

  const { data: notifications, error: claimError } = await supabase
    .rpc('claim_push_notifications', { p_limit: 50 })
  if (claimError) {
    console.error('Unable to claim push notifications')
    return response({ error: 'notification_claim_failed' }, 500)
  }

  let deliveredCount = 0
  for (const notification of (notifications ?? []) as ClaimedNotification[]) {
    const { data: subscriptions, error: subscriptionsError } = await supabase
      .from('push_subscriptions')
      .select('id,endpoint,p256dh,auth')
      .eq('user_id', notification.recipient_id)
    if (subscriptionsError) {
      console.error('Unable to load push subscriptions')
      return response({ error: 'subscription_load_failed' }, 500)
    }

    let delivered = false
    let retryableFailure = false
    const content = notificationContent(notification)
    const payload = JSON.stringify({
      ...content,
      commitmentId: notification.commitment_id,
    })
    for (const row of subscriptions as PushSubscriptionRow[]) {
      if (!isTrustedPushEndpoint(row.endpoint)) {
        const { error: deleteError } = await supabase
          .from('push_subscriptions')
          .delete()
          .eq('id', row.id)
        if (deleteError) {
          console.error('Unable to remove invalid push subscription')
          return response({ error: 'invalid_subscription_cleanup_failed' }, 500)
        }
        continue
      }

      try {
        await webpush.sendNotification({
          endpoint: row.endpoint,
          keys: { p256dh: row.p256dh, auth: row.auth },
        }, payload, { TTL: 86400, timeout: 10000 })
        delivered = true
      } catch (caught) {
        const statusCode = webPushStatus(caught)
        if (statusCode === 404 || statusCode === 410) {
          const { error: deleteError } = await supabase
            .from('push_subscriptions')
            .delete()
            .eq('id', row.id)
          if (deleteError) {
            console.error('Unable to remove expired push subscription')
            return response({ error: 'expired_subscription_cleanup_failed' }, 500)
          }
        } else {
          retryableFailure = true
          console.error('Push delivery failed', statusCode ?? 'unknown')
        }
      }
    }

    const { error: completionError } = await supabase.rpc('complete_push_notification', {
      p_id: notification.id,
      p_should_retry: retryableFailure && !delivered,
    })
    if (completionError) {
      console.error('Unable to complete push notification')
      return response({ error: 'notification_completion_failed' }, 500)
    }
    if (delivered) deliveredCount += 1
  }

  return response({
    queuedReminders: remindersAdded ?? 0,
    claimedNotifications: notifications?.length ?? 0,
    deliveredNotifications: deliveredCount,
  })
})
