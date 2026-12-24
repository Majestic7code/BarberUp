import { Link } from 'react-router-dom'

export function PrivacyPage() {
  return (
    <div style={{ background: 'var(--bg)', minHeight: '100vh' }}>
      <div className="public-top">
        <div className="public-top-inner">
          <Link to="/" className="row">
            <div className="brand-mark">B</div>
            <span className="brand-name">
              Barba<span>Flow</span>
            </span>
          </Link>
          <Link to="/login" className="btn btn-outline btn-sm">Entrar no painel</Link>
        </div>
      </div>
      <article className="prose">
        <h1>Política de Privacidade e LGPD</h1>
        <p>Última atualização: dezembro de 2026. O BarbaFlow é uma plataforma de gestão para barbearias. Cada barbearia é controladora dos dados dos seus próprios clientes; o BarbaFlow atua como operador, tratando os dados conforme as instruções da barbearia e a Lei nº 13.709/2018 (LGPD).</p>

        <h2>1. Dados coletados</h2>
        <ul>
          <li>Dados de cadastro da barbearia e de seus usuários: nome, e-mail, telefone e endereço.</li>
          <li>Dados de conta de cliente (quando o próprio cliente cria uma conta): nome, e-mail, telefone e senha protegida por hash.</li>
          <li>Dados de clientes da barbearia: nome, telefone, e-mail, observações de atendimento e histórico de agendamentos.</li>
          <li>Dados de agendamento: serviço, profissional, data e hora, status e forma de pagamento.</li>
          <li>Dados técnicos: endereço IP, identificador da requisição e logs de auditoria de ações administrativas.</li>
        </ul>

        <h2>2. Finalidade</h2>
        <p>Os dados são utilizados exclusivamente para operar a agenda, o relacionamento com clientes, o controle financeiro da barbearia, a segurança da plataforma e o cumprimento de obrigações legais. O envio de comunicações de marketing depende de consentimento específico do cliente.</p>

        <h2>3. Compartilhamento</h2>
        <p>Os dados de cada barbearia ficam isolados dos demais tenants. Provedores de infraestrutura, e-mail e monitoramento podem processar dados estritamente necessários para prestar o serviço, quando configurados. Não vendemos dados pessoais.</p>

        <h2>4. Direitos do titular</h2>
        <p>O titular pode solicitar confirmação de tratamento, acesso, correção, portabilidade, anonimização ou eliminação de dados. O próprio painel da barbearia oferece exportação dos dados do cliente e anonimização irreversível, registradas em auditoria. O cliente com conta própria também pode gerenciar seus dados, consultar notificações e cancelar ou reagendar atendimentos pela área do cliente, além do link de gerenciamento do próprio agendamento.</p>

        <h2>5. Segurança e retenção</h2>
        <p>Adotamos senhas com hash Argon2, tokens de sessão rotativos, controle de acesso por papel, validação de vínculo em todas as requisições e registros de auditoria. Os dados são mantidos pelo tempo necessário à prestação do serviço e às obrigações legais aplicáveis.</p>

        <h2>6. Contato</h2>
        <p>Para exercer seus direitos ou tirar dúvidas, entre em contato com a barbearia responsável pelo seu agendamento ou pelo e-mail de suporte informado no painel da plataforma.</p>

        <div className="row" style={{ marginTop: 28 }}>
          <Link to="/" className="btn btn-outline">Voltar ao início</Link>
        </div>
      </article>
    </div>
  )
}
