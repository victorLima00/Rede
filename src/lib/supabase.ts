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
  if (message.includes('current_password_invalid')) return 'A senha atual está incorreta.'
  if (message.includes('invalid_profile_name')) return 'O nome do perfil deve ter de 1 a 50 caracteres.'
  if (message.includes('invalid_profile_description')) return 'A descrição deve ter até 500 caracteres.'
  if (message.includes('profile_not_found')) return 'Não foi possível encontrar seu perfil. Atualize os dados e tente novamente.'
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
  if (message.includes('contacts_required')) return 'Crie um combinado somente com contatos que já aceitaram seu pedido.'
  if (message.includes('invalid_recipients')) return 'Selecione pelo menos um contato válido que ainda não participe deste combinado.'
  if (message.includes('contact_request_not_found')) return 'Este pedido não está mais disponível. Atualize a tela e tente novamente.'
  if (message.includes('commitment_invite_not_found')) return 'Este convite não está mais disponível. Atualize a conversa.'
  if (message.includes('invite_self')) return 'Você não pode aceitar seu próprio convite.'
  if (message.includes('não encontramos uma conta')) return 'Não encontramos uma conta cadastrada com esse e-mail.'
  if (message.includes('invite_expired')) return 'Este convite expirou. Peça um novo convite.'
  if (message.includes('invite_revoked')) return 'Este convite foi cancelado. Peça um novo convite.'
  if (message.includes('invite_used')) return 'Este convite já foi utilizado. Peça um novo convite.'
  if (message.includes('invite_invalid')) return 'Este convite não é válido. Confira o link recebido.'
  if (message.includes('invalid_transition')) return 'O combinado mudou. Atualize a tela e tente novamente.'
  if (message.includes('invalid_reminder_periods')) return 'Selecione apenas períodos de lembrete disponíveis.'
  if (message.includes('invalid_notification_preferences')) return 'Revise as preferências de notificação e tente novamente.'
  if (message.includes('invalid_due_date')) return 'Escolha uma data e horário futuros.'
  if (message.includes('deadline_unchanged')) return 'Escolha um prazo diferente do prazo atual.'
  if (message.includes('no_other_active_participants')) return 'É necessário haver outro participante ativo para propor um prazo.'
  if (message.includes('proposal_already_answered')) return 'Você já respondeu a esta proposta. Atualize a conversa.'
  if (message.includes('proposal_not_available')) return 'Esta proposta não está mais disponível. Atualize a conversa.'
  if (message.includes('proposal_not_found')) return 'A proposta não foi encontrada. Atualize a conversa.'
  if (message.includes('not_authorized')) return 'Sua conta não pode realizar esta ação.'
  if (message.includes('due_date_must_be_future')) return 'Escolha uma data e horário futuros.'
  if (message.includes('invalid_text')) return 'O texto deve ter entre 1 e 200 caracteres.'
  if (message.includes('invalid_message')) return 'A mensagem deve ter entre 1 e 500 caracteres.'
  if (message.includes('commitment_closed')) return 'Este combinado foi finalizado e não aceita novas mensagens.'
  return 'Não foi possível concluir. Tente novamente.'
}
