// src/lib/currencyWallet.ts
import type { CurrencyLot, Expense } from '@/types';
import { isPurchased } from '@/lib/purchaseStatus';

export interface WalletDemandItem {
    expenseId: string;
    description: string;
    amountNeeded: number;
}

export interface WalletOwnerContribution {
    ownerUid: string;
    amount: number;
}

export interface WalletCurrencySummary {
    currency: string;
    totalPurchased: number; // só lotes de compra de câmbio
    totalBalance: number;   // só saldo informado (já tinha em mãos)
    totalAvailable: number; // saldo + compras — o que realmente está na carteira
    totalNeeded: number;    // só despesas AINDA pendentes (não compradas)
    totalSettled: number;   // despesas já concluídas (compradas) — abatidas do necessário
    shortfall: number;      // max(0, totalNeeded - totalAvailable)
    surplus: number;        // max(0, totalAvailable - totalNeeded) — o que sobra depois das pendentes
    items: WalletDemandItem[];        // pendentes
    settledItems: WalletDemandItem[]; // concluídas
    purchasedByOwner: WalletOwnerContribution[]; // saldo + compras por dono, pra carteira compartilhada (ver lib/walletShares.ts)
}

function participantShare(expense: Expense): number {
    return expense.amountOriginal / (expense.participants.length || 1);
}

function toDemandItems(expenses: Expense[], poolUids: string[]): WalletDemandItem[] {
    return expenses
        .map((e) => {
            const poolParticipants = e.participants.filter((p) => poolUids.includes(p)).length;
            return {
                expenseId: e.id,
                description: e.description,
                amountNeeded: participantShare(e) * poolParticipants,
            };
        })
        .filter((item) => item.amountNeeded > 0);
}

const sumAmounts = (items: WalletDemandItem[]) => items.reduce((sum, item) => sum + item.amountNeeded, 0);

// Planejamento, não consumo real: soma quanto o pool tem em mãos (saldo
// informado + compras de câmbio) vs. quanto ainda precisa (cota de cada
// membro do pool nas despesas em que ele DIVIDE, não o valor cheio da
// despesa) — cada participante precisa ter em mãos a própria cota em moeda
// local, independente de quem pagou. Uma despesa de €750 dividida em 3 conta
// €250 se só 1 membro do pool participa dela, ou €500 se 2 membros do pool
// participam.
//
// Despesa já concluída (`purchased`, ver lib/purchaseStatus.ts) NÃO entra no
// necessário — já está resolvida, o que falta comprar é só o que ainda está
// pendente. Fica em `settledItems`/`totalSettled` só pra exibir quanto já foi
// abatido. Quem informa o saldo atual está dizendo o que tem agora, então o
// dinheiro já gasto nas concluídas não é descontado de novo do saldo.
//
// `walletExpenses` já vem filtrado pelo chamador pra moeda != BRL (ver
// WalletPage.tsx — busca por tripId via useTrip, nunca por participants/paidBy
// diretamente: uma query cruzando uid de terceiro nesse campo é rejeitada pelo
// Firestore, ver firestore.rules) — pode conter despesa onde nem todo mundo
// do pool participa.
export function summarizeWalletDemand(lots: CurrencyLot[], walletExpenses: Expense[], poolUids: string[]): WalletCurrencySummary[] {
    const currencies = new Set([...lots.map((l) => l.currency), ...walletExpenses.map((e) => e.currency)]);

    return Array.from(currencies).map((currency) => {
        const lotsInCurrency = lots.filter((l) => l.currency === currency);
        const totalBalance = lotsInCurrency.filter((l) => l.kind === 'balance').reduce((sum, l) => sum + l.amountPurchased, 0);
        const totalPurchased = lotsInCurrency.filter((l) => l.kind !== 'balance').reduce((sum, l) => sum + l.amountPurchased, 0);
        const totalAvailable = totalBalance + totalPurchased;

        const purchasedByOwnerMap = new Map<string, number>();
        for (const lot of lotsInCurrency) {
            purchasedByOwnerMap.set(lot.ownerUid, (purchasedByOwnerMap.get(lot.ownerUid) || 0) + lot.amountPurchased);
        }
        const purchasedByOwner: WalletOwnerContribution[] = Array.from(purchasedByOwnerMap.entries())
            .map(([ownerUid, amount]) => ({ ownerUid, amount }));

        const expensesInCurrency = walletExpenses.filter((e) => e.currency === currency);
        const items = toDemandItems(expensesInCurrency.filter((e) => !isPurchased(e)), poolUids);
        const settledItems = toDemandItems(expensesInCurrency.filter(isPurchased), poolUids);
        const totalNeeded = sumAmounts(items);

        return {
            currency,
            totalPurchased,
            totalBalance,
            totalAvailable,
            totalNeeded,
            totalSettled: sumAmounts(settledItems),
            shortfall: Math.max(0, totalNeeded - totalAvailable),
            surplus: Math.max(0, totalAvailable - totalNeeded),
            items,
            settledItems,
            purchasedByOwner,
        };
    });
}
