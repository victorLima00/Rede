# Rede

PWA experimental para pessoas transformarem pedidos cotidianos entre contatos em combinados explícitos, individuais ou em grupo. Interface em português, React + TypeScript + Vite, Supabase Auth/Postgres com RLS e Vercel. Inclui calendário interno, exportação `.ics` e notificações push opcionais após configuração do servidor. Não é um app nativo e não serve para emergências.

> **Piloto:** use somente tarefas entre adultos, não urgentes e de baixo risco. Não inclua dados de saúde, localização, crianças, credenciais ou outras informações sensíveis. Todos os participantes precisam concordar explicitamente com o teste e com o uso dos dados. O serviço não tem garantia de disponibilidade.

## Requisitos

- Node.js LTS 22.12 ou mais recente e npm.
- Git.
- Para testes locais de banco: Supabase CLI e Docker Desktop em execução.
- Contas externas Supabase e Vercel para a publicação. SMTP próprio para confirmação e recuperação de e-mail.

Confira versões e eventuais custos/limites atuais diretamente nos fornecedores antes de criar projetos. Este repositório não pressupõe plano gratuito.

## Desenvolvimento local

1. Copie `.env.example` para `.env.local`.
2. Preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` com os valores públicos do projeto de teste. Depois de configurar push, preencha também `VITE_VAPID_PUBLIC_KEY` com a chave pública VAPID. Obtenha os valores do Supabase em Project Settings → API (ou API Keys, conforme a versão do painel).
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

Os testes SQL usam pgTAP, identidades descartáveis e rollback. Eles exercitam convites, contatos, participantes múltiplos, preferências e lembretes push, propostas de prazo com aprovação unânime, exclusão de participante durante negociação, entrada tardia com histórico protegido, isolamento, permissões diretas, perfil, presença, transições do combinado, conversa, busca e fila de notificações push. Não os execute contra um projeto com dados reais.

Verificações de front-end:

```sh
npm run lint
npm test
npm run build
```

Fluxo de navegador ponta a ponta:

1. Crie **duas contas exclusivamente para teste**, confirme os e-mails e verifique que não há contatos nem combinados de teste anteriores. Não reutilize contas pessoais ou do piloto. O app cria um espaço pessoal automaticamente.
2. Crie `.env.e2e.local` na raiz (não faça commit) com as quatro variáveis abaixo. Use senhas de teste únicas e não as envie em mensagens:

   ```dotenv
   E2E_USER_A_EMAIL=
   E2E_USER_A_PASSWORD=
   E2E_USER_B_EMAIL=
   E2E_USER_B_PASSWORD=
   ```

3. Execute `npm run test:e2e`. O teste entra com a conta A, cria um link de contato, aceita pela conta B e confirma um combinado. O estado inicial das contas é importante: contas com histórico de teste podem alterar os resultados; o teste não apaga dados por conta própria.
4. Apague as contas e os dados de teste ao terminar, conforme “Exclusão de dados”.

Se Docker/Supabase CLI ou as contas de navegador não estiverem disponíveis, os respectivos testes não foram executados. Teste de navegador em computador não substitui os dois celulares.

## Banco, autorização e convites

- RLS está habilitada em todas as tabelas. `anon` não lê os dados; um contato só vê combinados dos quais participa. Convites para entrar em um combinado mostram apenas o pedido até o aceite; mensagens e histórico ficam disponíveis após entrar.
- Em **Meu perfil**, cada pessoa pode editar o nome e a descrição; o e-mail é somente leitura e a troca de senha confirma a senha atual. A descrição só é visível para contatos aceitos. O cadastro de celular está temporariamente desativado; a foto de perfil é uma melhoria futura.
- A presença online é automática: o app atualiza o status a cada 30 segundos enquanto está aberto, visível e conectado; o servidor considera Offline após 90 segundos sem atualização, e as telas atualizam esse indicador em até 30 segundos. Só contatos aceitos veem o status; o horário exato não é exposto. Não é um indicador de leitura nem garante disponibilidade.
- Contatos são encontrados por e-mail exato de uma conta cadastrada ou adicionados por link de uso único. A outra pessoa precisa aceitar o pedido. A busca por telefone como contato ainda não está disponível.
- Um combinado pode incluir vários contatos aceitos. Cada destinatário tem resposta independente; o combinado só pode ser concluído quando todos os participantes ativos confirmam. Somente quem criou pode adicionar contatos depois. Cada novo participante aceita o convite e, ao entrar, recebe acesso às mensagens anteriores.
- Mensagens e eventos de conversa são imutáveis e enviados por RPC; o banco impede novas mensagens após cancelamento ou conclusão.
- Mensagens novas mostram estados de enviada, entregue e visualizada. A entrega é registrada quando o destinatário sincroniza a conversa; a visualização, quando abre a conversa em primeiro plano. Em grupos, o status mostra a contagem e a lista por participante. Mensagens antigas continuam no histórico sem recibos retroativos.
- A busca consulta o texto do combinado e das mensagens; filtros avançados por participante e data local de criação ficam recolhidos no botão “Filtros”. No Histórico, exibe apenas combinados concluídos ou cancelados. Retorna até 1.000 resultados mais recentes; use mais de um filtro se precisar restringir a busca.
- Inserção/alteração de contatos, convites, participantes e respostas é feita por RPC transacional; não há escrita direta dessas tabelas pela API.
- Links de contato usam tokens aleatórios de 256 bits, guardados no banco somente como hash SHA-256 e transportados no fragmento `#contato=...`, não na requisição inicial ao servidor. Duram 48 horas e só podem ser aceitos uma vez. Links antigos `#convite=...` continuam aceitos.
- Mudanças de resposta e estado bloqueiam a linha do combinado; o servidor valida ator, participante, estado anterior e transição. Não confie nos botões da interface como autorização.
- Supabase Realtime atualiza mensagens e estados enquanto a conversa está aberta e conectada. Push é opcional por aparelho, usa avisos genéricos sem conteúdo da conversa e requer a configuração descrita abaixo; a entrega não é garantida.
- Os combinados com prazo aparecem na aba Calendário e podem ser abertos pela data. A exportação `.ics` inclui o texto de até 1.000 itens pendentes e confirmados; importe-a somente em calendário de confiança. Exportar não sincroniza alterações futuras.
- Push usa uma tabela de inscrições protegida por RLS e uma fila privada no servidor. O app apresenta um diálogo para ativar notificações no aparelho; cada participante escolhe, em um diálogo ao criar ou acessar pela primeira vez o combinado, se quer receber mensagens, atualizações e propostas, além de lembretes opcionais a 24h, 6h, 3h, 1h, 30min, 15min, 10min e 5min. Nenhum período fica selecionado por padrão; os lembretes só funcionam quando há prazo. O push de convite inicial pode chegar antes da configuração. Avisos são genéricos, nunca enviados ao autor da ação e não incluem o conteúdo do combinado ou das mensagens.
- Qualquer participante ativo pode propor um novo prazo pelo botão na conversa. A proposta abre um diálogo; todos os demais participantes ativos precisam aprovar e uma rejeição encerra a proposta sem alterar o prazo. O criador pode editar ou retirar qualquer proposta pendente; o autor também pode editar ou retirar a própria. Editar reinicia todas as aprovações. Se um participante for removido de um grupo, a votação continua com os participantes restantes; se restar apenas o criador, a proposta é cancelada. A exclusão da conta do criador encerra o combinado.
- Um Edge Function processa a fila e os lembretes uma vez por minuto. Se o agendador ou o provedor push estiver indisponível, pode haver atraso ou perda de aviso; o app continua dependendo do Supabase e de conexão para consultar os dados.
- A migração não consegue reconstruir mudanças de estado anteriores à instalação do histórico; somente mudanças posteriores ficam na linha do tempo.
- O service worker precacheia arquivos estáticos locais e registra o handler de push; não há cache em runtime de dados, respostas Supabase, sessões ou convites, nem fila offline.
- Nenhum sistema de analytics, anúncios, fonte web externa ou localização está instalado.

## Configuração do Supabase de produção

Faça isso em um projeto dedicado ao piloto, sem registros pessoais de produção. Antes de qualquer passo que execute migração no Supabase remoto, a pessoa responsável precisa conferir o identificador do projeto e autorizar explicitamente a aplicação. **Este repositório não conectou nem alterou projeto remoto.**

1. Crie/acesse o projeto e guarde a senha do banco num gerenciador de senhas. Ela não é necessária no front-end.
2. Depois de confirmar o `project ref` correto, aplique `supabase/migrations/` pelo fluxo de migrações aprovado. Para uso via CLI: autentique o CLI localmente, faça `npx supabase link --project-ref <PROJECT_REF>` e revise a lista de migrações antes de `npx supabase db push`. Não rode `db push` sem aprovação explícita e sem confirmar o projeto/ref. O CLI pode solicitar autenticação no próprio terminal; nunca cole tokens no chat ou em arquivos versionados.
   Para habilitar autoexclusão, publique também `npx supabase functions deploy delete-account` depois de revisar a migração `20261202000200_account_deletion.sql`. A função exige sessão válida, confirmação de senha e mantém a verificação JWT ativa.
3. No Supabase → Authentication → URL Configuration:
   - Site URL: endereço HTTPS de produção da Vercel.
   - Redirect URLs: inclua o domínio de produção e o endereço local exato usado durante o desenvolvimento/teste. Não use curingas amplos.
4. Em Authentication → Providers → Email, mantenha e-mail/senha habilitado e confirmação de e-mail ativa. Deixe cadastro habilitado enquanto cria e confirma as contas do piloto; depois, avalie desativá-lo no painel, sem impedir login e recuperação.
5. Em Authentication → SMTP Settings, configure SMTP próprio pelo painel. Confira preço/limites do provedor, domínio e requisitos de DNS atuais; configure remetente, autenticação TLS e registros de domínio (por exemplo SPF/DKIM conforme o provedor). Digite credenciais somente no campo seguro do painel; nunca no chat, terminal compartilhado ou Git.
6. Use o fluxo de recuperação/confirmação para enviar e receber e-mail de teste antes do piloto. Sem SMTP próprio confirmado, o fluxo por e-mail não está pronto. Não desligue confirmação para contornar falha de entrega.
7. Cadastre somente os domínios públicos/redirects estritamente necessários. A chave publicável aparece no navegador e não substitui RLS.

### Calendário e notificações push

O calendário interno funciona com os combinados carregados pelo app e exporta um arquivo `.ics`; a exportação é manual e não é uma sincronização bidirecional. Para push com o app fechado, é necessária configuração explícita no Supabase e na Vercel:

1. Gere um par VAPID em ambiente confiável, por exemplo com `npx web-push generate-vapid-keys`. Mantenha a chave privada fora do repositório, do navegador e dos logs. Cadastre a chave pública como `VITE_VAPID_PUBLIC_KEY` nos ambientes de build da Vercel; para desenvolvimento, use-a em `.env.local`.
2. Em Supabase → Edge Function Secrets, configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (um `mailto:` válido ou URL de contato) e `PUSH_DISPATCH_SECRET` (segredo aleatório forte). Use o mesmo par VAPID no cliente e no servidor. `SUPABASE_URL` e as chaves secret do projeto são fornecidas pelo runtime; a chave secret/service role nunca deve ser publicada no cliente.
3. Revise as migrações `20261202000100_push_notifications.sql` e `20261202000300_commitment_preferences_and_deadline_proposals.sql` antes de aplicá-las ao projeto correto, conforme o procedimento acima. Elas criam a fila, preferências por participante e combinado, lembretes configuráveis e propostas de prazo. Nenhuma migração remota é aplicada por este repositório.
4. Publique a função com a CLI autenticada localmente: `npx supabase functions deploy send-push`. A função desativa a verificação JWT padrão e exige o cabeçalho `x-push-dispatch-secret`; mantenha esse valor somente nos Edge Function Secrets e no Supabase Vault.
5. Habilite as extensões `pg_cron`, `pg_net` e Vault no projeto. Pela interface Vault do Dashboard, crie os secrets nomeados `push_function_url` (URL da Edge Function), `push_api_key` (chave publicável do projeto) e `push_dispatch_secret` (o mesmo segredo configurado na Edge Function). A função valida o segredo de despacho; não use a chave secret/service role no agendador. Não insira valores secretos em consultas SQL nem no histórico do editor. Depois, no SQL Editor, agende a invocação a cada minuto:

   ```sql
   select cron.schedule(
     'rede-send-push-every-minute',
     '* * * * *',
     $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'push_function_url'),
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'push_api_key'),
         'x-push-dispatch-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'push_dispatch_secret')
       ),
       body := '{}'::jsonb
     );
     $$
   );
   ```

   O SQL consulta apenas os nomes dos secrets no Vault; não salve segredos ou URLs com dados sensíveis no Git/chat. O `pg_net` mantém os cabeçalhos na fila da requisição até o envio: restrinja o acesso às tabelas de fila a funções administrativas confiáveis. Revise a agenda e faça um teste controlado antes do piloto.
6. Faça novo build da Vercel com `VITE_VAPID_PUBLIC_KEY`, publique apenas com aprovação e instale/abra a PWA por HTTPS. Em **Perfil → Notificações neste aparelho**, cada pessoa ativa a permissão individualmente. iPhone exige app adicionado à Tela de Início e iOS 16.4 ou posterior; navegadores sem Push API não oferecem essa opção.

Se configuração VAPID, segredo, migração ou agendador não estiverem completos, o cadastro de push não deve ser ativado. Push não substitui a atualização em tempo real, o e-mail, nem garante entrega.

## Configuração e publicação na Vercel

1. Crie um repositório privado no provedor Git escolhido, revise os arquivos e segredos e publique o código com a conta responsável. A pasta foi criada sem remoto Git existente; não há publicação ou push realizado por este trabalho.
2. Importe esse repositório na Vercel; confirme diretório raiz `.` e preset Vite. Build: `npm run build`; diretório de saída: `dist`.
3. Cadastre em Project → Settings → Environment Variables, para os ambientes que realmente usará:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
   - `VITE_VAPID_PUBLIC_KEY` (somente se push estiver configurado; chave pública)
   - Opcional: `VITE_SUPPORT_CONTACT` (somente contato escolhido e autorizado pelo responsável; vazio por padrão).

   Use somente os valores publicáveis do projeto certo. Não cadastre senha de banco, SMTP, service role ou tokens de administração. A Vercel injeta as variáveis apenas em novos builds.

4. Revise domínio, variáveis, configuração de Auth/redirect e migrações. **Só publique/deploy para produção após autorização explícita da pessoa responsável.** Não confunda preview com publicação aprovada.
5. Quando autorizada, publique na Vercel e valide HTTPS, login, confirmação de e-mail, recuperação e rotas SPA. A aplicação usa um fragmento de convite, por exemplo `https://seu-dominio/#contato=<token>`; não compartilhe esse token fora da pessoa convidada.

O `vercel.json` encaminha caminhos do front-end para a SPA e define cabeçalhos básicos. Não há regra de cache para APIs ou dados do Supabase.

## Instalação e teste manual nos aparelhos

Faça somente depois de publicar HTTPS, testar SMTP e confirmar consentimento de todos os participantes.

A barra flutuante inferior navega entre Combinados, Histórico, Calendário, Contatos e Perfil, nessa ordem. Crie combinados na página Combinados; abrir um item mostra a conversa em tela mobile, com o envio de mensagens e o acesso às opções de prazo e notificação em primeiro plano.
1. No iPhone, abra a URL no Safari → Compartilhar → Adicionar à Tela de Início → abra pelo ícone. No Android, abra no Chrome → menu → Instalar app/Adicionar à tela inicial, conforme o navegador.
2. Entre em cada aparelho com uma conta própria e confirme cada endereço de e-mail. Pode ser necessário entrar de novo na versão instalada.
3. Siga a lista completa da especificação: convite, confirmar, recusar, mudar confirmado para “Não consigo”, cancelar, sincronizar, ficar offline/voltar, terceira conta, convite usado e logout.
4. Registre modelo do aparelho, versão do sistema, navegador, data, resultado e falhas. Não inclua e-mails, tokens ou texto pessoal nos registros.
5. Teste separadamente as notificações push, se configuradas, com o app fechado e permissão concedida. Um aviso não comprova entrega nem execução do combinado.

## Privacidade e exclusão de dados

Cada adulto usa sua própria conta. Dados de perfis, contatos, convites, combinados e mensagens ficam no projeto Supabase do piloto. Todos os participantes devem concordar com o tratamento antes de inserir conteúdo real. Um contato adicionado posteriormente tem acesso ao histórico anterior após aceitar; informe os participantes antes de adicioná-lo.

Com a migração `20261202000200_account_deletion.sql` aplicada e a função `delete-account` publicada, a pessoa pode excluir a própria conta em **Perfil → Excluir conta**, confirmando a senha atual e digitando `EXCLUIR`. A conta, o perfil, os contatos e as inscrições de notificações push são removidos. Mensagens e eventos compartilhados são preservados sob o nome “Conta excluída”. Combinados em andamento criados pela pessoa são cancelados e os participantes notificados; em combinados individuais em que ela era participante, o criador pode cancelar; em grupos, a resposta da pessoa excluída deixa de ser necessária. Push depende da configuração e da permissão em cada aparelho.

Para apagar **um espaço específico** e os combinados e conversas associados, depois de obter a autorização apropriada, avisar todos os participantes e confirmar o ID correto, use o SQL Editor do projeto:

```sql
delete from public.spaces where id = '<ID_DO_ESPACO_CONFIRMADO>';
```

Para apagar todos os dados de um projeto Supabase dedicado ao piloto, confirme que ele não contém outros espaços nem contas fora do piloto; então, no SQL Editor:

```sql
delete from public.spaces;
delete from auth.users;
```

As chaves estrangeiras removem registros dependentes ou anonimizam referências históricas conforme a migração aplicada. A exclusão é irreversível. Se o projeto não for exclusivamente do piloto, não execute a segunda sequência; revise os espaços e remova somente dados/contas autorizados.

## Limitações conhecidas do primeiro piloto

- Conversa de texto limitada a 500 caracteres por mensagem; sem edição/exclusão de mensagens, anexos, indicador de digitação, confirmação de leitura, funcionamento offline ou garantia de entrega/execução.
- Contatos são encontrados por e-mail exato ou link; busca por telefone como contato não está implementada. O cadastro de celular está temporariamente desativado.
- Cada pessoa responde individualmente. Quem cria o combinado é a única pessoa que pode adicionar novos participantes depois; o participante precisa aceitar antes de ver o histórico anterior.
- Atualizações em tempo real só enquanto o app estiver aberto e conectado. Push é opcional, depende da configuração e da permissão em cada aparelho e não garante entrega.
- O calendário interno e a exportação `.ics` não sincronizam alterações de volta de calendários externos; a lista/exportação considera até 1.000 prazos.
- Consulta automática a cada 30 segundos apenas enquanto a tela estiver visível; Atualizar busca o estado confirmado pelo servidor.
- O histórico apresenta até os 100 combinados mais recentes.
- A busca pode retornar até 1.000 combinados por consulta.
- A autoexclusão depende da migração e da Edge Function `delete-account` estarem aplicadas/publicadas no projeto Supabase correto.
- Endereço de suporte é opcional e não vem preenchido.
- A migração/testes SQL precisam ser aplicados/rodados no projeto local ou remoto correspondente antes de usar a aplicação; o front-end não os cria automaticamente.

## Piloto real: lista de prontidão

- [ ] Consentimento explícito de todos os participantes e acordo sobre retirada/exclusão.
- [ ] Projeto Supabase correto, migração revisada/aplicada e RLS testada.
- [ ] E-mail/senha, confirmação e recuperação entregues por SMTP próprio.
- [ ] Variáveis públicas da Vercel revisadas; nenhum segredo publicado no cliente.
- [ ] Build/testes, endereço HTTPS e redirects verificados.
- [ ] Aprovação explícita para publicar produção.
- [ ] Fluxo real testado nos dois celulares e terceira conta recusada.
- [ ] Limitações de push, internet e urgências explicadas.
