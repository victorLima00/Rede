import { expect, test, type Page } from '@playwright/test'

const emailA = process.env.E2E_USER_A_EMAIL
const passwordA = process.env.E2E_USER_A_PASSWORD
const emailB = process.env.E2E_USER_B_EMAIL
const passwordB = process.env.E2E_USER_B_PASSWORD

test('contatos criam e confirmam um combinado pela conversa', async ({ browser, baseURL }) => {
  if (!emailA || !passwordA || !emailB || !passwordB) {
    throw new Error('Configure duas contas de teste confirmadas em E2E_USER_A_EMAIL/PASSWORD e E2E_USER_B_EMAIL/PASSWORD.')
  }
  if (!baseURL) throw new Error('Configure a URL do app em PLAYWRIGHT_BASE_URL ou use o servidor local.')

  const contextA = await browser.newContext()
  const pageA = await contextA.newPage()
  await pageA.goto(baseURL)
  async function dismissPushPromptIfVisible(page: Page) {
    const prompt = page.getByRole('dialog', { name: 'Ativar notificações?' })
    try {
      await prompt.waitFor({ state: 'visible', timeout: 750 })
    } catch {
      return
    }
    await page.getByRole('button', { name: 'Agora não' }).click()
  }
  await pageA.getByLabel('E-mail').fill(emailA)
  await pageA.getByLabel('Senha').fill(passwordA)
  await pageA.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(pageA.getByRole('heading', { name: 'Combinados' })).toBeVisible()
  await dismissPushPromptIfVisible(pageA)
  await pageA.getByRole('button', { name: 'Contatos' }).click()
  await pageA.getByRole('button', { name: 'Convidar por link' }).click()
  const inviteUrl = await pageA.getByLabel('Link de uso único (48 horas)').inputValue()

  const contextB = await browser.newContext()
  const pageB = await contextB.newPage()
  await pageB.goto(inviteUrl)
  await pageB.getByLabel('E-mail').fill(emailB)
  await pageB.getByLabel('Senha').fill(passwordB)
  await pageB.getByRole('button', { name: 'Entrar', exact: true }).click()
  await dismissPushPromptIfVisible(pageB)
  await pageB.getByRole('button', { name: 'Aceitar convite' }).click()
  await expect(pageB.getByText('Contato adicionado. Seus combinados estarão disponíveis após atualizar.')).toBeVisible()

  await pageA.bringToFront()
  await pageA.getByRole('button', { name: 'Atualizar' }).click()
  await expect(pageA.getByRole('heading', { name: /^Contatos \(\d+\)$/ })).toBeVisible()
  await pageA.getByRole('button', { name: 'Combinados' }).click()
  await pageA.getByRole('button', { name: 'Novo combinado' }).click()
  await pageA.getByLabel('O que você precisa combinar?').fill('Você consegue receber a encomenda amanhã?')
  await pageA.locator('input[name="recipientIds"]').check()
  await pageA.getByRole('button', { name: 'Continuar' }).click()
  await pageA.getByRole('button', { name: 'Criar combinado' }).click()
  await expect(pageA.getByText('Aguardando resposta')).toBeVisible()

  await pageB.bringToFront()
  await pageB.getByRole('button', { name: 'Atualizar' }).click()
  await dismissPushPromptIfVisible(pageB)
  await expect(pageB.getByText('Você consegue receber a encomenda amanhã?')).toBeVisible()
  await pageB.getByRole('button', { name: 'Abrir conversa: Você consegue receber a encomenda amanhã?' }).click()
  const commitmentPushPrompt = pageB.getByRole('dialog', { name: 'Notificações deste combinado' })
  try {
    await commitmentPushPrompt.waitFor({ state: 'visible', timeout: 750 })
  } catch {
    // The test conversation may already have saved notification preferences.
  }
  if (await commitmentPushPrompt.isVisible()) await pageB.getByRole('button', { name: 'Agora não' }).click()
  await pageB.getByLabel('Escreva uma mensagem (até 500 caracteres)').fill('Sim, vou receber.')
  await pageB.getByRole('button', { name: 'Enviar' }).click()
  await expect(pageA.getByText('Sim, vou receber.')).toBeVisible()
  await pageB.getByRole('button', { name: 'Confirmar' }).click()
  await expect(pageB.getByText('Confirmado')).toBeVisible()

  await pageA.bringToFront()
  await expect(pageA.getByText('Confirmado')).toBeVisible()
  await contextA.close()
  await contextB.close()
})
