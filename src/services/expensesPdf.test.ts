import { describe, it, expect } from 'vitest';
import { buildExpensesExportModel } from '@/lib/expensesExport';
import { buildExpensesPdf } from './expensesPdf';
import type { Expense, Trip } from '@/types';

const trip = { id: 't1', name: 'Lisboa', startDate: '2026-05-23', endDate: '2026-05-27' } as Trip;

describe('buildExpensesPdf', () => {
    it('gera o PDF mesmo com despesa sem categoria/moeda/descrição', async () => {
        const expenses = [
            { id: 'a', tripId: 't1', amountOriginal: 10, amountBRL: 10, date: '2026-05-24T10:00' },
            { id: 'b', tripId: 't1', description: 'Hotel', category: 'Hospedagem', amountOriginal: 100, currency: 'EUR', amountBRL: 600, paidBy: 'u1', participants: ['u1'], bookingRef: 'https://www.booking.com/x' },
        ] as unknown as Expense[];
        const model = buildExpensesExportModel({
            trip, expenses, settlements: [], balances: { u1: 1 }, getName: (u) => u, viewerUid: 'u1', canViewAll: true,
        });

        const doc = await buildExpensesPdf(model);
        expect(doc.getNumberOfPages()).toBeGreaterThan(0);
    });
});
