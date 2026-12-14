import { describe, it, expect } from 'vitest';
import { buildExpensesExportModel, describeBalance, formatMoney } from './expensesExport';
import type { Expense, Settlement, Trip } from '@/types';

const trip = { id: 't1', name: 'Lisboa', startDate: '2026-05-23', endDate: '2026-05-27' } as Trip;
const names: Record<string, string> = { u1: 'Ana', u2: 'Bia', u3: 'Caio' };
const getName = (uid: string) => names[uid] ?? uid;

function exp(id: string, extra: Partial<Expense> = {}): Expense {
    return {
        id, tripId: 't1', description: `desp ${id}`, category: 'Alimentação',
        amountOriginal: 100, currency: 'BRL', amountBRL: 100,
        paidBy: 'u1', participants: ['u1', 'u2'], date: '2026-05-24T12:00', ...extra,
    };
}

const base = { trip, getName, settlements: [] as Settlement[], balances: { u1: 50, u2: -30, u3: -20 } };

describe('buildExpensesExportModel', () => {
    it('soma totais, comprado/pendente e agrupa por categoria ordenando pelo maior total', () => {
        const model = buildExpensesExportModel({
            ...base, viewerUid: 'u1', canViewAll: true,
            expenses: [
                exp('a', { category: 'Transporte', amountBRL: 300, purchased: true }),
                exp('b', { category: 'Alimentação', amountBRL: 100 }),
                exp('c', { category: 'Alimentação', amountBRL: 100, purchased: true }),
            ],
        });

        expect(model.summary).toEqual({ totalBRL: 500, purchasedBRL: 400, pendingBRL: 100, count: 3, purchasedCount: 2, pendingCount: 1 });
        expect(model.categories.map((c) => [c.category, c.totalBRL, c.count])).toEqual([['Transporte', 300, 1], ['Alimentação', 200, 2]]);
        expect(model.categories[0].percent).toBeCloseTo(60);
        expect(model.categories[1]).toMatchObject({ purchasedBRL: 100, pendingBRL: 100 });
    });

    it('lista por moeda só quando existe alguma não-BRL', () => {
        const onlyBrl = buildExpensesExportModel({ ...base, viewerUid: 'u1', canViewAll: true, expenses: [exp('a')] });
        expect(onlyBrl.currencies).toEqual([]);

        const mixed = buildExpensesExportModel({
            ...base, viewerUid: 'u1', canViewAll: true,
            expenses: [exp('a'), exp('b', { currency: 'EUR', amountOriginal: 20, amountBRL: 120 }), exp('c', { currency: 'EUR', amountOriginal: 30, amountBRL: 180 })],
        });
        expect(mixed.currencies).toEqual([
            { currency: 'EUR', count: 2, totalOriginal: 50, totalBRL: 300 },
            { currency: 'BRL', count: 1, totalOriginal: 100, totalBRL: 100 },
        ]);
    });

    it('visualizador só vê despesas em que participa, o próprio saldo e os próprios acertos', () => {
        const settlements: Settlement[] = [
            { id: 's1', tripId: 't1', from: 'u2', to: 'u1', amount: 10, createdAt: 1 },
            { id: 's2', tripId: 't1', from: 'u2', to: 'u3', amount: 99, createdAt: 2 },
        ];
        const model = buildExpensesExportModel({
            ...base, settlements, viewerUid: 'u3', canViewAll: false,
            expenses: [exp('a', { participants: ['u1', 'u2'] }), exp('b', { participants: ['u1', 'u3'], amountBRL: 40 })],
        });

        expect(model.expenses.map((e) => e.description)).toEqual(['desp b']);
        expect(model.summary.totalBRL).toBe(40);
        expect(model.balances).toEqual([{ name: 'Caio', balance: -20 }]);
        expect(model.settlements.map((s) => s.amount)).toEqual([99]);
        expect(model.scopeNote).toMatch(/apenas/);
    });

    it('dono/editor vê todos os saldos e acertos, sem aviso de escopo', () => {
        const settlements: Settlement[] = [{ id: 's1', tripId: 't1', from: 'u2', to: 'u1', amount: 10, createdAt: 1700000000000 }];
        const model = buildExpensesExportModel({ ...base, settlements, viewerUid: 'u1', canViewAll: true, expenses: [exp('a')] });

        expect(model.balances.map((b) => b.name)).toEqual(['Ana', 'Caio', 'Bia']);
        expect(model.settlements).toHaveLength(1);
        expect(model.scopeNote).toBeNull();
    });

    it('acerto com createdAt como Timestamp do Firestore ou inválido não quebra (RangeError: Invalid time value)', () => {
        const settlements = [
            { id: 's1', tripId: 't1', from: 'u2', to: 'u1', amount: 10, createdAt: { toMillis: () => 1700000000000 } },
            { id: 's2', tripId: 't1', from: 'u2', to: 'u1', amount: 5, createdAt: { foo: 'bar' } },
        ] as unknown as Settlement[];
        const model = buildExpensesExportModel({ ...base, settlements, viewerUid: 'u1', canViewAll: true, expenses: [exp('a')] });

        expect(model.settlements).toHaveLength(2);
        expect(model.settlements[1].dateLabel).toBe('--/--/----');
    });

    it('ordena despesas por data (sem data por último) e resolve nomes e reserva', () => {
        const model = buildExpensesExportModel({
            ...base, viewerUid: 'u1', canViewAll: true,
            expenses: [
                exp('semdata', { date: '' }),
                exp('tarde', { date: '2026-05-25T09:00' }),
                exp('cedo', { date: '2026-05-23T09:00', bookingRef: 'https://booking.com/x' }),
            ],
        });

        expect(model.expenses.map((e) => e.description)).toEqual(['desp cedo', 'desp tarde', 'desp semdata']);
        expect(model.expenses[0]).toMatchObject({ dateLabel: '23/05/2026', paidByName: 'Ana', participantNames: ['Ana', 'Bia'], bookingRef: { kind: 'url' } });
        expect(model.expenses[2].dateLabel).toBe('--/--/----');
    });

    it('viagem sem despesas gera modelo vazio sem quebrar', () => {
        const model = buildExpensesExportModel({ ...base, viewerUid: 'u1', canViewAll: true, expenses: [] });
        expect(model.summary.totalBRL).toBe(0);
        expect(model.categories).toEqual([]);
        expect(model.expenses).toEqual([]);
    });
});

describe('formatMoney / describeBalance', () => {
    it('usa o código da moeda (símbolo € não existe na fonte do PDF)', () => {
        expect(formatMoney(1234.5, 'BRL')).toBe('R$ 1.234,50');
        expect(formatMoney(20, 'EUR')).toBe('EUR 20,00');
    });

    it('trata saldo quase zero como quitado', () => {
        expect(describeBalance(0.004)).toBe('even');
        expect(describeBalance(10)).toBe('receive');
        expect(describeBalance(-10)).toBe('owe');
    });
});

describe('buildExpensesExportModel com despesa incompleta', () => {
    it('usa defaults em vez de deixar campo ausente/nulo chegar ao PDF', () => {
        const broken = exp('x', {
            category: undefined, currency: undefined, description: undefined, paidBy: undefined,
            participants: undefined, bookingRef: 123,
        } as unknown as Partial<Expense>);

        const model = buildExpensesExportModel({ ...base, viewerUid: 'u1', canViewAll: true, expenses: [broken] });

        expect(model.categories[0].category).toBe('Outros');
        expect(model.expenses[0]).toMatchObject({
            description: 'Sem descrição', currency: 'BRL', paidByName: 'Desconhecido', participantNames: [], bookingRef: null,
        });
    });
});
