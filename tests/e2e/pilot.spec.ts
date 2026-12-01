import { expect, test } from '@playwright/test'

const emailA = process.env.E2E_USER_A_EMAIL
const passwordA = process.env.E2E_USER_A_PASSWORD
const emailB = process.env.E2E_USER_B_EMAIL
const passwordB = process.env.E2E_USER_B_PASSWORD

test('duas contas entram por convite e confirmam um combinado', async ({ browser, baseURL }) => {
  if (!emailA || !passwordA || !emailB || !passwordB) {
    throw new Error('Configure duas contas de teste confirmadas em E2E_USER_A_EMAIL/PASSWORD e E2E_USER_B_EMAIL/PASSWORD.')
  }
  if (!baseURL) throw new Error('Configure a URL do app em PLAYWRIGHT_BASE_URL ou use o servidor local.')

  const contextA = await browser.newContext()
  const pageA = await contextA.newPage()
  await pageA.goto(baseURL)
  await pageA.getByLabel('E-mail').fill(emailA)
  await pageA.getByLabel('Senha').fill(passwordA)
  await pageA.getByRole('button', { name: 'Entrar', exact: true }).click()
  await expect(pageA.getByRole('heading', { name: 'Comece seu espaço' })).toBeVisible()
  await pageA.getByRole('button', { name: 'Criar espaço' }).click()
  await pageA.getByRole('button', { name: 'Criar espaço' }).click()
  await expect(pageA.getByText('Aguardando a outra pessoa. Combinados ficam desabilitados até ela entrar.')).toBeVisible()
  await pageA.getByRole('button', { name: 'Criar convite' }).click()
  const inviteUrl = await pageA.getByLabel('Link de uso único (48 horas)').inputValue()

  const contextB = await browser.newContext()
  const pageB = await contextB.newPage()
  await pageB.goto(inviteUrl)
  await pageB.getByLabel('E-mail').fill(emailB)
  await pageB.getByLabel('Senha').fill(passwordB)
  await pageB.getByRole('button', { name: 'Entrar', exact: true }).click()
  await pageB.getByRole('button', { name: 'Entrar neste espaço' }).click()
  await expect(pageB.getByText('Novo combinado')).toBeVisible()

  await pageA.bringToFront()
  await pageA.getByRole('button', { name: 'Atualizar' }).click()
  await expect(pageA.getByText('Novo combinado')).toBeVisible()
  await pageA.getByRole('button', { name: 'Novo combinado' }).click()
  await pageA.getByLabel('O que você precisa combinar?').fill('Você consegue receber a encomenda amanhã?')
  await pageA.getByLabel('Para quem?').selectOption({ index: 1 })
  await pageA.getByRole('button', { name: 'Criar combinado' }).click()
  await expect(pageA.getByText('Aguardando resposta')).toBeVisible()

  await pageB.bringToFront()
  await expect(pageB.getByText('Você consegue receber a encomenda amanhã?')).toBeVisible()
  await pageB.getByRole('button', { name: 'Abrir conversa: Você consegue receber a encomenda amanhã?' }).click()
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
