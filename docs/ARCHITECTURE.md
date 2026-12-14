# ARCHITECTURE.md — Camadas e fluxo de dados reais

> Descreve a arquitetura **como ela é hoje**, verificada lendo `src/hooks/*`, `src/services/*` e `src/context/*` — não um alvo aspiracional. Onde há uma lacuna conhecida, está marcada como **Débito conhecido**.

## 1. Estrutura de pastas (real)

```
src/
├── components/
│   ├── trip/      → componentes de feature (diálogos, tabelas, gráficos de uma viagem)
│   ├── common/     → primitivas compartilhadas (empty-state, money-input, stat-card...)
│   ├── layout/     → Layout.tsx (shell/header autenticado)
│   └── ui/         → primitivas shadcn/radix, nunca editadas à mão por lógica de negócio
├── config/firebase.ts → init do Firebase client (auth, db, googleProvider)
├── context/        → AuthContext, ToastContext
├── hooks/          → camada de leitura (ver seção 2) + hooks de cálculo puro
├── lib/            → funções puras sem I/O (categorias, moedas, datas, ghost helpers...)
├── pages/          → uma por rota
├── services/       → camada de escrita (ver seção 2)
└── types/index.ts  → único arquivo de tipos de domínio
```

## 2. Duas camadas diferentes, sem indireção comum — leitura ≠ escrita

**Débito conhecido / padrão real a seguir, não uma falha a corrigir sem necessidade**: leitura e escrita não passam pela mesma camada.

- **Leitura**: Componente → hook (`useTrip`, `useActivities`, `useSettlements`, `useUserProfiles`, `useUserTrips`) → `onSnapshot` **direto** no Firestore, dentro do próprio hook. Não existe `getTrip()`/`getExpenses()` na camada de serviço — a leitura reativa vive inteira no hook.
- **Escrita**: Componente/diálogo → `src/services/*.ts` (`createTrip`, `createExpense`, `deleteActivity`...) → Firestore. Hooks **nunca** chamam services; services **nunca** assinam (`onSnapshot`).

```
LEITURA:  Componente ──▶ hook (onSnapshot) ──▶ Firestore
ESCRITA:  Componente ──▶ service (services/*.ts) ──▶ Firestore
```

Ao adicionar um novo domínio, siga esse mesmo split: hook pra ler em tempo real, service pra escrever. Não invente uma terceira camada (repository, use-case) pra um projeto deste tamanho.

## 3. Hooks de cálculo puro (sem Firestore)

- `useTripBalances` — recebe `expenses`/`settlements` já carregados e calcula saldo por membro num `useMemo`. Não faz I/O.
- `useTripRole` — deriva o papel do usuário logado a partir de um `Trip` + `useAuth()`. Não faz I/O.
- `useExchange` — não usa Firestore: busca câmbio ao vivo na AwesomeAPI (`economia.awesomeapi.com.br`), com uma tabela `FALLBACK_RATES` hardcoded se a chamada falhar (`src/hooks/useExchange.ts`).

## 4. Contexts globais (`src/context/`)

- **`AuthContext`**: login por Google (`signInWithPopup`, nunca `signInWithRedirect` — comentário no código explica que o redirect quebra em Safari 16.1+/Chrome 115+/Firefox 109+ porque `authDomain` (`*.firebaseapp.com`) é domínio diferente do app (`*.vercel.app`), e esses browsers bloqueiam storage entre domínios durante o redirect) **e** por e-mail/senha (`register`/`loginWithEmail`, mesmo padrão do CashZ). `register` sempre checa `fetchSignInMethodsForEmail` antes de criar conta, e trata `auth/email-already-in-use` no catch como segunda camada — sem isso, alguém registrando por e-mail/senha um endereço que já tem conta Google criaria uma segunda conta divergente (aconteceu de verdade entre CashZ e planning-trip antes desse fix, ver [SECURITY.md](./SECURITY.md) seção 3). `isGlobalAdmin` é um allowlist de e-mail hardcoded (`GLOBAL_ADMIN_EMAILS`), não um custom claim do Firebase.
- **`ToastContext`**: toast feito à mão (sem lib externa), `showError`/`showSuccess`, auto-dismiss em 5s.

## 5. Padrão de "ghost member" — a regra de domínio mais complexa do app

Um participante sem conta (ex.: cônjuge/filho que não vai logar) é representado por um uid sintético `ghost_<uuid>`, guardado em `trips.ghosts[ghostUid] = {name}` e incluído em `trips.participants`/`trips.roles`. Helpers em `src/lib/members.ts`:

```ts
export function isGhostUid(uid: string) {
    return uid.startsWith('ghost_');
}
```

Três operações tocam esse padrão, todas em `src/services/trips.ts`:

1. **`addGhostMember`** — cria um ghost direto.
2. **`linkGhostToUser`** — liga um ghost a um usuário real depois que ele entra no app; migra **despesas e acertos** que referenciam o ghost (`paidBy`/`participants` em `expenses`, `from`/`to` em `settlements`) pro uid real, em lotes de 499 (limite de 500 por `writeBatch`).
3. **`leaveTripAsGhost`** — o inverso: quando um usuário real sai da viagem, seu uid é trocado por um novo ghost em **despesas e acertos**, preservando o histórico financeiro pros demais.

Mesma classe de operação nas duas direções (trocar um uid por outro em todo lugar que aparece, despesas e acertos), cobertura simétrica desde que `linkGhostToUser` passou a migrar `settlements` também (ver [ROADMAP.md](./ROADMAP.md)).

Nenhuma dessas migrações é atômica (comentário explícito em `linkGhostToUser`: `getDocs` + `writeBatch` não é atômico contra escrita concorrente) — aceito conscientemente porque uma correção 100% atômica exigiria Cloud Function/transação server-side, fora do plano Spark gratuito (ver [FIREBASE.md](./FIREBASE.md)).

## 6. Integração SSO com o CashZ

`src/pages/Sso.tsx`, rota `/sso` (fora de `ProtectedRoute`/`PublicRoute` — é transitória). Recebe um Firebase custom token no hash da URL (`#token=...`), chama `signInWithCustomToken`, limpa o hash do histórico e redireciona pra `/`. O token é gerado do outro lado, por `CashZ/api/auth/trip-token.ts` — ver [SECURITY.md](./SECURITY.md) seção 4 pro trust boundary que isso introduz.

## 7. Roteamento

`react-router-dom` v7, todas as páginas lazy-loaded (`React.lazy` + um único `Suspense` em `App.tsx`) pra não puxar Recharts/Framer Motion antes da hora. `ProtectedRoute` embrulha em `Layout`, exceto a rota de itinerário (`/trip/:tripId/itinerary`), que tem layout próprio imersivo.

`/wallet` (`WalletPage.tsx`) é a única rota **global** que não depende de `:tripId` na URL, mesmo mostrando dado por viagem — agrupa client-side usando `useUserTrips()`. Acessível pelo avatar do header, que virou um `DropdownMenu` (`Layout.tsx`, antes era um `Link` direto pra `/profile`) com "Perfil" e "Carteira".

## 8. Assistente de IA de viagem (`api/ai/`, `src/ai/`)

Primeira vez que o planning-trip tem backend próprio (antes disso, o único código server-side que tocava este projeto era o SSO no repo do CashZ — ver seção 6). Roda inteiramente dentro do próprio projeto Firebase (`planning-trip-6a9cb`), sem cruzar com o CashZ, diferente da integração de SSO/plano.

- **`api/ai/chat.ts`**: único endpoint. Verifica ID token → checa plano ativo de quem está chamando (réplica de `isCashzPremium()`, ver [SECURITY.md](./SECURITY.md) seção 6) → rate limit → circuit-breaker de custo global (`api/ai/_lib/usage.ts`) → monta contexto (viagem + roteiro já cadastrado + resumo financeiro — total/por categoria, a partir de `expenses` — só se o uid for participante) → gera resposta (só Groq, sem fallback — decisão do usuário; `api/ai/_lib/providers/`, modelo `groq/compound` — busca na web embutida quando o modelo decide que precisa, ver seção 6 de SECURITY.md) → grava em `ai_threads`/`ai_messages`.
- **Split de segurança**: a chamada real ao provider (com `GROQ_API_KEY`) só existe em `api/ai/_lib/providers/*` — nunca em `src/`. Mesmo motivo de um achado já corrigido no CashZ (chave de IA vazando no bundle do client).
- **Tools = eager context stuffing, não function-calling nativo**: o endpoint sempre busca a viagem + atividades atuais de uma vez (se houver `tripId`) e injeta no system prompt (`api/ai/_lib/prompt.ts`) — não há um loop de "modelo pede tool → server executa → modelo continua". Mesma simplificação deliberada usada no Consultor Financeiro do CashZ.
- **A IA nunca escreve nada sozinha.** Quando o usuário pede um roteiro, a resposta pode incluir um bloco JSON delimitado (`SUGGESTION_START`/`SUGGESTION_END`, `api/ai/_lib/prompt.ts`) que o client (`src/ai/components/SuggestedItineraryCard.tsx`) transforma em cards com botão "Adicionar" — cada clique chama `createActivity` (o mesmo service do formulário manual), nunca uma tool com permissão de escrita. Mesmo princípio permanente do CashZ ("nenhuma ferramenta de IA escreve dado"), aplicado aqui desde o início. Mesmos 3 tipos de bloco (roteiro/viagem/despesa) usam `extractBlock` (`api/ai/chat.ts`) — acha o JSON por **chaves/colchetes balanceados** depois do marcador de início, não por casar o marcador de fim caractere a caractere; achado real de produção (mesmo bug corrigido no CashZ) — o modelo às vezes emite o fechamento com um nº diferente de `>` do especificado no prompt, e a comparação exata antiga deixava o bloco cru vazar pro balão de chat. O prompt (`buildSystemPrompt`) também proíbe explicitamente confirmar por texto que uma ação foi concluída — só o clique no card conta, o modelo nunca sabe se aconteceu.
- **Renderização real vem de `onSnapshot`** em `ai_messages` (`src/ai/hooks/useAIChat.ts`), não da resposta do `fetch` — a resposta só devolve o `threadId`. Mesmo padrão do CashZ.
- **Sugestão de roteiro ganha coordenada real, geocodificada no servidor** (`enrichActivitiesWithCoordinates` em `api/ai/chat.ts`, usando `api/ai/_lib/geocoding.ts` — ver seção 8.1): o modelo nunca emite lat/lng no JSON (mesmo princípio "nunca invente número" das outras sanitizações), só um texto de local específico o bastante pra geocodificar sem ambiguidade; o servidor resolve isso chamando o Nominatim sequencialmente (rate limit ~1 req/s) depois que a sugestão já foi sanitizada. Itens além do 8º de uma mesma sugestão ficam sem coordenada (teto conservador, roteiro sugerido de uma vez costuma ser um punhado de paradas). Latência real do turno de chat aumenta proporcionalmente ao nº de itens sugeridos — aceito conscientemente em troca de toda sugestão sair com localização plotável.
- **Múltiplas conversas, mesma estrutura do widget de IA do CashZ**: `AiAssistantContext` guarda a thread ativa, compartilhada entre `ThreadList` (lista as conversas do usuário via `useAIThreads`, botão "Nova conversa" zera a thread ativa) e `ChatPanel` (`AiAssistantWidget.tsx`, navegação em pilha lista↔chat, sem Dialog/Popover do shadcn pra poder virar tela cheia no mobile). "Arquivar" uma conversa (`archiveThread`, `src/ai/repositories/aiThreadsRepository.ts`) só marca `archived:true` — histórico continua em `ai_messages`, só some da lista.
- **Sem `ai_config` administrável nem `ai_usage_logs`/`ai_user_limits` por usuário**: provider ativo/fallback e limites de custo são constantes hardcoded no código (`api/ai/_lib/providers/registry.ts`, `api/ai/_lib/usage.ts`) — `/admin` (ver [PROJECT.md](./PROJECT.md) seção 6) tem visão geral e erros reportados, mas não edita config de IA em runtime. Só existe um contador global simples (`ai_usage/global`).

## 8.1 Mapa do roteiro (`react-leaflet`, geocoding via Nominatim)

Única integração externa do projeto que **não** passa por `api/` — porque, ao contrário do provedor de IA (seção 8), não há chave/segredo pra proteger nem custo por token: tiles do OpenStreetMap e geocoding via [Nominatim](https://nominatim.openstreetmap.org) são serviços públicos e gratuitos, chamados direto do client (`src/lib/geocoding.ts`).

- **`Activity.coordinates`** (opcional, ver [DATABASE.md](./DATABASE.md) 2.4) é preenchido por `LocationPicker.tsx` (dentro de `AddActivityDialog.tsx`) de duas formas: busca de endereço (`searchAddress`, debounced 600ms — política de uso do Nominatim pede ~1 req/s) ou clique num `MapContainer` inline (`reverseGeocode` preenche o texto do local a partir do ponto clicado). Também pode ser **removida** (botão "Remover" no próprio picker, quando já há coordenada) — `services/activities.ts` trata isso diferente na criação e na edição: `createActivity` só omite a chave quando não há coordenada (doc novo não tem campo antigo pra apagar); `updateActivity` sempre reflete o estado atual do formulário, então ausência de coordenada vira `deleteField()` de verdade (omitir a chave num `updateDoc` deixaria o valor antigo intacto).
- **`DayRouteMap.tsx`** mostra só as atividades do dia ativo que têm `coordinates` (`getLocatedActivitiesSorted`, `src/lib/dayRoute.ts` — única fonte de verdade do filtro+ordenação, usada também pelo botão de rota abaixo), ordenadas por horário, com uma `Polyline` reta ligando os pontos — **não é rota de rua/GPS real** (exigiria um serviço pago de directions, fora do escopo desta entrega). Cada marcador é numerado (1, 2, 3... via `L.divIcon`, não o ícone padrão do Leaflet) na ordem do horário, com cor diferente pra primeira parada (verde), última (vermelho) e meio do caminho (cor primária do app) — sem isso, marcadores idênticos não davam pra saber qual parada vinha antes/depois só olhando a linha. Vale tanto pra atividade criada manualmente quanto pra sugestão da IA confirmada (ver seção 8 — a IA nunca marca coordenada sozinha, `api/ai/_lib/geocoding.ts` geocodifica o texto do local que ela sugere antes do usuário confirmar o card).
- **Navegação real = deep-link pro Google Maps, não rota própria** (`src/lib/mapLinks.ts`, botão em `DayRouteMapDialog.tsx`): decisão explícita do usuário — GPS/trânsito/replanejamento de verdade sempre exigiria um serviço pago de directions, quebrando o princípio de zero custo recorrente já validado nesta feature inteira (tiles OSM + Nominatim). `buildGoogleMapsRouteUrl` monta uma URL `google.com/maps/dir/?api=1` com todas as paradas localizadas do dia como waypoints (origem deixada em branco de propósito — Google Maps usa a localização atual do usuário automaticamente). Corta em 8 waypoints + 1 destino por precaução (a URL simples sem chave de API paga não documenta um teto oficial, mas na prática Google Maps começa a ignorar/truncar pontos acima disso).
- **`DayRouteMapDialog.tsx`** (`TripItineraryPage.tsx`) é a única forma de ver esse mapa — sob demanda, via botão no cabeçalho do dia (só aparece quando há pelo menos 1 atividade com `coordinates`), painel próprio em tela cheia no mobile (mesmo padrão de `AiAssistantWidget.tsx`, ver [UI_UX.md](./UI_UX.md) seção 4.1 — é onde o uso real se concentra). **Achado real corrigido**: o mapa já foi renderizado sempre visível, inline na página — um bug de medida do Leaflet (ver próximo bullet) fazia ele às vezes desenhar cobrindo a tela inteira, tornando o roteiro e as outras atividades inacessíveis. Passou a montar só quando aberto, dentro de um painel `fixed` + `z-50` que também isola o empilhamento (contexto de stacking próprio) dos `z-index` internos do Leaflet (até 1000 em painéis/controles) — eles não competem mais com o resto da página de jeito nenhum, sob demanda ou não.
- **Ícone padrão do Leaflet quebra com bundler** (Vite não resolve o caminho relativo que a lib usa por padrão) — corrigido uma única vez em `src/lib/leafletIcons.ts`, chamado em `main.tsx` antes de qualquer mapa renderizar.
- **Leaflet mede o container errado dentro de layout dinâmico** (flex, animação do `framer-motion`, `Dialog`/painel ainda abrindo): o cálculo de tamanho no mount pode sair errado e o mapa desenha tiles/controles fora dos limites do próprio container. `MapAutoResize.tsx` (componente compartilhado, filho de todo `MapContainer` do projeto) resolve com `ResizeObserver` — recalcula sempre que o container muda de tamanho de verdade, mais robusto que um `setTimeout` fixo (que quebra se a animação demorar mais que o timeout escolhido).

## 8.2 Carteira de câmbio (`/wallet`, `currency_lots`)

Planejamento pessoal de moeda estrangeira — "quanto já comprei" vs. "quanto as despesas em moeda estrangeira precisam" — **não** um caixa com consumo/reserva real. Decisões de produto que moldaram o desenho (ver [DATABASE.md](./DATABASE.md) 2.5 pro modelo de dado):

- **A própria moeda da despesa é o sinal — sem campo/checkbox separado**: `TripWalletSection` (dentro de `WalletPage.tsx`) filtra `currency !== 'BRL'` sobre as despesas de `useTrip(tripId)`. Achado do usuário testando: uma marcação manual (`paidFromWallet`, existiu numa 1ª versão) era redundante — registrar em EUR/GBP/etc. já significa "preciso ter esse dinheiro físico no destino", nunca "posso pagar em real". Consequência: `AddExpenseDialog.tsx` não pergunta mais taxa/spread pra despesa não-BRL (removido o editor de "Cotação de compra"/presets Wise/Cartão) — `amountBRL` sempre usa cotação de mercado, sem escolha manual, porque não existe mais o conceito de "conversão na hora com taxa de cartão" separado da carteira.
- **Nunca afeta a divisão de gastos**: `Expense.amountBRL` continua sempre vindo da cotação de mercado do momento — o custo real de aquisição da carteira é informação pessoal do dono, nunca muda quanto os outros participantes devem.
- **Por viagem e por participante**, não persiste entre viagens, e só se aplica a viagens com moeda de referência estrangeira (`Trip.baseCurrency !== 'BRL'`) — viagem doméstica não tem esse conceito, mesmo que uma despesa avulsa tenha sido lançada noutra moeda (`WalletPage.tsx` filtra a lista de viagens).
- **Multi-moeda numa mesma viagem já funciona sem tratamento especial**: `summarizeWalletDemand` agrupa por `currency` — uma viagem passando por Londres (GBP) e França (EUR) mostra 2 cards separados, cada um com seu próprio comprado/necessário/falta.
- **Saldo + compras = o que há na carteira; só despesa pendente é demanda**: o botão "Adicionar saldo" grava um `CurrencyLot` com `kind: 'balance'` (dinheiro que já estava em mãos, sem cotação) e "Registrar compra" um `kind: 'purchase'` — os dois somam em `totalAvailable`. Despesa concluída (`purchased`) é abatida do `totalNeeded` e só aparece riscada na lista expandida (`settledItems`/`totalSettled`) — antes a carteira contava despesa já resolvida como se ainda precisasse comprar moeda pra ela.
- **Nunca bloqueia**: uma despesa não-BRL conta como demanda mesmo sem saldo comprado suficiente — o que falta vira um número visível (`shortfall` em `summarizeWalletDemand`, `src/lib/currencyWallet.ts`), nunca um erro. Por isso não existe consumo/reversão de lote — é aritmética pura recalculada a cada leitura, bem mais simples que a 1ª versão cogitada (FIFO com bloqueio, descartada em conversa com o usuário).
- **Necessário é a cota do pool, não o valor cheio da despesa nem quem pagou**: achado real — uma despesa de €750 dividida entre 3 pessoas, registrada de uma vez (`participants` com os 3 uids), deve contar só a cota de quem está no pool (€250 se 1 pessoa do pool participa, €500 se 2), nunca os €750 inteiros nem só pra quem é `paidBy`. `TripWalletSection` busca as despesas da viagem com `useTrip(tripId)` (não filtra por `participants`/`paidBy` na query — ver achado de segurança abaixo) e filtra client-side por `currency !== 'BRL' && participants.some(p => poolUids.includes(p))`; `summarizeWalletDemand(lots, expenses, poolUids)` calcula `amountOriginal / participants.length` × quantos uids do pool estão em `participants` daquela despesa. Cada pessoa precisa ter em mãos a própria cota, independente de quem historicamente pagou a conta.
- **Privada por padrão, compartilhável por decisão mútua** (`wallet_shares`, ver [DATABASE.md](./DATABASE.md) 2.6): `firestore.rules` libera leitura pro próprio `ownerUid`, pro owner/editor da viagem quando o dono é um fantasma (`ghost_*`), **ou** quando existe um `WalletShareDeclaration` nos dois sentidos entre os dois uids pra aquele `tripId` (`hasMutualWalletShare()` na regra — duas chamadas `exists()` por doc ID determinístico, nunca query dentro da regra). Caso de uso real: casal viajando junto com dinheiro unificado — cada um declara unilateralmente ("quero juntar com X"), o pool só ativa quando os dois lados existem. Sem a marcação manual, quem pode "decidir que uma despesa é carteira" deixou de ser uma questão — é só a moeda escolhida na hora de criar a despesa, mesma autoridade de qualquer outro campo (owner/editor).
- **`src/lib/walletShares.ts`** (`computeMutualPartnersByTrip`, pura) calcula os pares mútuos client-side a partir de `useWalletShares()` — dois listeners (`fromUid==uid` / `toUid==uid`, Firestore não faz OR entre campos). `summarizeWalletDemand` (`currencyWallet.ts`) ganha `purchasedByOwner` no retorno — breakdown "Você: €250 · Nome: €250" quando o pool tem mais de um dono, sem mudar a assinatura de entrada (quem filtra o pool certo por viagem é `WalletPage.tsx`, a função só agrupa o que recebe).
- **Tela global na URL (`/wallet`), mas leitura sempre por viagem**: `WalletPage.tsx` lista as viagens não-BRL do usuário (`useUserTrips()`) e renderiza um `TripWalletSection` por viagem — cada instância chama `useCurrencyLots(trip.id, poolUids)` e `useTrip(trip.id)` (reaproveitado, já buscava `expenses` por `tripId`) **próprios**, nunca uma leitura única achatada. Achado de segurança real (2 rodadas): uma query de lista no Firestore só passa se a regra puder ser provada pro conjunto **potencial** de resultados da query, não documento por documento com dado real — `where('participants','array-contains-any',[...])` em `expenses` falhava porque a regra de `expenses` só depende de `tripId`, não `participants`; corrigido reaproveitando `useTrip(tripId)`. Já `currency_lots` tem uma regra que depende de **dois** campos (`tripId` e `ownerUid`), então nem `where('tripId','==',tripId)` sozinho nem `where('ownerUid','in',poolUids)` sozinho bastam — precisa dos dois juntos (`useCurrencyLots(tripId, poolUids)`). Quem é dono do lote/participa do pool na despesa continua filtrado client-side depois da leitura (`poolUids.includes(...)`) só pra granularidade fina (ex. por moeda), nunca como única defesa. Ver [SECURITY.md](./SECURITY.md).
- **Acesso bloqueado de verdade pra quem não tem viagem em moeda estrangeira**, não só escondido: `Layout.tsx` só mostra "Carteira" no dropdown do avatar quando `useUserTrips()` retorna alguma viagem com `baseCurrency !== 'BRL'`; `WalletPage.tsx` redireciona pra `/` sozinho se acessado direto por URL sem nenhuma viagem qualificada (efeito rodando depois de todos os hooks, nunca um early return antes — quebraria as Rules of Hooks).

## 8.3 Mover/copiar o roteiro de um dia (`MoveDayDialog.tsx`)

Caso de uso real: o plano de um dia mudou (ex.: outra cidade) e o roteiro já montado precisa ir pra outro dia sem sobrepor o que já existe. Botão no cabeçalho do dia (só `canEdit`, só com atividades no dia e viagem de mais de 1 dia).

- **Planejamento puro separado da escrita**: `planDayTransfer` (`src/lib/itineraryDays.ts`, sem I/O, testada) calcula o que muda; `transferDayActivities` (`services/activities.ts`) só grava o plano. O diálogo usa o mesmo plano pra pré-visualizar (quantos dias serão empurrados, bloqueio) e pra confirmar.
- **Mover** troca só o `dateId` (mantém `id`, `completed`, `coordinates`). **Copiar** cria docs novos (`completed: false`, `createdAt` novo, `coordinates` só se existir).
- **Conflito no destino**: *Empurrar* (padrão) desce um dia a faixa **contínua** de dias ocupados a partir do destino — a cascata para no primeiro dia vazio, nunca toca nos dias depois de uma lacuna. Ao mover, o dia de origem conta como vazio (por isso mover pra trás não empurra além dele). *Juntar* mistura no mesmo dia (a lista já ordena por `time`).
- **Nunca sai do intervalo da viagem**: decisão do usuário — se a cascata chega ao último dia, ele não desce (não cria um dia a mais, não estende `endDate`); o que desceu do penúltimo se junta ao que já estava nele (`mergedIntoLastDay` no plano, o diálogo avisa). Nunca bloqueia.
- Escrita em lotes de 500 (`BATCH_LIMIT`), não atômica entre lotes (mesmo aceite de `linkGhostToUser`); não há unicidade por dia, então falha parcial nunca perde dado. Sem mudança em `firestore.rules`: `update`/`create` de `activities` já exigem `canEdit`.

## 8.4 Exportação em PDF (roteiro e gastos)

Dois botões, mesmo desenho: "Exportar roteiro em PDF" (ícone no cabeçalho de `TripItineraryPage.tsx`, qualquer participante) e "Exportar gastos" (`TripDetails.tsx`, ao lado de "Nova despesa", qualquer papel). Gera o arquivo **no próprio navegador**, sem backend.

- **Três camadas, como o resto do app**: modelo puro e testado (`lib/itineraryExport.ts`, `lib/expensesExport.ts` — ordem, totais, links, regra de visibilidade) → desenho (`services/itineraryPdf.ts`, `services/expensesPdf.ts`) → peças comuns (`services/pdfKit.ts`: página A4, paleta, capa, tabela com cabeçalho repetido, rodapé "Página X de Y"). Os desenhos ficam em `services/` por serem a "saída" do app (gravam um arquivo no aparelho), não porque escrevam no Firestore.
- **`jspdf` é carregado por `import()` dinâmico** só no clique (chunk próprio de ~130 kB gzip, fora do bundle de entrada) — mesmo tratamento de peso de Recharts/Framer Motion (ver [PERFORMANCE.md](./PERFORMANCE.md)). Nenhuma leitura nova do Firestore: o PDF usa o que a tela já carregou (por isso o roteiro **não** lista participantes — exigiria um listener de perfil por pessoa).
- **Roteiro**: capa com totais e resumo dos dias; por dia, atividades por horário com local, notas, coordenadas e link "Abrir no Google Maps" (`buildGoogleMapsPlaceUrl`, `mapLinks.ts`), mais o link da rota do dia quando há 2+ paradas localizadas. Atividade com `dateId` fora dos dias da viagem não é exportada.
- **Gastos**: capa com total/comprado/pendente, por categoria (com %), por moeda (só se houver moeda estrangeira), saldo entre participantes, acertos e a lista completa (data, descrição, quem pagou, dividido entre, valor original e em R$, status, link de reserva só se `http(s)` via `parseBookingRef`). Ignora os filtros da tabela — é o relatório completo.
- **Visibilidade do PDF = visibilidade da tela**: `buildExpensesExportModel` aplica a regra do `TripDetails` (visualizador só vê despesas em que participa, o próprio saldo e os próprios acertos; owner/editor vê tudo) — o PDF nunca mostra mais do que a tela. Comprovante (`receiptBase64`) não entra no PDF.
- **Limite conhecido de fonte**: Helvetica padrão do PDF só cobre Latin-1 (acentos do português ok). Texto fora disso (kanji de um endereço no Japão, emoji nas notas) vira `?` — `sanitizeForPdf`. Moeda sai como código (`EUR 20,00`), nunca símbolo (`€` não existe na fonte). Sem mapa desenhado dentro do PDF: tiles do OSM não são feitos pra download em massa (ver seção 8.1) — o link do Google Maps cumpre o papel.

## 8.5 Mapa por cidade (`CityMapDialog.tsx`)

Complementa o mapa do dia (8.1): mostra as atividades de **vários dias** de uma vez, pra ver a proximidade entre elas e decidir em que dia cada uma fica. Botão (ícone de mapa) no cabeçalho de `TripItineraryPage.tsx`.

- **"Cidade" = intervalo de dias escolhido na tela (De/Até)**, não uma entidade do modelo — nada novo no Firestore. O intervalo fica no estado da página (sobrevive a fechar/abrir o mapa) e começa no dia ativo. Se um dia o app passar a ter cidade como dado (`Trip.cities`), é mudança de modelo central e precisa ser decidida antes.
- **Painel em tela cheia** no mesmo padrão de `DayRouteMapDialog.tsx` (safe area, `z-50`, mapa montado só quando aberto, `MapAutoResize`). **Formulários abrem no `Dialog` padrão do app** (`MapActivityDialog.tsx`, mesmo visual de `AddActivityDialog.tsx`), nunca em popup/sheet próprio.
- **Dados puros** em `lib/cityMap.ts` (`getRangeDays`, `buildCityMapData`, testados): uma cor por dia (`DAY_COLORS`, literal por causa do Leaflet — mesma exceção de 8.1), paradas numeradas na ordem do horário **dentro do dia** (`getLocatedActivitiesSorted`, a mesma fonte de verdade do mapa do dia) e linha tracejada fina por dia (reta, não rota de rua). Chips por dia ligam/desligam a visibilidade; atividades sem coordenada não aparecem e são contadas num aviso no rodapé.
- **Organizar pelo mapa**: tocar num marcador abre o diálogo com dia + horário → `rescheduleActivity` (`services/activities.ts`), que atualiza **só `dateId` e `time`** — local, notas e coordenadas não mudam. Visualizador abre o mesmo diálogo em modo leitura.
- **Adicionar pelo mapa** (só `canEdit`): buscar endereço (`useAddressSearch`, debounce de 600ms por causa do Nominatim) ou ligar "Marcar" e tocar no mapa (`reverseGeocode`, coordenada como último recurso — igual a `LocationPicker.handleMapPick`). O diálogo pede dia, horário, local (já preenchido com o endereço, editável) e notas e grava com o **mesmo `createActivity`** do formulário manual, com `coordinates` — o endereço é salvo exatamente como no fluxo manual.
- O mapa só reenquadra quando muda o **conjunto** de paradas (`FitToMarkers`), não quando uma parada troca de dia — mover uma atividade não faz o mapa pular. Sem mudança em `firestore.rules` (`update`/`create` de `activities` já exigem `canEdit`) e sem listener novo (usa `useActivities` da página).

## 9. Convenções já validadas (siga-as)

1. Ler é hook+`onSnapshot`; escrever é service. Não misturar.
2. Migração de dado em lote sempre em chunks de 499 (`BATCH_LIMIT` em `trips.ts`), nunca um `writeBatch` sem chunking.
3. Todo id de ghost usa o prefixo `ghost_` e passa por `isGhostUid`/`getMemberName` (`src/lib/members.ts`) pra resolver nome — nunca resolver nome de uid manualmente em componente.
4. Import de `firebase`/contexts é majoritariamente `@/...`, mas alguns hooks usam relativo (`../config/firebase`) — inconsistência existente, não é motivo pra reescrever arquivo que não está sendo tocado por outro motivo.
