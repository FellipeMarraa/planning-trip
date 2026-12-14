// src/lib/expensesExport.ts
// Monta, sem I/O, o modelo que o PDF de gastos desenha (services/expensesPdf.ts).
// Aplica aqui a mesma regra de visibilidade da tela (TripDetails): quem só
// visualiza enxerga as despesas em que participa, o próprio saldo e os próprios
// acertos — o PDF nunca pode mostrar mais do que a tela mostra.
import { format } from 'date-fns';
import type { Expense, Settlement, Trip } from '@/types';
import { formatDateBR } from '@/lib/dates';
import { isPurchased } from '@/lib/purchaseStatus';
import { parseBookingRef, type ParsedBookingRef } from '@/lib/bookingRef';

export interface ExpensesExportInput {
    trip: Trip;
    expenses: Expense[];
    settlements: Settlement[];
    balances: Record<string, number>;
    getName: (uid: string) => string;
    viewerUid: string | null;
    canViewAll: boolean;
}

export interface CategoryRow {
    category: string;
    count: number;
    purchasedBRL: number;
    pendingBRL: number;
    totalBRL: number;
    percent: number; // 0–100 do total geral
}

export interface CurrencyRow {
    currency: string;
    count: number;
    totalOriginal: number;
    totalBRL: number;
}

export interface BalanceRow {
    name: string;
    balance: number; // > 0 a receber, < 0 deve
}

export interface SettlementRow {
    dateLabel: string;
    fromName: string;
    toName: string;
    amount: number;
}

export interface ExpenseRow {
    dateLabel: string;
    description: string;
    category: string;
    paidByName: string;
    participantNames: string[];
    amountOriginal: number;
    currency: string;
    amountBRL: number;
    purchased: boolean;
    bookingRef: ParsedBookingRef | null;
}

export interface ExpensesExportModel {
    tripName: string;
    periodLabel: string;
    // aviso quando o PDF mostra só parte do que existe na viagem
    scopeNote: string | null;
    summary: {
        totalBRL: number;
        purchasedBRL: number;
        pendingBRL: number;
        count: number;
        purchasedCount: number;
        pendingCount: number;
    };
    categories: CategoryRow[];
    // vazio quando todas as despesas são em BRL
    currencies: CurrencyRow[];
    balances: BalanceRow[];
    settlements: SettlementRow[];
    expenses: ExpenseRow[];
}

const BALANCE_EPSILON = 0.01;

export function formatMoney(value: number, currency: string): string {
    const n = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
    // Código da moeda em vez do símbolo: "€"/"¥" não existem na fonte padrão do PDF.
    return currency === 'BRL' ? `R$ ${n}` : `${currency} ${n}`;
}

function formatExpenseDate(date: string | undefined): string {
    // 'yyyy-MM-ddTHH:mm' — formata a parte da data direto da string (ver lib/dates.ts)
    return date ? formatDateBR(date.slice(0, 10)) : '--/--/----';
}

export function describeBalance(balance: number): 'receive' | 'owe' | 'even' {
    if (balance > BALANCE_EPSILON) return 'receive';
    if (balance < -BALANCE_EPSILON) return 'owe';
    return 'even';
}

// Despesa vem direto do Firestore: documentos antigos ou criados por outro fluxo
// podem não ter category/currency/description (ou ter null). Um campo faltando
// não pode derrubar o PDF inteiro — cai no mesmo default que a tela usa.
function normalizeExpense(e: Expense): Expense {
    return {
        ...e,
        description: e.description || 'Sem descrição',
        category: e.category || 'Outros',
        currency: e.currency || 'BRL',
        participants: Array.isArray(e.participants) ? e.participants : [],
    };
}

export function buildExpensesExportModel(input: ExpensesExportInput): ExpensesExportModel {
    const { trip, settlements, balances, viewerUid, canViewAll } = input;
    const getName = (uid: string) => (uid ? input.getName(uid) : 'Desconhecido');

    const allExpenses = input.expenses.map(normalizeExpense);
    const visible = canViewAll
        ? allExpenses
        : allExpenses.filter((e) => viewerUid && e.participants.includes(viewerUid));

    let purchasedBRL = 0;
    let pendingBRL = 0;
    let purchasedCount = 0;
    const categoryMap = new Map<string, CategoryRow>();
    const currencyMap = new Map<string, CurrencyRow>();

    for (const e of visible) {
        const brl = Number(e.amountBRL) || 0;
        const original = Number(e.amountOriginal) || 0;
        const done = isPurchased(e);
        if (done) { purchasedBRL += brl; purchasedCount++; } else { pendingBRL += brl; }

        const cat = categoryMap.get(e.category) ?? { category: e.category, count: 0, purchasedBRL: 0, pendingBRL: 0, totalBRL: 0, percent: 0 };
        cat.count++;
        cat.totalBRL += brl;
        if (done) cat.purchasedBRL += brl; else cat.pendingBRL += brl;
        categoryMap.set(e.category, cat);

        const cur = currencyMap.get(e.currency) ?? { currency: e.currency, count: 0, totalOriginal: 0, totalBRL: 0 };
        cur.count++;
        cur.totalOriginal += original;
        cur.totalBRL += brl;
        currencyMap.set(e.currency, cur);
    }

    const totalBRL = purchasedBRL + pendingBRL;
    const categories = [...categoryMap.values()]
        .map((c) => ({ ...c, percent: totalBRL > 0 ? (c.totalBRL / totalBRL) * 100 : 0 }))
        .sort((a, b) => b.totalBRL - a.totalBRL || a.category.localeCompare(b.category, 'pt-BR'));

    const hasForeign = [...currencyMap.keys()].some((c) => c !== 'BRL');
    const currencies = hasForeign
        ? [...currencyMap.values()].sort((a, b) => b.totalBRL - a.totalBRL)
        : [];

    // Saldo: dono/editor vê todo mundo; visualizador só o próprio (igual ao BalancesSummary).
    const balanceUids = canViewAll
        ? Object.keys(balances)
        : viewerUid && viewerUid in balances ? [viewerUid] : [];
    const balanceRows = balanceUids
        .map((uid) => ({ name: getName(uid), balance: balances[uid] ?? 0 }))
        .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name, 'pt-BR'));

    const visibleSettlements = (canViewAll
        ? settlements
        : settlements.filter((s) => s.from === viewerUid || s.to === viewerUid))
        .slice()
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

    const expenses: ExpenseRow[] = visible
        .slice()
        .sort((a, b) => {
            // sem data (despesas antigas) vão pro fim
            if (!a.date !== !b.date) return a.date ? -1 : 1;
            return (a.date || '').localeCompare(b.date || '') || a.description.localeCompare(b.description, 'pt-BR');
        })
        .map((e) => ({
            dateLabel: formatExpenseDate(e.date),
            description: e.description,
            category: e.category,
            paidByName: getName(e.paidBy),
            participantNames: e.participants.map(getName),
            amountOriginal: Number(e.amountOriginal) || 0,
            currency: e.currency,
            amountBRL: Number(e.amountBRL) || 0,
            purchased: isPurchased(e),
            bookingRef: parseBookingRef(typeof e.bookingRef === 'string' ? e.bookingRef : null),
        }));

    return {
        tripName: trip.name,
        periodLabel: `${formatDateBR(trip.startDate)} a ${formatDateBR(trip.endDate)}`,
        scopeNote: canViewAll ? null : 'Mostrando apenas as despesas em que você participa e o seu próprio saldo.',
        summary: {
            totalBRL,
            purchasedBRL,
            pendingBRL,
            count: visible.length,
            purchasedCount,
            pendingCount: visible.length - purchasedCount,
        },
        categories,
        currencies,
        balances: balanceRows,
        settlements: visibleSettlements.map((s) => ({
            dateLabel: s.createdAt ? format(new Date(s.createdAt), 'dd/MM/yyyy') : '--/--/----',
            fromName: getName(s.from),
            toName: getName(s.to),
            amount: Number(s.amount) || 0,
        })),
        expenses,
    };
}
