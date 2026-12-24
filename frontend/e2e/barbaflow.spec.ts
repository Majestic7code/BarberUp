import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

const runId = Date.now().toString().slice(-6)
const customer1 = { name: `Cliente E2E ${runId}`, phone: `119${runId}01` }
const customer2 = { name: `Cliente Cancelamento ${runId}`, phone: `119${runId}02` }

let firstReference = ''

async function login(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.locator('#login-email').fill(email)
  await page.locator('#login-password').fill(password)
  await page.getByRole('button', { name: /Entrar no painel/ }).click()
}

async function bookAppointment(page: Page, name: string, phone: string): Promise<string> {
  await page.goto('/b/demo')
  await expect(page.getByRole('heading', { name: 'Barbearia BarbaFlow Demo', level: 1 })).toBeVisible()

  // Etapa 1 — serviço
  await expect(page.getByRole('heading', { name: 'Qual serviço você deseja?' })).toBeVisible()
  await page.locator('.choice-grid .choice-card').first().click()
  await page.getByRole('button', { name: /Continuar/ }).click()

  // Etapa 2 — profissional
  await expect(page.getByRole('heading', { name: 'Com qual profissional?' })).toBeVisible()
  await page.locator('.choice-grid .choice-card').first().click()
  await page.getByRole('button', { name: /Continuar/ }).click()

  // Etapa 3 e 4 — data e horário (percorre os dias até encontrar um horário livre)
  await expect(page.getByRole('heading', { name: 'Escolha o dia' })).toBeVisible()
  const days = page.locator('button.slot-btn')
  const dayCount = await days.count()
  expect(dayCount).toBeGreaterThan(0)
  let slotChosen = false
  for (let i = 0; i < Math.min(dayCount, 12); i += 1) {
    await days.nth(i).click()
    await page.getByRole('button', { name: /Continuar/ }).click()
    await expect(page.getByRole('heading', { name: 'Horários disponíveis' })).toBeVisible()
    const slot = page.locator('.slot-grid .slot-btn').first()
    try {
      await slot.waitFor({ state: 'visible', timeout: 4000 })
      await slot.click()
      slotChosen = true
      break
    } catch {
      await page.getByRole('button', { name: /Voltar/ }).click()
      await expect(page.getByRole('heading', { name: 'Escolha o dia' })).toBeVisible()
    }
  }
  expect(slotChosen).toBe(true)

  // Etapa 5 — dados do cliente
  await expect(page.getByRole('heading', { name: 'Seus dados' })).toBeVisible()
  await page.locator('input[aria-label="Nome completo"]').fill(name)
  await page.locator('input[aria-label="Telefone / WhatsApp"]').fill(phone)
  await page.locator('input[aria-label="E-mail (opcional)"]').fill('cliente.e2e@example.com')
  await page.locator('textarea[aria-label="Observações (opcional)"]').fill('Agendamento criado pelo teste E2E')
  await page.getByRole('button', { name: /Revisar agendamento/ }).click()

  // Etapa 6 — revisão e confirmação
  await expect(page.getByRole('heading', { name: 'Confirme os dados do agendamento' })).toBeVisible()
  await expect(page.locator('.kv')).toContainText(name)
  await page.getByRole('button', { name: /Confirmar agendamento/ }).click()

  // Etapa 7 — sucesso, código e link seguro
  await expect(page.getByRole('heading', { name: 'Agendamento solicitado com sucesso!' })).toBeVisible()
  const reference = (await page.locator('.reference-box').innerText()).trim().split(/\s+/)[0] ?? ''
  expect(reference).toMatch(/^[A-Z2-9]{8}$/)
  const manageLink = await page.locator('input[aria-label="Link de gerenciamento do agendamento"]').inputValue()
  expect(manageLink).toContain('/meus-agendamentos?token=')
  const href = await page.getByRole('link', { name: /Gerenciar meu agendamento/ }).getAttribute('href')
  expect(href).toContain('/meus-agendamentos?token=')
  return reference
}

test('rotas protegidas redirecionam para o login e retornam à origem', async ({ page }) => {
  await page.goto('/app/agenda')
  await expect(page).toHaveURL(/\/login$/)
  await page.locator('#login-email').fill('dono@demo.barbaflow.com')
  await page.locator('#login-password').fill('Demo#Test12345')
  await page.getByRole('button', { name: /Entrar no painel/ }).click()
  await expect(page).toHaveURL(/\/app\/agenda$/)
  await expect(page.getByRole('heading', { name: 'Agenda', level: 1 })).toBeVisible()
})

test('cliente conclui o agendamento online em 7 etapas e recebe código e link seguro', async ({ page }) => {
  firstReference = await bookAppointment(page, customer1.name, customer1.phone)
  expect(firstReference).toHaveLength(8)
})

test('dono acompanha o agendamento na agenda, avança status e registra o pagamento', async ({ page }) => {
  expect(firstReference).not.toBe('')
  await login(page, 'dono@demo.barbaflow.com', 'Demo#Test12345')
  await expect(page).toHaveURL(/\/app$/)
  await expect(page.getByRole('heading', { name: 'Olá, Barbearia BarbaFlow Demo', level: 1 })).toBeVisible()

  const nav = page.locator('nav.nav')
  await nav.getByRole('link', { name: 'Agenda', exact: true }).click()
  await expect(page).toHaveURL(/\/app\/agenda$/)
  await expect(page.getByRole('heading', { name: 'Agenda', level: 1 })).toBeVisible()

  await page.getByRole('button', { name: 'Lista', exact: true }).click()
  await page.locator('input[aria-label="Buscar agendamentos"]').fill(customer1.name)
  const row = page.locator('table.table tbody tr', { hasText: customer1.name }).first()
  await expect(row).toBeVisible()
  await expect(row).toContainText(firstReference)
  await row.click()

  const dialog = page.getByRole('dialog', { name: `Agendamento ${firstReference}` })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('span.badge', { hasText: 'Confirmado' })).toBeVisible()

  await dialog.getByRole('button', { name: 'Iniciar atendimento' }).click()
  const finishButton = dialog.getByRole('button', { name: 'Concluir', exact: true })
  await expect(finishButton).toBeVisible()
  await finishButton.click()

  await expect(dialog.getByText('Registrar pagamento')).toBeVisible()
  const amount = dialog.locator('input[inputmode="decimal"]')
  const placeholder = await amount.getAttribute('placeholder')
  expect(placeholder).toBeTruthy()
  await amount.fill(placeholder || '50,00')
  await dialog.getByRole('button', { name: 'Registrar', exact: true }).click()

  await expect(dialog.getByText('Registrar pagamento')).toHaveCount(0)
  await expect(dialog.locator('span.badge', { hasText: 'Concluído' })).toBeVisible()
  await expect(dialog.locator('.kv')).toContainText('Pago')
  await dialog.getByRole('button', { name: 'Fechar' }).click()
  await expect(dialog).toHaveCount(0)

  // O financeiro reflete o recebimento recém-registrado
  await nav.getByRole('link', { name: 'Financeiro', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Financeiro', level: 1 })).toBeVisible()
  const receivedCard = page
    .locator('.stat-card')
    .filter({ has: page.locator('.stat-label', { hasText: /^Recebido$/ }) })
  await expect(receivedCard).toBeVisible()
  await expect(receivedCard).not.toContainText('R$ 0,00')
  await expect(page.locator('table').getByRole('cell', { name: customer1.name, exact: true }).first()).toBeVisible()
  await expect(page.locator('table').getByRole('cell', { name: firstReference, exact: true }).first()).toBeVisible()
})

test('cliente consulta, edita os próprios dados e cancela o agendamento pelo telefone e código', async ({ page }) => {
  const reference = await bookAppointment(page, customer2.name, customer2.phone)

  await page.getByRole('link', { name: /Gerenciar meu agendamento/ }).click()
  await expect(page).toHaveURL(/\/meus-agendamentos\?token=/)
  const card = page.getByTestId(`appointment-${reference}`)
  await expect(card).toBeVisible()
  await expect(card).toContainText(reference)
  await expect(card).toContainText(customer2.name)
  await expect(card.locator('span.badge', { hasText: 'Confirmado' })).toBeVisible()

  // Editar dados pessoais pelo link seguro
  await card.getByRole('button', { name: /Editar meus dados/ }).click()
  const editDialog = page.getByRole('dialog', { name: 'Editar meus dados' })
  await expect(editDialog).toBeVisible()
  const updatedName = `${customer2.name} Editado`
  await editDialog.locator('input[aria-label="Nome completo"]').fill(updatedName)
  await editDialog.locator('input[aria-label="Novo e-mail"]').fill('cliente.editado@example.com')
  await editDialog.locator('label.checkbox-row input[type="checkbox"]').nth(1).check()
  await editDialog.getByRole('button', { name: /Salvar dados/ }).click()
  await expect(editDialog).toHaveCount(0)
  await expect(card).toContainText(updatedName)

  // Cancelar pelo link seguro
  await card.getByRole('button', { name: /Cancelar agendamento/ }).click()
  const cancelDialog = page.getByRole('dialog', { name: 'Cancelar agendamento' })
  await expect(cancelDialog).toBeVisible()
  await cancelDialog.locator('textarea[aria-label="Motivo do cancelamento"]').fill('Imprevisto no trabalho')
  await cancelDialog.getByRole('button', { name: /Confirmar cancelamento/ }).click()
  await expect(cancelDialog).toHaveCount(0)
  await expect(card.locator('span.badge', { hasText: 'Cancelado' })).toBeVisible()
  await expect(card.getByRole('button', { name: /Cancelar agendamento/ })).toHaveCount(0)

  // Consultar pelo telefone + código (rotaciona o link seguro)
  await page.getByRole('button', { name: /Consultar outros agendamentos pelo telefone/ }).click()
  await expect(page.locator('input[aria-label="Telefone"]')).toBeVisible()
  await page.locator('input[aria-label="Telefone"]').fill(customer2.phone)
  await page.locator('input[aria-label="Código do agendamento"]').fill(reference)
  await page.getByRole('button', { name: /Consultar agendamentos/ }).click()

  const lookedUpCard = page.getByTestId(`appointment-${reference}`)
  await expect(lookedUpCard).toBeVisible()
  await expect(lookedUpCard).toContainText(updatedName)
  await expect(lookedUpCard.locator('span.badge', { hasText: 'Cancelado' })).toBeVisible()
})

test('superadmin acessa o painel da plataforma, consulta gestão e salva configurações', async ({ page }) => {
  await login(page, 'super@barbaflow.com', 'Super#Test12345')
  await expect(page).toHaveURL(/\/plataforma$/)
  await expect(page.getByRole('heading', { name: 'Visão geral da plataforma', level: 1 })).toBeVisible()
  await expect(page.locator('.stat-card').first()).toBeVisible()

  const nav = page.locator('nav.nav')

  await nav.getByRole('link', { name: 'Barbearias', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Barbearias', level: 1 })).toBeVisible()
  await expect(page.locator('table').getByText('Barbearia BarbaFlow Demo').first()).toBeVisible()

  await nav.getByRole('link', { name: 'Planos', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Planos', level: 1 })).toBeVisible()
  await expect(page.getByText('Profissional', { exact: true }).first()).toBeVisible()

  await nav.getByRole('link', { name: 'Assinaturas', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Assinaturas e pagamentos', level: 1 })).toBeVisible()
  await expect(page.locator('table').getByText('Barbearia BarbaFlow Demo').first()).toBeVisible()

  await nav.getByRole('link', { name: 'Usuários', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Usuários', level: 1 })).toBeVisible()
  await expect(page.locator('table').getByText('dono@demo.barbaflow.com').first()).toBeVisible()
  await expect(page.locator('table').getByText('super@barbaflow.com').first()).toBeVisible()

  await nav.getByRole('link', { name: 'Auditoria', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Auditoria da plataforma', level: 1 })).toBeVisible()
  await expect(page.locator('table tbody tr').first()).toBeVisible()
  await expect(page.locator('table').getByText('Login realizado').first()).toBeVisible()

  await nav.getByRole('link', { name: 'Configurações', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Configurações da plataforma', level: 1 })).toBeVisible()
  const nameInput = page.locator('form input.input').first()
  await expect(nameInput).toBeVisible()
  await nameInput.fill('BarbaFlow E2E')
  await page.locator('form input[type="email"]').fill('suporte@barbaflow.com')
  await page.getByRole('button', { name: /Salvar configurações/ }).click()
  await expect(page.locator('.toast').getByText('Configurações da plataforma salvas')).toBeVisible()
  await expect(nameInput).toHaveValue('BarbaFlow E2E')
})
