import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

const runId = Date.now().toString().slice(-6)
const customer1 = { name: `Cliente E2E ${runId}`, phone: `119${runId}01` }
const customer2 = { name: `Cliente Cancelamento ${runId}`, phone: `119${runId}02` }
const clientAccount = {
  name: `Conta Cliente ${runId}`,
  email: `cliente.${runId}@example.com`,
  phone: `119${runId}03`,
  password: 'Cliente#Test12345',
}
const ownerEmail = 'dono@demo.barbaflow.com'
const barberEmail = 'barbeiro@demo.barbaflow.com'
const demoPassword = 'Demo#Test12345'

let firstReference = ''
let clientReference = ''

async function login(page: Page, email: string, password: string) {
  await page.goto('/login')
  await page.locator('#login-email').fill(email)
  await page.locator('#login-password').fill(password)
  await page.getByRole('button', { name: /Entrar no painel/ }).click()
}

async function chooseFirstAvailableSlot(page: Page) {
  await expect(page.getByRole('heading', { name: 'Escolha o dia' })).toBeVisible()
  const days = page.locator('button.slot-btn')
  const dayCount = await days.count()
  expect(dayCount).toBeGreaterThan(0)
  const slot = page.locator('.slot-grid .slot-btn').first()
  const empty = page.getByText('Nenhum horário livre nesta data')
  // Começa a partir do segundo dia para garantir que o horário esteja além do
  // prazo mínimo de cancelamento/remarcação da barbearia demo (2h).
  for (let i = 1; i < Math.min(dayCount, 13); i += 1) {
    await days.nth(i).click()
    await page.getByRole('button', { name: /Continuar/ }).click()
    await expect(page.getByRole('heading', { name: 'Horários disponíveis' })).toBeVisible()
    await expect(slot.or(empty).first()).toBeVisible()
    if ((await slot.count()) > 0) {
      await slot.click()
      return
    }
    await page.getByRole('button', { name: /Voltar/ }).click()
    await expect(page.getByRole('heading', { name: 'Escolha o dia' })).toBeVisible()
  }
  throw new Error('Nenhum horário disponível encontrado em 12 dias')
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

  // Etapa 3 e 4 — data e horário
  await chooseFirstAvailableSlot(page)

  // Etapa 5 — dados do cliente
  await expect(page.getByRole('heading', { name: 'Seus dados' })).toBeVisible()
  await page.locator('input[aria-label="Nome completo"]').fill(name)
  await page.locator('input[aria-label="Telefone"]').fill(phone)
  await page.locator('input[aria-label="E-mail (opcional)"]').fill('cliente.e2e@example.com')
  await page.locator('textarea[aria-label="Observações (opcional)"]').fill('Agendamento criado pelo teste E2E')
  await page.getByRole('button', { name: /Revisar agendamento/ }).click()

  // Etapa 6 — revisão e confirmação
  await expect(page.getByRole('heading', { name: 'Confirme os dados do agendamento' })).toBeVisible()
  await expect(page.getByText('E-mail: autorizado')).toBeVisible()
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

async function signUpClient(page: Page) {
  await page.goto('/cliente/cadastro')
  await page.locator('#client-register-name').fill(clientAccount.name)
  await page.locator('#client-register-email').fill(clientAccount.email)
  await page.locator('#client-register-phone').fill(clientAccount.phone)
  await page.locator('#client-register-password').fill(clientAccount.password)
  await page.locator('#client-register-confirm').fill(clientAccount.password)
  await page.getByRole('button', { name: /Criar minha conta/ }).click()
}

test('landing separa os dois caminhos: cliente e barbeiro', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /Menos telefone tocando/ })).toBeVisible()
  await expect(page.getByTestId('landing-client-cta')).toBeVisible()
  await expect(page.getByTestId('landing-client-cta')).toContainText('Sou cliente — Agendar atendimento')
  await expect(page.getByTestId('landing-barber-cta')).toBeVisible()
  await expect(page.getByTestId('landing-barber-cta')).toContainText('Sou barbeiro — Acessar minha barbearia')
  await expect(page.locator('.audience-client')).toBeVisible()
  await expect(page.locator('.audience-barber')).toBeVisible()

  await page.getByTestId('landing-client-cta').click()
  await expect(page).toHaveURL(/\/cliente\/login$/)
  await expect(page.getByRole('heading', { name: 'Entrar na minha conta' })).toBeVisible()

  await page.goto('/')
  await page.getByTestId('landing-barber-cta').click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: 'Painel da barbearia' })).toBeVisible()
})

test('rotas protegidas redirecionam para o login correto e retornam à origem', async ({ page }) => {
  await page.goto('/cliente')
  await expect(page).toHaveURL(/\/cliente\/login$/)

  await page.goto('/app/agenda')
  await expect(page).toHaveURL(/\/login$/)
  await page.locator('#login-email').fill(ownerEmail)
  await page.locator('#login-password').fill(demoPassword)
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
  await login(page, ownerEmail, demoPassword)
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

test('cadastro de cliente cria conta, faz login automático e isola o acesso ao painel', async ({ page }) => {
  await signUpClient(page)
  await expect(page).toHaveURL(/\/cliente$/)
  await expect(page.getByRole('heading', { name: `Olá, ${clientAccount.name.split(' ')[0]}` })).toBeVisible()
  await expect(page.getByText('Você ainda não tem horários futuros')).toBeVisible()

  // Usuário autenticado que volta à landing é redirecionado para sua área
  await page.goto('/')
  await expect(page).toHaveURL(/\/cliente$/)
  await page.goto('/cliente/login')
  await expect(page).toHaveURL(/\/cliente$/)

  // Conta de cliente não acessa painel da barbearia nem plataforma
  await page.goto('/app')
  await expect(page).toHaveURL(/\/cliente$/)
  await page.goto('/plataforma')
  await expect(page).toHaveURL(/\/cliente$/)

  await page.locator('button[aria-label="Sair"]').click()
  await expect(page).toHaveURL(/\/cliente\/login$/)
})

test('cliente faz login, agenda pela conta, recebe notificações e cancela o horário', async ({ page }) => {
  await page.goto('/cliente/login')
  await page.locator('#client-login-email').fill(clientAccount.email)
  await page.locator('#client-login-password').fill(clientAccount.password)
  await page.getByRole('button', { name: /Entrar na minha conta/ }).click()
  await expect(page).toHaveURL(/\/cliente$/)
  await expect(page.getByRole('heading', { name: `Olá, ${clientAccount.name.split(' ')[0]}` })).toBeVisible()

  // Agendar pela conta do cliente
  await page.goto('/cliente/agendar?barbearia=demo')
  await expect(page.getByRole('heading', { name: 'Agendar em Barbearia BarbaFlow Demo' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Qual serviço você deseja?' })).toBeVisible()
  await page.locator('.choice-grid .choice-card').first().click()
  await page.getByRole('button', { name: /Continuar/ }).click()

  await expect(page.getByRole('heading', { name: 'Com qual profissional?' })).toBeVisible()
  await page.locator('.choice-grid .choice-card').first().click()
  await page.getByRole('button', { name: /Continuar/ }).click()

  await chooseFirstAvailableSlot(page)
  await page.getByRole('button', { name: /Revisar agendamento/ }).click()
  await expect(page.getByRole('heading', { name: 'Confirme os dados do agendamento' })).toBeVisible()
  await page.locator('textarea[aria-label="Observações (opcional)"]').fill('Horário reservado pela conta do cliente no E2E')
  await page.getByRole('button', { name: /Confirmar agendamento/ }).click()

  const success = page.getByTestId('client-booking-success')
  await expect(success).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Agendamento solicitado com sucesso!' })).toBeVisible()
  clientReference = (await page.locator('.reference-box').innerText()).trim().split(/\s+/)[0] ?? ''
  expect(clientReference).toMatch(/^[A-Z2-9]{8}$/)

  await page.getByRole('link', { name: /Ver meus agendamentos/ }).click()
  await expect(page).toHaveURL(/\/cliente$/)
  const card = page.getByTestId(`client-appointment-${clientReference}`)
  await expect(card).toBeVisible()
  await expect(card).toContainText(clientReference)
  await expect(card.locator('span.badge', { hasText: 'Confirmado' })).toBeVisible()

  // Notificação in-app de confirmação do agendamento
  const nav = page.locator('nav.nav')
  await nav.getByRole('link', { name: /Notificações/ }).click()
  await expect(page).toHaveURL(/\/cliente\/notificacoes$/)
  await expect(page.getByRole('heading', { name: 'Notificações', level: 1 })).toBeVisible()
  const confirmedItem = page.locator('.notification-item', { hasText: 'Agendamento confirmado' }).first()
  await expect(confirmedItem).toBeVisible()
  await expect(confirmedItem).toContainText('Nova')
  await confirmedItem.getByRole('button', { name: /Marcar como lida/ }).click()
  await expect(confirmedItem).toContainText('Lida')

  // Cancelar o agendamento respeitando as regras da barbearia
  await nav.getByRole('link', { name: 'Meus agendamentos', exact: true }).click()
  await expect(page).toHaveURL(/\/cliente$/)
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: /Cancelar agendamento/ }).click()
  const cancelDialog = page.getByRole('dialog', { name: 'Cancelar agendamento' })
  await expect(cancelDialog).toBeVisible()
  await cancelDialog.locator('textarea[aria-label="Motivo do cancelamento"]').fill('Compromisso surgiu no trabalho')
  await cancelDialog.getByRole('button', { name: /Confirmar cancelamento/ }).click()
  await expect(cancelDialog).toHaveCount(0)
  await expect(card.locator('span.badge', { hasText: 'Cancelado' })).toBeVisible()
  await expect(card.getByRole('button', { name: /Cancelar agendamento/ })).toHaveCount(0)

  // Notificação in-app de cancelamento
  await nav.getByRole('link', { name: /Notificações/ }).click()
  await expect(page).toHaveURL(/\/cliente\/notificacoes$/)
  const cancelledItem = page.locator('.notification-item', { hasText: 'Agendamento cancelado' }).first()
  await expect(cancelledItem).toBeVisible()
  await expect(cancelledItem).toContainText('Nova')

  await page.locator('button[aria-label="Sair"]').click()
  await expect(page).toHaveURL(/\/cliente\/login$/)
})

test('login da equipe é separado do login de cliente e redireciona cada perfil', async ({ page }) => {
  // Conta da equipe não entra pela área do cliente
  await page.goto('/cliente/login')
  await page.locator('#client-login-email').fill(ownerEmail)
  await page.locator('#client-login-password').fill(demoPassword)
  await page.getByRole('button', { name: /Entrar na minha conta/ }).click()
  const alert = page.getByRole('alert')
  await expect(alert).toBeVisible()
  await expect(alert).toContainText('Use o acesso da equipe')
  await expect(page).toHaveURL(/\/cliente\/login$/)

  // Conta de cliente no login da equipe é encaminhada para a área do cliente
  await login(page, clientAccount.email, clientAccount.password)
  await expect(page).toHaveURL(/\/cliente$/)
  await expect(page.getByRole('heading', { name: `Olá, ${clientAccount.name.split(' ')[0]}` })).toBeVisible()
  await page.locator('button[aria-label="Sair"]').click()
  await expect(page).toHaveURL(/\/cliente\/login$/)

  // Dono entra e vai para o painel da barbearia
  await login(page, ownerEmail, demoPassword)
  await expect(page).toHaveURL(/\/app$/)
  await expect(page.getByRole('heading', { name: 'Olá, Barbearia BarbaFlow Demo', level: 1 })).toBeVisible()
})

test('barbeiro acessa o painel com permissões restritas e consulta sua central in-app', async ({ page }) => {
  await login(page, barberEmail, demoPassword)
  await expect(page).toHaveURL(/\/app$/)
  await expect(page.getByRole('heading', { name: 'Olá, Barbearia BarbaFlow Demo', level: 1 })).toBeVisible()

  const nav = page.locator('nav.nav')
  await expect(nav.getByRole('link', { name: /Notificações/ })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Financeiro', exact: true })).toHaveCount(0)
  await expect(nav.getByRole('link', { name: 'Configurações', exact: true })).toHaveCount(0)
  await expect(nav.getByRole('link', { name: 'Auditoria', exact: true })).toHaveCount(0)

  await nav.getByRole('link', { name: /Notificações/ }).click()
  await expect(page).toHaveURL(/\/app\/notificacoes$/)
  await expect(page.getByRole('heading', { name: 'Notificações', level: 1 })).toBeVisible()
  await expect(page.getByText('Sua central de avisos')).toBeVisible()
  await expect(page.getByRole('tab', { name: /Envios e fila/ })).toHaveCount(0)

  const item = page.locator('.notification-item', { hasText: 'Novo agendamento' }).first()
  await expect(item).toBeVisible()
  const markButton = item.getByRole('button', { name: /Marcar como lida/ })
  if ((await markButton.count()) > 0) {
    await markButton.click()
    await expect(item).toContainText('Lida')
  }

  // Agenda do barbeiro demo: vinculada a Rafael Almeida, sem dados de Bruno Costa.
  await nav.getByRole('link', { name: 'Agenda', exact: true }).click()
  await expect(page).toHaveURL(/\/app\/agenda$/)
  await expect(page.getByRole('heading', { name: 'Agenda', level: 1 })).toBeVisible()
  const professionalFilter = page.locator('select[aria-label="Filtrar por profissional"]')
  await expect(professionalFilter.locator('option', { hasText: 'Rafael Almeida' })).toHaveCount(1)
  await expect(professionalFilter.locator('option', { hasText: 'Bruno Costa' })).toHaveCount(0)

  // Páginas administrativas são bloqueadas também no frontend para o barbeiro.
  await page.goto('/app/configuracoes')
  await expect(page.getByRole('heading', { name: 'Acesso restrito à gestão' })).toBeVisible()
  await page.goto('/app/financeiro')
  await expect(page.getByRole('heading', { name: 'Acesso restrito à gestão' })).toBeVisible()
})

test('dono acompanha a fila de notificações e vê o SMTP como não configurado', async ({ page }) => {
  await login(page, ownerEmail, demoPassword)
  await expect(page).toHaveURL(/\/app$/)
  const nav = page.locator('nav.nav')
  await nav.getByRole('link', { name: /Notificações/ }).click()
  await expect(page).toHaveURL(/\/app\/notificacoes$/)
  await expect(page.getByRole('tab', { name: /Minha central/ })).toBeVisible()

  await page.getByRole('tab', { name: /Envios e fila/ }).click()
  await expect(page.getByText('E-mail (SMTP)')).toBeVisible()
  await expect(page.locator('.stat-card', { hasText: 'E-mail (SMTP)' })).toContainText('Não configurado')
  await expect(page.getByText('SMTP não configurado neste ambiente.')).toBeVisible()
  const table = page.locator('table.table')
  await expect(table.getByText('Central in-app').first()).toBeVisible()
  await expect(table.getByText('Novo agendamento').first()).toBeVisible()
  await expect(table.getByText('Entregue').first()).toBeVisible()
})

test('superadmin acessa o painel da plataforma, consulta gestão e salva configurações', async ({ page }) => {
  await login(page, 'super@barbaflow.com', 'Super#Test12345')
  await expect(page).toHaveURL(/\/plataforma$/)
  await expect(page.getByRole('heading', { name: 'Visão geral da plataforma', level: 1 })).toBeVisible()
  await expect(page.locator('.stat-card').first()).toBeVisible()
  await expect(page.getByText('A plataforma não processa cobranças nem pagamentos online.')).toBeVisible()

  const nav = page.locator('nav.nav')

  await nav.getByRole('link', { name: 'Barbearias', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Barbearias', level: 1 })).toBeVisible()
  await expect(page.locator('table').getByText('Barbearia BarbaFlow Demo').first()).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Planos', exact: true })).toHaveCount(0)
  await expect(nav.getByRole('link', { name: 'Assinaturas', exact: true })).toHaveCount(0)

  await nav.getByRole('link', { name: 'Usuários', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Usuários', level: 1 })).toBeVisible()
  await expect(page.locator('table').getByText(ownerEmail).first()).toBeVisible()
  await expect(page.locator('table').getByText(barberEmail).first()).toBeVisible()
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

test('isolamento entre barbearias: segunda empresa não vaza dados nem aceita acesso cruzado', async ({ page, request }) => {
  const isolationId = Date.now().toString().slice(-6)
  const ownerEmail2 = `dona.isolada.${isolationId}@example.com`
  const ownerPassword2 = 'OwnerIso#Test12345'
  const shopName2 = `Barbearia Isolada ${isolationId}`
  const slug2 = `isolada-${isolationId}`
  const customerName2 = `Cliente Isolado ${isolationId}`
  const customerPhone2 = `11955${isolationId}0`

  // Superadmin cria a segunda barbearia e o respectivo dono.
  const superLogin = await request.post('/api/auth/login', {
    data: { email: 'super@barbaflow.com', password: 'Super#Test12345' },
  })
  expect(superLogin.ok()).toBeTruthy()
  const superToken = (await superLogin.json()).access_token as string
  const createdShop = await request.post('/api/platform/tenants', {
    headers: { Authorization: `Bearer ${superToken}` },
    data: {
      name: shopName2,
      slug: slug2,
      email: `contato.${isolationId}@example.com`,
      owner_name: 'Dona Isolada',
      owner_email: ownerEmail2,
      owner_password: ownerPassword2,
      owner_phone: '11955554444',
      timezone: 'America/Sao_Paulo',
      city: 'Curitiba',
      state: 'PR',
    },
  })
  expect(createdShop.status(), await createdShop.text()).toBe(201)
  const tenant2 = await createdShop.json()

  // A segunda empresa cria serviço, profissional e cliente próprios.
  const login2 = await request.post('/api/auth/login', {
    data: { email: ownerEmail2, password: ownerPassword2 },
  })
  expect(login2.ok()).toBeTruthy()
  const auth2 = await login2.json()
  expect(auth2.tenants.some((t: { tenant_id: number; role: string }) => t.tenant_id === tenant2.id && t.role === 'owner')).toBeTruthy()
  const headers2 = {
    Authorization: `Bearer ${auth2.access_token}`,
    'X-Tenant-Id': String(tenant2.id),
  }
  const service2 = await request.post('/api/barber/services', {
    headers: headers2,
    data: { name: 'Corte Isolado', price_cents: 4500, duration_minutes: 30 },
  })
  expect(service2.status(), await service2.text()).toBe(201)
  const service2Body = await service2.json()
  const professional2 = await request.post('/api/barber/professionals', {
    headers: headers2,
    data: { name: 'Barbeiro Isolado', is_active: true, service_ids: [service2Body.id] },
  })
  expect(professional2.status(), await professional2.text()).toBe(201)
  const customer2 = await request.post('/api/barber/customers', {
    headers: headers2,
    data: { name: customerName2, phone: customerPhone2 },
  })
  expect(customer2.status(), await customer2.text()).toBe(201)
  const customer2Id = (await customer2.json()).id as number

  // Login de um dono de outra barbearia nunca recebe acesso aos dados da segunda empresa.
  const demoLogin = await request.post('/api/auth/login', {
    data: { email: 'dono@demo.barbaflow.com', password: 'Demo#Test12345' },
  })
  expect(demoLogin.ok()).toBeTruthy()
  const demoAuth = await demoLogin.json()
  const demoTenant = demoAuth.tenants.find((t: { slug: string }) => t.slug === 'demo')
  expect(demoTenant).toBeTruthy()
  const demoHeaders = {
    Authorization: `Bearer ${demoAuth.access_token}`,
    'X-Tenant-Id': String(demoTenant.tenant_id),
  }
  // Recurso da segunda empresa com contexto da demo: inexistente (404).
  expect((await request.get(`/api/barber/customers/${customer2Id}`, { headers: demoHeaders })).status()).toBe(404)
  expect(
    (await request.patch(`/api/barber/customers/${customer2Id}`, { headers: demoHeaders, data: { name: 'Hack' } })).status(),
  ).toBe(404)
  // Trocar o header X-Tenant-Id para o tenant da segunda empresa: negado (403).
  const forgedHeaders = { Authorization: `Bearer ${demoAuth.access_token}`, 'X-Tenant-Id': String(tenant2.id) }
  expect((await request.get('/api/barber/dashboard', { headers: forgedHeaders })).status()).toBe(403)
  expect((await request.get(`/api/barber/customers/${customer2Id}`, { headers: forgedHeaders })).status()).toBe(403)
  expect((await request.get('/api/barber/services', { headers: forgedHeaders })).status()).toBe(403)
  // Busca na demo não encontra o cliente da outra empresa.
  const demoSearch = await request.get('/api/barber/customers', {
    headers: demoHeaders,
    params: { search: customerName2 },
  })
  expect(demoSearch.status()).toBe(200)
  expect((await demoSearch.json()).total).toBe(0)

  // A dona da segunda empresa entra pela interface e vê apenas a própria barbearia.
  await login(page, ownerEmail2, ownerPassword2)
  await expect(page).toHaveURL(/\/app$/)
  await expect(page.getByRole('heading', { name: `Olá, ${shopName2}`, level: 1 })).toBeVisible()
  const nav = page.locator('nav.nav')
  await nav.getByRole('link', { name: 'Clientes', exact: true }).click()
  await expect(page).toHaveURL(/\/app\/clientes$/)
  await expect(page.locator('table').getByText(customerName2).first()).toBeVisible()
  await expect(page.locator('table').getByText(customer1.name)).toHaveCount(0)
})
