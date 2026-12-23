import type { Expense } from '@/types';

// Anexos de uma despesa: o comprovante único legado (`receiptBase64`, campo do
// doc) mais os da subcoleção (contados em `receiptCount`). Só dá pra saber SE há
// anexo sem ler a subcoleção — por isso o contador.
export function hasReceipts(expense: Pick<Expense, 'receiptBase64' | 'receiptCount'>): boolean {
    return !!expense.receiptBase64 || (expense.receiptCount ?? 0) > 0;
}
