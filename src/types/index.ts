export type UserRole = 'OWNER' | 'EDITOR' | 'VIEWER';

export interface UserProfile {
    uid: string;
    email: string;
    displayName: string;
    photoURL: string;
    photoBase64?: string;
    isAdmin?: boolean;
}

export interface Trip {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    ownerId: string;
    participants: string[]; // Array de UIDs dos usuários (Ex: você e sua esposa) — inclui uids fantasma (ghost_*)
    baseCurrency: string; // Moeda de referência da viagem (ex: 'EUR', 'BRL')
    exchangeRates: { [key: string]: number };
    createdAt: number;
    roles: {
        [uid: string]: UserRole; // Mapeia o UID para o papel na viagem
    };
    ghosts?: {
        [ghostUid: string]: { name: string }; // Membros sem login, uid no formato ghost_<uuid>
    };
}

export interface Expense {
    id: string;
    tripId: string;
    description: string;
    category: string;
    amountOriginal: number;
    currency: string;
    amountBRL: number;
    paidBy: string;
    participants: string[]; // Uids (ou ghost_*) que dividem esta despesa
    date: string; // 'yyyy-MM-ddTHH:mm' (input datetime-local) — despesas anteriores a 2026-09-02 podem não ter esse campo, ver docs/DATABASE.md

    spreadApplied?: number;      // O % de taxa aplicado (ex: 1.6) — sempre 0 pra despesa não-BRL desde a simplificação da carteira (ver DATABASE.md 2.2)
    exchangeRateUsed?: number;   // A taxa final (ex: 5.91) — sempre cotação de mercado pra despesa não-BRL
    baseRateAtTime?: number;
    receiptBase64?: string;      // comprovante ÚNICO legado (anterior aos vários anexos); novos vão pra subcoleção receipts
    receiptCount?: number;       // quantos anexos há em expenses/{id}/receipts — só pra mostrar o ícone sem ler a subcoleção
    // true = já foi comprado/reservado de fato; ausente/false = só orçamento
    // (valor estimado). Informativo: não altera saldos nem divisão — ver
    // src/lib/purchaseStatus.ts e docs/DATABASE.md 2.2.
    purchased?: boolean;
    // Código de confirmação ou link da reserva (texto livre, opcional). Só vira
    // link clicável se for http(s) — ver src/lib/bookingRef.ts.
    bookingRef?: string;
}

// Anexo de uma despesa (imagem JPEG ou PDF em data URI), documento de
// expenses/{expenseId}/receipts — ver docs/DATABASE.md 2.2.
export interface ExpenseReceipt {
    id: string;
    data: string;
    name?: string;
    addedAt: number;
}

// Um lote de moeda estrangeira comprado por um participante, pra uma viagem
// específica (não persiste entre viagens — decisão de produto). É
// planejamento ("quanto já comprei" vs. "quanto as despesas marcadas
// carteira precisam"), não um caixa com consumo/reversão — ver
// src/lib/currencyWallet.ts (summarizeWalletDemand) e ARCHITECTURE.md.
export interface CurrencyLot {
    id: string;
    tripId: string;
    ownerUid: string;        // dono do lote — uid real ou ghost_*
    currency: string;        // mesmo CurrencyCode de lib/currencies.ts
    // 'balance' = saldo que a pessoa já tinha em mãos (não foi comprado agora, sem cotação);
    // ausente/'purchase' = compra de câmbio (lotes anteriores a esse campo são sempre compra).
    kind?: 'purchase' | 'balance';
    amountPurchased: number; // quanto entrou na carteira nesse lote (compra ou saldo)
    ratePaidBRL: number;     // R$ por unidade, pago de verdade nesse lote (informativo; 0 em 'balance')
    purchaseDate: string;    // yyyy-MM-dd
    createdAt: number;
}

// Declaração unilateral de "quero juntar minha carteira com a de X, nessa
// viagem". Doc ID determinístico (`${tripId}_${fromUid}_${toUid}`, ver
// services/walletShares.ts) — mútuo (pool ativo) só quando existem os dois
// sentidos (A→B e B→A) pro mesmo tripId, ver src/lib/walletShares.ts.
export interface WalletShareDeclaration {
    id: string; // == `${tripId}_${fromUid}_${toUid}`
    tripId: string;
    fromUid: string;
    toUid: string;
    createdAt: number;
}

// A quais cotas específicas (despesa + participante) um acerto se refere —
// metadado de exibição só, nunca usado no cálculo do saldo total
// (computeTripBalances/firestore.rules continuam usando só Settlement.amount,
// cru). A soma dos `amount` aqui sempre bate com o `amount` do Settlement.
export interface SettlementAllocation {
    expenseId: string;
    uid: string;
    amount: number;
}

export interface Settlement {
    id: string;
    tripId: string;
    from: string; // uid de quem pagou a dívida
    to: string;   // uid de quem recebeu
    amount: number; // em BRL
    createdAt: number;
    allocations?: SettlementAllocation[]; // ausente = acerto "livre" (dado anterior a essa feature, ou sem cota específica)
}

export interface Activity {
    id: string;
    tripId: string;
    dateId: string;
    time: string;
    location: string;
    description: string;
    completed: boolean;
    coordinates?: { lat: number; lng: number }; // opcional — atividades antigas/sem localização escolhida no picker não têm
}