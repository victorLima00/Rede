import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

export const supabaseConfigured = Boolean(url && publishableKey)
export const supabase = supabaseConfigured
  ? createClient(url!, publishableKey!, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return 'Não foi possível concluir. Tente novamente.'
}

export function friendlyError(error: unknown): string {
  const message = errorMessage(error).toLowerCase()
  if (message.includes('invalid login credentials') || message.includes('invalid_credentials')) {
    return 'E-mail ou senha inválidos.'
  }
  if (message.includes('email not confirmed')) {
    return 'Confirme seu e-mail pelo link enviado antes de entrar.'
  }
  if (message.includes('rate limit') || message.includes('too many requests') || message.includes('429')) {
    return 'Muitas tentativas. Aguarde um pouco antes de tentar novamente.'
  }
  if (message.includes('failed to fetch') || message.includes('network') || !navigator.onLine) {
    return 'Sem conexão. Confira a internet e tente novamente.'
  }
  if (message.includes('space_full')) return 'Este espaço já tem duas pessoas.'
  if (message.includes('already_in_space')) return 'Sua conta já está vinculada a um espaço.'
  if (message.includes('invite_expired')) return 'Este convite expirou. Peça um novo convite.'
  if (message.includes('invite_revoked')) return 'Este convite foi cancelado. Peça um novo convite.'
  if (message.includes('invite_used')) return 'Este convite já foi utilizado. Peça um novo convite.'
  if (message.includes('invite_invalid')) return 'Este convite não é válido. Confira o link recebido.'
  if (message.includes('invalid_transition')) return 'O combinado mudou. Atualize a tela e tente novamente.'
  if (message.includes('not_authorized')) return 'Sua conta não pode realizar esta ação.'
  if (message.includes('due_date_must_be_future')) return 'Escolha uma data e horário futuros.'
  if (message.includes('invalid_text')) return 'O texto deve ter entre 1 e 200 caracteres.'
  if (message.includes('invalid_message')) return 'A mensagem deve ter entre 1 e 500 caracteres.'
  if (message.includes('commitment_closed')) return 'Este combinado foi finalizado e não aceita novas mensagens.'
  return 'Não foi possível concluir. Tente novamente.'
}
