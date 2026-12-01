import { useState, type FormEvent } from 'react'
import { changeMyPassword, deleteMyAccount, saveMyProfile } from '../lib/api'
import { PushSettings } from './PushSettings'
import { characterLength, type UserProfile } from '../lib/domain'
import { friendlyError } from '../lib/supabase'

export function ProfileSettings({
  profile,
  email,
  isOnline,
  online,
  presenceError,
  onSaved,
  onAccountDeleted,
}: {
  profile: UserProfile
  email: string
  isOnline: boolean
  online: boolean
  presenceError: string
  onSaved: () => Promise<boolean>
  onAccountDeleted: () => Promise<void>
}) {
  const [displayName, setDisplayName] = useState(profile.display_name)
  const [description, setDescription] = useState(profile.description)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [changingPassword, setChangingPassword] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [profileNotice, setProfileNotice] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [passwordNotice, setPasswordNotice] = useState('')
  const [accountPassword, setAccountPassword] = useState('')
  const [accountConfirmation, setAccountConfirmation] = useState('')
  const [deletingAccount, setDeletingAccount] = useState(false)
  const [accountError, setAccountError] = useState('')

  async function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const safeName = displayName.trim()
    const safeDescription = description.trim()
    if (characterLength(safeName) < 1 || characterLength(safeName) > 50) {
      setProfileError('O nome do perfil deve ter de 1 a 50 caracteres.')
      return
    }
    if (characterLength(safeDescription) > 500) {
      setProfileError('A descrição deve ter até 500 caracteres.')
      return
    }

    setProfileError('')
    setProfileNotice('')
    setSavingProfile(true)
    try {
      await saveMyProfile(safeName, safeDescription)
      setDisplayName(safeName)
      setDescription(safeDescription)
      await onSaved()
      setProfileNotice('Perfil atualizado.')
    } catch (caught) {
      setProfileError(friendlyError(caught))
    } finally {
      setSavingProfile(false)
    }
  }

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (currentPassword.length === 0) {
      setPasswordError('Informe sua senha atual.')
      return
    }
    if (newPassword.length < 8) {
      setPasswordError('A nova senha precisa ter pelo menos 8 caracteres.')
      return
    }
    if (newPassword === currentPassword) {
      setPasswordError('Escolha uma senha diferente da atual.')
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('A confirmação não corresponde à nova senha.')
      return
    }

    setPasswordError('')
    setPasswordNotice('')
    setChangingPassword(true)
    try {
      await changeMyPassword(currentPassword, newPassword)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setPasswordNotice('Senha atualizada.')
    } catch (caught) {
      setPasswordError(friendlyError(caught))
    } finally {
      setChangingPassword(false)
    }
  }

  async function submitAccountDeletion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (accountConfirmation !== 'EXCLUIR') {
      setAccountError('Digite EXCLUIR exatamente como aparece para confirmar.')
      return
    }
    if (!accountPassword) {
      setAccountError('Informe sua senha atual.')
      return
    }

    setAccountError('')
    setDeletingAccount(true)
    try {
      await deleteMyAccount(accountPassword)
      await onAccountDeleted()
    } catch (caught) {
      setAccountError(friendlyError(caught))
    } finally {
      setDeletingAccount(false)
    }
  }

  return (
    <div className="profile-settings">
      <section className="panel profile-panel" aria-labelledby="profile-details-title">
        <p className="eyebrow">SEUS DADOS</p>
        <h2 id="profile-details-title">Perfil do usuário</h2>
        <form className="form-panel profile-form" onSubmit={(event) => void submitProfile(event)}>
          <label htmlFor="profile-name">Nome do perfil
            <input
              id="profile-name"
              value={displayName}
              onChange={(event) => setDisplayName(event.currentTarget.value)}
              maxLength={100}
              autoComplete="name"
              required
            />
          </label>
          <label htmlFor="profile-email">E-mail
            <input id="profile-email" type="email" value={email} readOnly />
          </label>
          <p className="field-hint">O e-mail da conta não pode ser alterado por aqui.</p>
          <label htmlFor="profile-description">Descrição
            <textarea
              id="profile-description"
              value={description}
              onChange={(event) => setDescription(event.currentTarget.value)}
              maxLength={1000}
              rows={4}
              placeholder="Conte um pouco sobre você"
            />
          </label>
          <p className="field-hint">Até 500 caracteres. Sua descrição fica visível para contatos aceitos.</p>
          <div className={`profile-presence${isOnline ? ' is-online' : ''}`} role="status">
            <span className="presence-indicator" aria-hidden="true" />
            <span>Status: {isOnline ? 'Online' : 'Offline'}</span>
            <small>Atualizado automaticamente enquanto você usa o app.</small>
          </div>
          {presenceError && <p className="message message-error" role="alert">Não foi possível atualizar seu status: {presenceError}</p>}
          <p className="field-hint">A foto de perfil ficará disponível futuramente.</p>
          {profileError && <p className="message message-error" role="alert">{profileError}</p>}
          {profileNotice && <p className="message message-notice" role="status">{profileNotice}</p>}
          <button className="button button-primary" type="submit" disabled={!online || savingProfile}>
            {savingProfile ? 'Salvando…' : 'Salvar perfil'}
          </button>
        </form>
      </section>

      <section className="panel phone-panel" aria-labelledby="phone-title">
        <p className="eyebrow">TEMPORARIAMENTE INDISPONÍVEL</p>
        <h2 id="phone-title">Número de celular</h2>
        <p className="field-hint">O cadastro será reativado quando a confirmação de telefone estiver disponível sem SMS pago.</p>
        <button className="button button-quiet" type="button" disabled>Indisponível temporariamente</button>
      </section>

      <PushSettings online={online} />

      <section className="panel password-panel" aria-labelledby="password-title">
        <p className="eyebrow">SEGURANÇA</p>
        <h2 id="password-title">Trocar senha</h2>
        <form className="form-panel profile-form" onSubmit={(event) => void submitPassword(event)}>
          <label htmlFor="current-password">Senha atual
            <input
              id="current-password"
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.currentTarget.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <label htmlFor="new-password">Nova senha
            <input
              id="new-password"
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.currentTarget.value)}
              autoComplete="new-password"
              minLength={8}
              required
            />
          </label>
          <label htmlFor="confirm-password">Confirme a nova senha
            <input
              id="confirm-password"
              type="password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.currentTarget.value)}
              autoComplete="new-password"
              minLength={8}
              required
            />
          </label>
          <p className="field-hint">Use pelo menos 8 caracteres. Sua senha atual será confirmada antes da troca.</p>
          {passwordError && <p className="message message-error" role="alert">{passwordError}</p>}
          {passwordNotice && <p className="message message-notice" role="status">{passwordNotice}</p>}
          <button className="button button-secondary" type="submit" disabled={!online || changingPassword}>
            {changingPassword ? 'Atualizando…' : 'Atualizar senha'}
          </button>
        </form>
      </section>

      <section className="panel account-deletion-panel" aria-labelledby="account-deletion-title">
        <p className="eyebrow">AÇÃO PERMANENTE</p>
        <h2 id="account-deletion-title">Excluir conta</h2>
        <p>
          Sua conta, perfil, contatos e inscrições de notificações push serão removidos permanentemente.
          Mensagens e combinados compartilhados serão preservados com o nome “Conta excluída”.
        </p>
        <p>
          Combinados em andamento criados por você serão cancelados e os participantes notificados.
          Em conversas individuais, o criador poderá cancelar; em grupos, sua resposta deixa de ser necessária.
        </p>
        <form className="form-panel profile-form" onSubmit={(event) => void submitAccountDeletion(event)}>
          <label htmlFor="account-deletion-password">Senha atual
            <input
              id="account-deletion-password"
              type="password"
              value={accountPassword}
              onChange={(event) => setAccountPassword(event.currentTarget.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <label htmlFor="account-deletion-confirmation">Digite EXCLUIR para confirmar
            <input
              id="account-deletion-confirmation"
              value={accountConfirmation}
              onChange={(event) => setAccountConfirmation(event.currentTarget.value)}
              autoComplete="off"
              required
            />
          </label>
          {accountError && <p className="message message-error" role="alert">{accountError}</p>}
          <button
            className="button button-danger"
            type="submit"
            disabled={!online || deletingAccount || accountConfirmation !== 'EXCLUIR' || !accountPassword}
          >
            {deletingAccount ? 'Excluindo conta…' : 'Excluir minha conta'}
          </button>
        </form>
      </section>
    </div>
  )
}
