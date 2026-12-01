# Rede

PWA experimental para duas pessoas tornarem pedidos cotidianos em combinados explícitos. Interface em português, React + TypeScript + Vite, Supabase Auth/Postgres com RLS e Vercel. Não é um app nativo, não envia push e não serve para emergências.

> **Piloto:** use somente tarefas entre adultos, não urgentes e de baixo risco. Não inclua dados de saúde, localização, crianças, credenciais ou outras informações sensíveis. As duas pessoas precisam concordar explicitamente com o teste e com o uso dos dados. O serviço não tem garantia de disponibilidade.

## Requisitos

- Node.js LTS 22.12 ou mais recente e npm.
- Git.
- Para testes locais de banco: Supabase CLI e Docker Desktop em execução.
- Contas externas Supabase e Vercel para a publicação. SMTP próprio para confirmação e recuperação de e-mail.

Confira versões e eventuais custos/limites atuais diretamente nos fornecedores antes de criar projetos. Este repositório não pressupõe plano gratuito.

## Desenvolvimento local

1. Copie `.env.example` para `.env.local`.
2. Preencha somente `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com os valores públicos do projeto de teste. Obtenha-os no painel do Supabase em Project Settings → API (ou API Keys, conforme a versão do painel).
3. Na raiz:

   ```sh
   npm ci
   npm run dev
   ```

4. Abra a URL local apresentada pelo Vite.

As variáveis com prefixo `VITE_` são incorporadas ao JavaScript público do navegador. Use apenas URL e chave publicável/anon; a segurança depende das políticas RLS. **Nunca** use senha de banco, SMTP, `service_role`, chave secreta ou token administrativo em variáveis `VITE_`, neste repositório, em issues, capturas de tela ou no chat. `.env.local` e `.env.e2e.local` são ignorados pelo Git. Não coloque dados reais em fixtures ou logs.

Sem as duas variáveis do Supabase, a interface mostra uma tela de configuração; ela não troca o backend por dados fictícios.

## Supabase local e verificações

O arquivo `supabase/config.toml` habilita confirmação de e-mail também no ambiente local. A migração cria tabelas, constraints, funções transacionais e políticas; o Supabase CLI a aplica automaticamente ao iniciar/resetar o banco local.

```sh
npx supabase start
npm run test:db
npx supabase stop
```

O primeiro comando pode baixar imagens e iniciar serviços Docker. Para reaplicar uma base local descartável:

```sh
npx supabase db reset
npm run test:db
```

Os testes SQL usam pgTAP, identidades descartáveis e rollback. Eles exercitam convites, limite de duas pessoas, isolamento, permissões diretas, transições do combinado, acesso/escrita da conversa e a busca por conteúdo, participante e data. Não os execute contra um projeto com dados reais.

Verificações de front-end:

```sh
npm run lint
npm test
npm run build
```

Fluxo de navegador ponta a ponta:

1. Crie **duas contas exclusivamente para teste**, confirme os e-mails e verifique que ambas ainda não pertencem a espaços. Não reutilize contas pessoais ou do piloto.
2. Crie `.env.e2e.local` na raiz (não faça commit) com as quatro variáveis abaixo. Use senhas de teste únicas e não as envie em mensagens:

   ```dotenv
   E2E_USER_A_EMAIL=
   E2E_USER_A_PASSWORD=
   E2E_USER_B_EMAIL=
   E2E_USER_B_PASSWORD=
   ```

3. Execute `npm run test:e2e`. O teste entra com a conta A, cria um espaço e convite, aceita pela conta B e confirma um combinado. O estado inicial das contas é importante: se já estiverem vinculadas a um espaço, o teste deve falhar no isolamento esperado, não apagar os dados por conta própria.
4. Apague as contas e os dados de teste ao terminar, conforme “Exclusão de dados”.

Se Docker/Supabase CLI ou as contas de navegador não estiverem disponíveis, os respectivos testes não foram executados. Teste de navegador em computador não substitui os dois celulares.

## Banco, autorização e convites

- RLS está habilitada em todas as tabelas. `anon` não lê os dados; o cliente autenticado só lê seu espaço, seus dois membros e os combinados desse espaço.
- Mensagens e eventos de estado só podem ser lidos por membros do espaço. Mensagens são imutáveis e enviadas por RPC; o banco impede novas mensagens após cancelamento ou conclusão.
- A busca consulta o texto do combinado e de todas as mensagens, filtra pelos membros do espaço e pela data local de criação. Retorna até 1.000 resultados mais recentes; use mais de um filtro se precisar restringir a busca.
- Inserção/alteração de membro, convite e estado do combinado é feita por RPC transacional; não há escrita direta dessas tabelas pela API.
- A criação/aceitação de convite bloqueia a linha do espaço e valida capacidade dentro da transação. Só um hash SHA-256 do token aleatório de 256 bits fica no banco; o token é transportado no fragmento `#convite=...`, não na requisição inicial ao servidor. O convite dura 48 horas e só pode ser aceito uma vez.
- As mudanças de estado bloqueiam a linha do combinado; servidor valida ator, estado anterior e transição, e grava ator/horário no histórico da conversa. Não confie nos botões da interface como autorização.
- Supabase Realtime atualiza mensagens e estados enquanto a conversa está aberta e conectada. Ao reconectar ou voltar ao app, o estado é consultado novamente; não há push, indicador de leitura ou garantia de entrega.
- A migração não consegue reconstruir mudanças de estado anteriores à instalação do histórico; somente mudanças posteriores ficam na linha do tempo.
- O service worker precacheia apenas arquivos estáticos locais. Não há cache em runtime de dados, respostas Supabase, sessões ou convites; não há fila offline.
- Nenhum sistema de analytics, anúncios, fonte web externa, localização ou push está instalado.

## Configuração do Supabase de produção

Faça isso em um projeto dedicado ao piloto, sem registros pessoais de produção. Antes de qualquer passo que execute migração no Supabase remoto, a pessoa responsável precisa conferir o identificador do projeto e autorizar explicitamente a aplicação. **Este repositório não conectou nem alterou projeto remoto.**

1. Crie/acesse o projeto e guarde a senha do banco num gerenciador de senhas. Ela não é necessária no front-end.
2. Depois de confirmar o `project ref` correto, aplique `supabase/migrations/` pelo fluxo de migrações aprovado. Para uso via CLI: autentique o CLI localmente, faça `npx supabase link --project-ref <PROJECT_REF>` e revise a lista de migrações antes de `npx supabase db push`. Não rode `db push` sem aprovação explícita e sem confirmar o projeto/ref. O CLI pode solicitar autenticação no próprio terminal; nunca cole tokens no chat ou em arquivos versionados.
3. No Supabase → Authentication → URL Configuration:
   - Site URL: endereço HTTPS de produção da Vercel.
   - Redirect URLs: inclua o domínio de produção e o endereço local exato usado durante o desenvolvimento/teste. Não use curingas amplos.
4. Em Authentication → Providers → Email, mantenha e-mail/senha habilitado e confirmação de e-mail ativa. Deixe cadastro habilitado enquanto cria e confirma as duas contas do piloto; depois, avalie desativá-lo no painel, sem impedir login e recuperação.
5. Em Authentication → SMTP Settings, configure SMTP próprio pelo painel. Confira preço/limites do provedor, domínio e requisitos de DNS atuais; configure remetente, autenticação TLS e registros de domínio (por exemplo SPF/DKIM conforme o provedor). Digite credenciais somente no campo seguro do painel; nunca no chat, terminal compartilhado ou Git.
6. Use o fluxo de recuperação/confirmação para enviar e receber e-mail de teste antes do piloto. Sem SMTP próprio confirmado, o fluxo por e-mail não está pronto. Não desligue confirmação para contornar falha de entrega.
7. Cadastre somente os domínios públicos/redirects estritamente necessários. A chave publicável aparece no navegador e não substitui RLS.

## Configuração e publicação na Vercel

1. Crie um repositório privado no provedor Git escolhido, revise os arquivos e segredos e publique o código com a conta responsável. A pasta foi criada sem remoto Git existente; não há publicação ou push realizado por este trabalho.
2. Importe esse repositório na Vercel; confirme diretório raiz `.` e preset Vite. Build: `npm run build`; diretório de saída: `dist`.
3. Cadastre em Project → Settings → Environment Variables, para os ambientes que realmente usará:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
   - Opcional: `VITE_SUPPORT_CONTACT` (somente contato escolhido e autorizado pelo responsável; vazio por padrão).

   Use somente os valores publicáveis do projeto certo. Não cadastre senha de banco, SMTP, service role ou tokens de administração. A Vercel injeta as variáveis apenas em novos builds.

4. Revise domínio, variáveis, configuração de Auth/redirect e migrações. **Só publique/deploy para produção após autorização explícita da pessoa responsável.** Não confunda preview com publicação aprovada.
5. Quando autorizada, publique na Vercel e valide HTTPS, login, confirmação de e-mail, recuperação e rotas SPA. A aplicação usa um fragmento de convite, por exemplo `https://seu-dominio/#convite=<token>`; não compartilhe esse token fora da pessoa convidada.

O `vercel.json` encaminha caminhos do front-end para a SPA e define cabeçalhos básicos. Não há regra de cache para APIs ou dados do Supabase.

## Instalação e teste manual nos aparelhos

Faça somente depois de publicar HTTPS, testar SMTP e confirmar consentimento das duas pessoas.

1. No iPhone, abra a URL no Safari → Compartilhar → Adicionar à Tela de Início → abra pelo ícone. No Android, abra no Chrome → menu → Instalar app/Adicionar à tela inicial, conforme o navegador.
2. Entre em cada aparelho com uma conta própria e confirme cada endereço de e-mail. Pode ser necessário entrar de novo na versão instalada.
3. Siga a lista completa da especificação: convite, confirmar, recusar, mudar confirmado para “Não consigo”, cancelar, sincronizar, ficar offline/voltar, terceira conta, convite usado e logout.
4. Registre modelo do aparelho, versão do sistema, navegador, data, resultado e falhas. Não inclua e-mails, tokens ou texto pessoal nos registros.
5. Feche os apps: nenhum aviso automático será enviado. Cada pessoa precisa abrir/atualizar o app para consultar o estado. Isso não comprova entrega nem execução do combinado.

## Privacidade e exclusão de dados

Cada adulto usa sua própria conta. Dados de perfis, espaços, convites, combinados e mensagens ficam no projeto Supabase do piloto. Os membros devem concordar com o tratamento antes de inserir conteúdo real. Não há botão de autoexclusão nesta versão: para retirar uma pessoa do piloto, interrompa o uso e a pessoa responsável deve apagar o espaço e coordenar a exclusão da conta conforme o pedido. Excluir o espaço apaga convites, membros, combinados e conversas dos dois; isso deve ser explicado a ambos antes.

Para apagar **um espaço específico** e todo seu conteúdo, depois de obter a autorização apropriada e confirmar o ID correto, use o SQL Editor do projeto:

```sql
delete from public.spaces where id = '<ID_DO_ESPACO_CONFIRMADO>';
```

Para apagar todos os dados de um projeto Supabase dedicado ao piloto, confirme que ele não contém outros espaços; então, no SQL Editor:

```sql
delete from public.spaces;
delete from auth.users;
```

As chaves estrangeiras removem os registros dependentes. Isso é irreversível. Se o projeto não for exclusivamente do piloto, não execute a segunda sequência: identifique e remova somente os dados/contas autorizados. Também é possível excluir contas em Authentication → Users, depois de apagar os espaços que referenciam os usuários.

## Limitações conhecidas do primeiro piloto

- Conversa de texto limitada a 500 caracteres por mensagem; sem edição/exclusão de mensagens, anexos, indicador de digitação, confirmação de leitura, funcionamento offline ou garantia de entrega/execução.
- Atualizações em tempo real só enquanto o app estiver aberto e conectado; não há push.
- Consulta automática a cada 30 segundos apenas enquanto a tela estiver visível; Atualizar busca o estado confirmado pelo servidor.
- O histórico apresenta até os 100 combinados mais recentes.
- A busca pode retornar até 1.000 combinados por consulta.
- O dono do projeto precisa gerenciar solicitações de exclusão; não existe autoexclusão no app.
- Endereço de suporte é opcional e não vem preenchido.
- A migração/testes SQL precisam ser aplicados/rodados no projeto local ou remoto correspondente antes de usar a aplicação; o front-end não os cria automaticamente.

## Piloto real: lista de prontidão

- [ ] Consentimento explícito das duas pessoas e acordo sobre retirada/exclusão.
- [ ] Projeto Supabase correto, migração revisada/aplicada e RLS testada.
- [ ] E-mail/senha, confirmação e recuperação entregues por SMTP próprio.
- [ ] Variáveis públicas da Vercel revisadas; nenhum segredo publicado no cliente.
- [ ] Build/testes, endereço HTTPS e redirects verificados.
- [ ] Aprovação explícita para publicar produção.
- [ ] Fluxo real testado nos dois celulares e terceira conta recusada.
- [ ] Expectativas sobre ausência de push, internet e urgências explicadas.
