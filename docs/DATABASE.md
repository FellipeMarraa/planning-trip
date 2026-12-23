# DATABASE.md — Coleções Firestore (schema real)

> Documenta as coleções **como existem hoje**, lidas direto de `src/types/index.ts`, `src/services/*.ts` e `firestore.rules`. Não há schema explícito no Firestore — este documento é o schema de fato.

## 1. Visão geral das coleções

| Coleção | Doc ID | Escrita por | Leitura por |
|---|---|---|---|
| `trips` | auto | `services/trips.ts` | `useTrip`, `useUserTrips` |
| `expenses` | auto | `services/expenses.ts`, migrações em `services/trips.ts` | `useTrip` (lista por `tripId`) |
| `settlements` | auto | `services/settlements.ts`, migração em `leaveTripAsGhost` | `useSettlements` |
| `activities` | auto | `services/activities.ts` | `useActivities` |
| `currency_lots` | auto | `services/currencyLots.ts` | `useCurrencyLots` (por `tripId` **e** `ownerUid in poolUids` juntos — nenhum sozinho passa na regra, ver 2.5) |
| `wallet_shares` | determinístico (`${tripId}_${fromUid}_${toUid}`) | `services/walletShares.ts` | `useWalletShares` (só declarações que envolvem o próprio uid) |
| `users` | uid do Firebase Auth | `upsertUserProfile` (`services/users.ts`), chamado a cada login | `useUserProfiles` |
| `invites` | auto (o próprio ID é o token do convite) | `createInvite` (`services/invites.ts`) | `getInvite`/`joinTripByInvite` |
| `ai_threads` | auto | só `api/ai/chat.ts` (Admin SDK) | `src/ai/hooks/useAIChat.ts` (`onSnapshot`, só a própria) |
| `ai_messages` | auto | só `api/ai/chat.ts` (Admin SDK) | `src/ai/hooks/useAIChat.ts` (`onSnapshot`, só a própria thread) |
| `ai_usage` | fixo (`global`) | só `api/ai/_lib/usage.ts` (Admin SDK) | nunca — nem client nem regra permitem leitura |
| `client_logs` | auto | `reportClientError` (`src/lib/reportClientError.ts`), qualquer usuário autenticado, autoatribuído | só admin global (`src/pages/Admin.tsx`) |

Todas as coleções são **top-level, sem subcoleção** — `expenses`/`settlements`/`activities` denormalizam `tripId` e são filtradas com `where('tripId', '==', ...)`.

## 2. Modelos de domínio

### 2.1 `Trip`

```ts
interface Trip {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    ownerId: string;
    participants: string[];       // uids reais + ghost_*
    baseCurrency: string;
    exchangeRates: { [key: string]: number };
    createdAt: number;
    roles: { [uid: string]: 'OWNER' | 'EDITOR' | 'VIEWER' };
    ghosts?: { [ghostUid: string]: { name: string } };
}
```

`exchangeRates` é preenchido na criação com um fallback hardcoded (`EUR: 6.12, GBP: 7.34, USD: 5.45`, em `services/trips.ts`) — os mesmos números duplicados em `useExchange.ts`'s `FALLBACK_RATES`. Se um dia o câmbio de referência mudar, tem que mudar nos dois lugares.

### 2.2 `Expense`

```ts
interface Expense {
    id: string; tripId: string; description: string; category: string;
    amountOriginal: number; currency: string; amountBRL: number;
    paidBy: string; participants: string[]; date: string;
    spreadApplied?: number; exchangeRateUsed?: number; baseRateAtTime?: number;
    receiptBase64?: string;   // comprovante ÚNICO legado
    receiptCount?: number;    // nº de anexos em expenses/{id}/receipts (0..6)
    purchased?: boolean;
    bookingRef?: string;
}
```

Toda despesa é normalizada pra BRL no momento da escrita (`amountBRL`), com a taxa capturada (`exchangeRateUsed`/`baseRateAtTime`/`spreadApplied`) — mesmo que `Trip.baseCurrency` sugira outra moeda de referência, o app é BRL-cêntrico por baixo. Desde a simplificação da carteira de câmbio (ver 2.5), despesa não-BRL sempre usa cotação de mercado (`exchangeRateUsed == baseRateAtTime`, `spreadApplied == 0`) — não existe mais escolha manual de taxa/spread (`AddExpenseDialog.tsx`); esses 3 campos continuam existindo só por compatibilidade com despesa BRL (`exchangeRateUsed/baseRateAtTime == 1`) e despesa não-BRL criada antes dessa simplificação, que pode ter um `spreadApplied` real gravado.

`date` é `yyyy-MM-ddTHH:mm` (valor cru do `<input type="datetime-local">`, `AddExpenseDialog.tsx`) — **campo existia no tipo desde sempre mas nunca era escrito** até 2026-09-02 (sem input no formulário, sem uso em `ExpenseTable.tsx`); despesas criadas antes disso não têm esse campo. Todo código que lê `date` (`allocatePayment` em `settlementAllocation.ts`, `formatDateTimeBR` em `lib/dates.ts`) trata a ausência de forma defensiva, não assume presença.

**Comprovantes (vários por despesa)**: cada anexo é um documento em `expenses/{expenseId}/receipts/{receiptId}` — `{ tripId, data, name?, addedAt }`, onde `data` é um data URI `data:image/jpeg;base64,...` (imagem redimensionada por `resizeReceiptToBase64`, `lib/image.ts`) ou `data:application/pdf;base64,...` (`processReceiptFile`: PDF gravado **como veio**, sem recompressão — o QR code do ingresso fica idêntico ao original). Cada doc tem teto de 700.000 caracteres (~500 KB de arquivo) pra caber sob o 1MB do documento; o limite é por anexo, não da despesa, e há no máximo 6 anexos por despesa (`MAX_RECEIPTS` em `services/expenses.ts` = `receiptCount <= 6` em `firestore.rules`). Subcoleção em vez de array no doc da despesa porque um array dividiria o mesmo 1MB entre todos os anexos, e porque a lista de despesas (listener) não carrega os anexos — só `receiptCount` (inteiro) pra mostrar o ícone; os anexos são lidos uma vez (`fetchExpenseReceipts`, `getDocs`, sem listener) ao abrir o comprovante ou editar a despesa.

Escrita sempre em **um único `writeBatch`** com a despesa (`createExpense`/`updateExpense`), então `receiptCount` nunca diverge do que foi gravado. `deleteExpense` e `deleteTripCascade` apagam os anexos junto (Firestore não apaga subcoleção sozinho; o cascade só consulta as despesas com `receiptCount > 0`). `tripId` é denormalizado no anexo pra regra de `delete` não precisar ler a despesa de cada anexo (limite de 20 acessos de regra por batch); o `create` confere que ele bate com o da despesa-pai (`getAfter`), e o `read` usa a despesa-pai (numa query a regra não prova `resource.data.tripId`). Sem `update` de anexo: trocar = apagar e criar outro. Detalhes em [SECURITY.md](./SECURITY.md).

`receiptBase64` (campo no próprio doc da despesa) é o **comprovante único legado**, de antes dos vários anexos: continua sendo lido e exibido junto com os novos (`hasReceipts`, `lib/receipts.ts`), e removível (`deleteField()` em `updateExpense`); anexos novos nunca vão pra esse campo.

`purchased` marca se a despesa já foi **comprada/reservada de fato** (`true`) ou se ainda é só **orçamento** (ausente/`false`, exibido como "Pendente"). Decisão de produto: o usuário lança primeiro uma estimativa e, quando compra de verdade, marca como comprado e atualiza o valor — por isso o padrão é pendente e **despesa sem o campo (anterior a essa feature, ou criada pelo card de sugestão da IA, que não o envia) conta como pendente**, nunca como comprada (erro inofensivo vs. achar que já reservou). **É informativo**: não entra em `computeTripBalances`, divisão, acertos nem carteira de câmbio — saldos continuam calculados sobre todas as despesas, comprada ou não. Lógica pura em `src/lib/purchaseStatus.ts` (`isPurchased`, `matchesPurchaseFilter`, `summarizePurchases`); toggle de 1 toque via `setExpensePurchased` (`services/expenses.ts`), que só escreve `purchased`/`updatedAt`. `firestore.rules` não precisou mudar: o `update` já é `canEdit`, e a regra de "sair da viagem" restringe só `paidBy`/`participants`. Se um dia pendente passar a não gerar dívida, é uma mudança separada no modelo de saldo.

**Confirmar compra** (`ConfirmPurchaseDialog.tsx`): marcar uma despesa *pendente* como comprada abre um passo com o **valor real** (já preenchido com a estimativa — confirmar sem mexer funciona) e o **código/link da reserva** (`bookingRef`, opcional), gravados juntos por `confirmExpensePurchase` (`services/expenses.ts`, uma única escrita). Só se o valor mudou é que `amountOriginal`/`amountBRL`/`exchangeRateUsed`/`baseRateAtTime` são regravados (`buildPurchaseValueUpdate`, `lib/purchaseStatus.ts`) — com a mesma regra do `AddExpenseDialog` ao editar: despesa não-BRL usa a cotação de mercado do momento, sem spread; sem cotação disponível, reaproveita a taxa da própria despesa (nunca assume 1). Valor igual = cotação histórica intacta. Desmarcar (comprado → pendente) continua em 1 toque e não mexe em valor nem referência.

**Painel por categoria** (`PurchaseChecklist.tsx`, abaixo do card de progresso): agrupa as despesas visíveis por `category` via `groupPurchasesByCategory` (`lib/purchaseStatus.ts`) — Hospedagem e Passagens primeiro, categorias desconhecidas (texto livre) ao fim em ordem alfabética; dentro do grupo, pendentes antes de comprados, cada bloco por data. Só leitura/derivação sobre o que `useTrip` já carrega: sem campo novo, sem query, sem mudança em `firestore.rules`. O check e a linha de reserva são os mesmos da tabela (`purchase-status-parts.tsx`).

`bookingRef` é texto livre (máx. 300 caracteres, `BOOKING_REF_MAX_LENGTH`) editável também no `AddExpenseDialog`. Vazio = campo removido de verdade (`deleteField()`, mesma convenção do comprovante). Na lista (`ExpenseTable.tsx`) só vira link clicável se for **http(s)** (`parseBookingRef`, `lib/bookingRef.ts`, `rel="noopener noreferrer"`); qualquer outra coisa — código de confirmação, `javascript:`, `data:` — é exibida como texto puro.

**Não existe campo separado marcando "despesa de carteira"** — o sinal é a própria `currency`: qualquer despesa não-BRL já é, por definição, demanda de carteira de câmbio do pagador (`WalletPage.tsx`/`TripWalletSection` reaproveita `useTrip(tripId)` e filtra `currency !== 'BRL'` client-side, ver 2.5). Achado do usuário testando: uma marcação manual separada (`paidFromWallet`, existiu numa versão anterior desta feature) era redundante — se você registra em EUR/GBP/etc. é porque precisa ter aquele dinheiro físico no destino, nunca "posso pagar em real"; a moeda escolhida já é o sinal, sem precisar de um segundo campo pra confirmar a mesma coisa.

### 2.5 `CurrencyLot`

```ts
interface CurrencyLot { id: string; tripId: string; ownerUid: string; kind?: 'purchase' | 'balance'; currency: string; amountPurchased: number; ratePaidBRL: number; purchaseDate: string; createdAt: number; }
```

Entrada na carteira de moeda estrangeira, por viagem e por participante (não persiste entre viagens). `kind` diz de onde veio o dinheiro: `'purchase'` = compra de câmbio ("Registrar compra", com `ratePaidBRL`); `'balance'` = saldo que a pessoa já tinha em mãos ("Adicionar saldo", `ratePaidBRL` sempre 0). **Lote sem `kind` (anterior ao saldo) é compra.** As duas formas somam igual na carteira — `kind` só muda o rótulo na lista e o breakdown "Saldo X · Compras Y". Quem informa o saldo deve informar só o que ainda não está registrado como compra (senão conta em dobro — o formulário avisa).

É aritmética de planejamento, não um caixa: `src/lib/currencyWallet.ts` (`summarizeWalletDemand`) soma `amountPurchased` de todos os lotes de uma moeda (`totalAvailable` = saldo + compras) vs. a **cota do pool** em cada despesa não-BRL daquela viagem **que ainda não foi concluída** (`amountOriginal / participants.length`, multiplicada por quantos uids do pool estão em `participants` — nunca o valor cheio da despesa nem só a de quem é `paidBy`, ver [ARCHITECTURE.md](./ARCHITECTURE.md) 8.2), e mostra a diferença ("falta comprar X" = `max(0, totalNeeded - totalAvailable)`). Despesa concluída (`purchased === true`, ver 2.2) **é abatida do necessário** — vai pra `settledItems`/`totalSettled`, só exibida, e o saldo informado não é descontado de novo por ela (quem informa o saldo atual diz o que tem agora). Nada é consumido/reservado de verdade, então não existe `update` nem lógica de reversão (lote errado é apagado e recriado). `ratePaidBRL` é só informativo. `firestore.rules` não valida campos do lote, então `kind` não exigiu mudança de regra.

**Privado por padrão**: `firestore.rules` só libera leitura/escrita pro próprio `ownerUid`, ou pro owner/editor da viagem quando `ownerUid` é um fantasma (`ghost_*`, que não tem login pra gerenciar a própria carteira) — **ou** quando existe compartilhamento mútuo ativo (ver 2.6 `wallet_shares`). A tela `/wallet` (`src/pages/WalletPage.tsx`) lista as viagens não-BRL do usuário (`useUserTrips`) e, pra cada uma, monta um componente `TripWalletSection` próprio que busca **por `tripId`** (`useCurrencyLots(tripId)` + `useTrip(tripId)` reaproveitado pras despesas) — o filtro de "quem é dono/participa do pool" (`poolUids`, o próprio uid + parceiros mútuos daquela viagem) é aplicado client-side depois da leitura, nunca como `where` da query. **Achado importante (2 rodadas de bug pra entender de verdade)**: uma query de lista no Firestore só passa se a regra puder ser provada pro **conjunto potencial de resultados** da query (a forma da query, não o dado real de cada doc) — nunca um filtro silencioso por documento. A regra de `currency_lots` é um OR que depende de **dois** campos, `tripId` e `ownerUid` (`ownerUid == auth.uid` OU `hasMutualWalletShare(tripId, auth.uid, ownerUid)`) — filtrar só por `tripId` deixa `ownerUid` livre (poderia ser de qualquer participante da viagem, que a regra reprova) e nega tudo; filtrar só por `ownerUid in poolUids` deixa `tripId` livre (poderia ser lote de qualquer viagem em que o dono tenha lote) e também nega tudo. A query precisa restringir **os dois campos ao mesmo tempo** (`where('tripId','==',tripId), where('ownerUid','in',poolUids)`) pro Firestore conseguir provar a regra pro conjunto exato pretendido. Isso não é regra geral de "sempre filtrar por tripId" — é regra por regra: `expenses` só depende de `tripId` (`isParticipant(resource.data.tripId)`), então filtrar só por `tripId` (`useTrip`) já basta lá; `currency_lots` depende de `tripId` **e** `ownerUid` juntos, então precisa dos dois. Ver [SECURITY.md](./SECURITY.md). Só acessível (item de menu + rota) por quem participa de ao menos 1 viagem com `baseCurrency !== 'BRL'` (`Layout.tsx`/`WalletPage.tsx`).

### 2.6 `WalletShareDeclaration` (coleção `wallet_shares`, doc ID determinístico)

```ts
interface WalletShareDeclaration { id: string; tripId: string; fromUid: string; toUid: string; createdAt: number; }
```

Declaração **unilateral** de "quero juntar minha carteira com a de X, nessa viagem" — caso de uso real: casal viajando junto, dinheiro unificado (ela tem €250, ele tem €250, juntos validam contra €500 de necessidade, mesmo a divisão de despesa continuando igual pros dois). Doc ID = `${tripId}_${fromUid}_${toUid}` (nunca auto-ID) — permite a regra do Firestore checar existência via `exists()` direto por caminho, sem query. **Mútuo** (pool ativo, libera leitura cruzada de `currency_lots`) só quando existem os dois sentidos (`A_B` e `B_A`) pro mesmo `tripId` — uma declaração sozinha não expõe nada, `src/lib/walletShares.ts` (`computeMutualPartnersByTrip`) calcula isso client-side a partir de dois listeners (`useWalletShares.ts`, um `where('fromUid','==',uid)` e outro `where('toUid','==',uid)` — Firestore não faz OR entre campos numa query só). Sem `update` — revogar (apagar) e declarar de novo, se precisar mudar algo. Não se aplica a fantasma (sem login, não tem como declarar a própria metade).

### 2.3 `Settlement`

```ts
interface Settlement { id: string; tripId: string; from: string; to: string; amount: number; createdAt: number; allocations?: SettlementAllocation[]; }
interface SettlementAllocation { expenseId: string; uid: string; amount: number; }
```

`amount` é sempre em BRL (comentário no tipo). Representa "`from` pagou `to`" — um registro de quitação de dívida, não uma despesa. `allocations` (opcional) diz a quais cotas específicas (despesa + participante) esse valor se refere — metadado de exibição só, a lista detalhada de dívidas (`MemberDebtModal.tsx`) usa isso pra saber exatamente qual item já foi coberto, mas **o saldo total nunca depende disso** — `computeTripBalances`/`firestore.rules` continuam usando só `amount` cru. Acerto sem `allocations` (dado anterior a essa feature, ou pagamento sem vínculo com item nenhum) ainda abate do total de forma genérica.

Quem pode registrar: qualquer `OWNER`/`EDITOR` da viagem, entre **quaisquer** dois participantes (não precisa ser uma das partes envolvidas) — é o que permite um editor "marcar como pago" a dívida de outra pessoa. `VIEWER` nunca cria acerto nenhum.

**Desfazer** ("marcar como pago" por engano, `undoExpensePayment` em `services/settlements.ts`): se o acerto foi criado só pra essa cota (`allocations` com 1 item — sempre o caso do botão "marcar como pago"), apaga o documento inteiro. Se o acerto também cobre outras despesas (pagamento livre auto-alocado em várias, ver `allocatePayment` em `lib/settlementAllocation.ts`), remove só a alocação em questão e subtrai o valor correspondente do `amount` — nunca apaga o acerto inteiro nesse caso, senão desfaria o pagamento de itens não relacionados.

### 2.4 `Activity`

```ts
interface Activity { id: string; tripId: string; dateId: string; time: string; location: string; description: string; completed: boolean; coordinates?: { lat: number; lng: number }; }
```

`dateId` agrupa atividades por dia no itinerário — chave de agrupamento denormalizada, não uma referência a outro doc. Mover o roteiro de um dia (ver [ARCHITECTURE.md](./ARCHITECTURE.md) seção 8.3) é só reescrever `dateId` em lote.

`coordinates` é opcional e aditivo — preenchido só quando o usuário escolhe a localização via `LocationPicker.tsx` (busca de endereço ou clique no mapa, ver [ARCHITECTURE.md](./ARCHITECTURE.md)); atividades criadas antes dessa feature, ou onde o usuário só digitou o texto livre em `location`, não têm o campo. `DayRouteMap.tsx` filtra só as atividades com `coordinates` pra desenhar o mapa do dia — nenhuma leitura/escrita trata a ausência do campo como erro.

### 2.5 `UserProfile` (coleção `users`)

```ts
interface UserProfile { uid: string; email: string; displayName: string; photoURL: string; photoBase64?: string; isAdmin?: boolean; }
```

Cache leve do perfil, separado do Firebase Auth, pra outros participantes conseguirem ler nome/foto de um membro sem precisar de Admin SDK. Upsertado a cada login (`setDoc(..., {merge:true})`), nunca deletado automaticamente.

`photoBase64` é o avatar customizado (upload próprio via `uploadAvatar`, ver [FIREBASE.md](./FIREBASE.md) seção 4) — data URI JPEG, tem prioridade sobre `photoURL` (Google) na exibição. O upsert de login nunca escreve esse campo, só o próprio `uploadAvatar` — senão o próximo login apagaria a foto customizada.

`isAdmin` é o admin GLOBAL do sistema (nada a ver com `trips/{id}.ownerId`) — **fora** da whitelist de campos que `upsertUserProfile`/o client conseguem gravar (`firestore.rules`), só setável manualmente no Firebase Console. Ver [SECURITY.md](./SECURITY.md) seção 3.

**Campos extras gravados mas fora dessa interface TS** (mesmo padrão de drift descrito em 2.2): o doc também carrega `plan?: 'free'|'premium'|'annual'`, `planExpiresAt?: string|null` e `planSyncedAt?: Timestamp` — status de plano sincronizado do CashZ (ver [SECURITY.md](./SECURITY.md) seção 5), escritos só pelo Admin SDK do CashZ, nunca pelo client (`services/users.ts` não os conhece). Um doc de usuário que nunca fez SSO nem teve o próprio `plan-status` sincronizado simplesmente não tem esses campos — trate ausência como "desconhecido/free", nunca como erro.

### 2.6 `invites`

```ts
interface InviteData { tripId: string; role: 'EDITOR' | 'VIEWER'; createdBy: string; createdAt: number; }
```

O próprio ID do documento é o segredo — imprevisível o suficiente pra servir de token de convite (ver regra em [SECURITY.md](./SECURITY.md) seção 1). `update`/`delete` são sempre negados pela regra — não existe revogação de convite hoje.

### 2.7 `ai_threads` / `ai_messages`

```ts
interface AiThread { userId: string; tripId: string | null; title: string; archived: boolean; createdAt: Timestamp; updatedAt: Timestamp; lastMessagePreview?: string; }
interface AiMessage { threadId: string; userId: string; role: 'user' | 'assistant'; content: string; suggestedActivities?: SuggestedActivity[] | null; suggestedTrip?: SuggestedTrip | null; suggestedExpense?: SuggestedExpense | null; tripId?: string | null; provider?: string; createdAt: Timestamp; }
```

Só o `api/ai/chat.ts` escreve conteúdo (Admin SDK) — client nunca escreve direto, só lê a própria conversa. Única exceção: o dono pode fazer `updateDoc` do campo `archived` em `ai_threads` (`firestore.rules` restringe via `diff().affectedKeys().hasOnly(['archived'])`) — "arquivar" só esconde da lista (`src/ai/repositories/aiThreadsRepository.ts`), não apaga `ai_messages`. `tripId` em `ai_threads` é opcional: `null` quando a conversa começou fora do contexto de uma viagem. `suggestedActivities`/`suggestedTrip`/`suggestedExpense`, quando presentes numa mensagem do assistente, são sugestões (roteiro/viagem/despesa) que ainda não foram confirmadas pelo usuário — sempre sanitizadas server-side (`sanitizeSuggested*` em `api/ai/chat.ts`, nunca confia no shape que o modelo emite) e escritas de verdade só quando o usuário clica confirmar no card (`src/ai/components/Suggested*Card.tsx`) — ver [SECURITY.md](./SECURITY.md) seção 6. Cada item de `suggestedActivities` ganha `coordinates?` best-effort via geocoding server-side (nunca vindo do modelo, ver [ARCHITECTURE.md](./ARCHITECTURE.md) seção 8) antes de ser gravado aqui.

### 2.8 `ai_usage/global`

```ts
interface AiUsageGlobal { spentUsd: number; periodStart: string; }
```

Circuit-breaker de custo mensal simples — sem leitura nem escrita liberada pro client em nenhuma hipótese (`allow read, write: if false`). Reseta quando `periodStart` não é mais do mês corrente (checado inline a cada chamada, sem cron — mesmo padrão do CashZ).

## 3. Padrão "ghost member" — impacto no dado

Um `ghost_<uuid>` aparece em `trips.participants`/`trips.roles` como qualquer uid real, e pode aparecer em `expenses.paidBy`/`expenses.participants` e `settlements.from`/`settlements.to`. Ver o fluxo completo de criação/vínculo/saída em [ARCHITECTURE.md](./ARCHITECTURE.md) seção 5, incluindo o **Débito conhecido** de `linkGhostToUser` não migrar `settlements`.

## 4. Relacionamentos (sem joins — resolvidos no client)

`expenses`/`settlements`/`activities` referenciam `trips` só por `tripId` (string solta, sem `DocumentReference`). Resolver "despesas da viagem X" é sempre uma query `where('tripId','==', X)` com `limit(1000)` como teto de segurança (ver [PERFORMANCE.md](./PERFORMANCE.md)) — nunca uma leitura de subcoleção.

## 5. Índices

`firestore.indexes.json` existe e reflete exatamente os índices compostos ativos no projeto (checar com `firebase firestore:indexes --project planning-trip-6a9cb` se desconfiar de drift). Cinco hoje: `activities` (`tripId` + `time`), `ai_messages` (`threadId` + `createdAt`, usado pela query do servidor em `api/ai/chat.ts`), `ai_messages` (`userId` + `threadId` + `createdAt`, usado pela query do client em `useAIChat.ts` — precisa do `userId` porque a regra do Firestore checa esse campo e uma *query* só passa se algum `where` já filtrar exatamente o campo que a regra usa, senão a lista inteira é negada mesmo que cada doc individualmente passasse), `ai_threads` (`userId` + `archived` + `updatedAt`, lista de conversas em `useAIThreads.ts`), `trips` (`participants` array-contains + `createdAt`). Os dois primeiros existiam antes de qualquer um ser capturado no arquivo — foram criados manualmente clicando no link de erro do Firebase quando a query correspondente rodou pela primeira vez, sem nunca ter sido registrados no repo (débito corrigido agora). Se uma query nova combinar filtro de igualdade com `orderBy`/`array-contains` numa combinação ainda não coberta, o Firebase recusa em runtime com um link pra criar o índice — **sempre** adicionar o índice resultante em `firestore.indexes.json` e rodar `firebase deploy --only firestore:indexes` no mesmo commit, nunca só clicar no link e deixar por isso mesmo (foi exatamente esse hábito que gerou o drift que acabou de ser corrigido).

## 6. Regras para qualquer coleção nova

1. Sempre `where('tripId','==', ...)` pra escopar por viagem — nunca uma coleção "solta" sem dono.
2. Sempre `limit(...)` como teto de segurança na leitura (ver [FIREBASE.md](./FIREBASE.md)).
3. Adicionar a regra correspondente em `firestore.rules` **no mesmo commit** — nunca uma coleção nova sem regra (o catch-all final já nega tudo que não tem `match` explícito, então esquecer a regra derruba a feature, não vaza dado).
4. Se a coleção participa do fluxo de "sair da viagem"/ghost, replicar o padrão de `update` restrito por campo (ver `expenses`/`settlements` em `firestore.rules`), nunca liberar `update` geral pra participante não-editor só pra viabilizar a troca de uid.
