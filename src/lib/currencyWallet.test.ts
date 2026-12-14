import { describe, it, expect } from 'vitest';
import { summarizeWalletDemand } from './currencyWallet';
import type { CurrencyLot, Expense } from '@/types';

function lot(overrides: Partial<CurrencyLot> = {}): CurrencyLot {
    return {
        id: 'lot1',
        tripId: 'trip1',
        ownerUid: 'u1',
        currency: 'EUR',
        amountPurchased: 100,
        ratePaidBRL: 5.5,
        purchaseDate: '2026-01-01',
        createdAt: 0,
        ...overrides,
    };
}

function expense(overrides: Partial<Expense> = {}): Expense {
    return {
        id: 'exp1',
        tripId: 'trip1',
        description: 'Jantar',
        category: 'Alimentação',
        amountOriginal: 50,
        currency: 'EUR',
        amountBRL: 297.5,
        paidBy: 'u1',
        participants: ['u1', 'u2'],
        date: '2026-06-01T20:00',
        ...overrides,
    };
}

describe('summarizeWalletDemand', () => {
    it('sem lote nem despesa: lista vazia', () => {
        expect(summarizeWalletDemand([], [], ['u1'])).toEqual([]);
    });

    it('necessário é a cota do pool na despesa, não o valor cheio (achado real: 750€ divididos em 3, minha cota é 250)', () => {
        const result = summarizeWalletDemand(
            [],
            [expense({ id: 'alimentacao', description: 'Alimentação', amountOriginal: 750, participants: ['u1', 'u2', 'u3'], paidBy: 'u2' })],
            ['u1']
        );

        expect(result[0].totalNeeded).toBe(250);
        expect(result[0].items).toEqual([{ expenseId: 'alimentacao', description: 'Alimentação', amountNeeded: 250 }]);
    });

    it('conta a cota de cada membro do pool que participa da mesma despesa (2 do pool = 2 cotas)', () => {
        const result = summarizeWalletDemand(
            [],
            [expense({ amountOriginal: 300, participants: ['u1', 'u2', 'u3'] })],
            ['u1', 'u2']
        );

        // Cota = 300/3 = 100; pool tem 2 participantes nessa despesa (u1, u2) => 200
        expect(result[0].totalNeeded).toBe(200);
    });

    it('despesa em que ninguém do pool participa: necessário zero, não vira item', () => {
        const result = summarizeWalletDemand(
            [],
            [expense({ participants: ['u2', 'u3'] })],
            ['u1']
        );
        expect(result[0].totalNeeded).toBe(0);
        expect(result[0].items).toEqual([]);
    });

    it('não considera quem pagou (paidBy) — só quem divide (participants)', () => {
        const result = summarizeWalletDemand(
            [],
            [expense({ amountOriginal: 100, participants: ['u1', 'u2'], paidBy: 'u2' })],
            ['u1']
        );
        expect(result[0].totalNeeded).toBe(50);
    });

    it('comprado cobre o necessário: shortfall zero', () => {
        const result = summarizeWalletDemand([lot({ amountPurchased: 100 })], [expense({ amountOriginal: 50, participants: ['u1'] })], ['u1']);
        expect(result).toEqual([{
            currency: 'EUR',
            totalPurchased: 100,
            totalBalance: 0,
            totalAvailable: 100,
            totalNeeded: 50,
            totalSettled: 0,
            shortfall: 0,
            surplus: 50,
            items: [{ expenseId: 'exp1', description: 'Jantar', amountNeeded: 50 }],
            settledItems: [],
            purchasedByOwner: [{ ownerUid: 'u1', amount: 100 }],
        }]);
    });

    it('carteira compartilhada: soma comprado por dono separadamente (breakdown)', () => {
        const result = summarizeWalletDemand([
            lot({ id: 'meu', ownerUid: 'marido', amountPurchased: 250 }),
            lot({ id: 'dela', ownerUid: 'esposa', amountPurchased: 250 }),
        ], [expense({ amountOriginal: 300, participants: ['marido'] })], ['marido', 'esposa']);

        expect(result[0].totalPurchased).toBe(500);
        expect(result[0].purchasedByOwner).toEqual(
            expect.arrayContaining([
                { ownerUid: 'marido', amount: 250 },
                { ownerUid: 'esposa', amount: 250 },
            ])
        );
        expect(result[0].purchasedByOwner).toHaveLength(2);
    });

    it('comprado não cobre: shortfall = necessário - comprado', () => {
        const result = summarizeWalletDemand([lot({ amountPurchased: 100 })], [
            expense({ id: 'transporte', description: 'Transporte', amountOriginal: 400, participants: ['u1'] }),
            expense({ id: 'alimentacao', description: 'Alimentação', amountOriginal: 500, participants: ['u1'] }),
        ], ['u1']);

        expect(result).toHaveLength(1);
        expect(result[0].totalPurchased).toBe(100);
        expect(result[0].totalNeeded).toBe(900);
        expect(result[0].shortfall).toBe(800);
        expect(result[0].items).toEqual([
            { expenseId: 'transporte', description: 'Transporte', amountNeeded: 400 },
            { expenseId: 'alimentacao', description: 'Alimentação', amountNeeded: 500 },
        ]);
    });

    it('soma vários lotes da mesma moeda', () => {
        const result = summarizeWalletDemand([
            lot({ id: 'l1', amountPurchased: 100 }),
            lot({ id: 'l2', amountPurchased: 50 }),
        ], [], ['u1']);
        expect(result[0].totalPurchased).toBe(150);
    });

    it('agrupa por moeda separadamente', () => {
        const result = summarizeWalletDemand(
            [lot({ currency: 'EUR', amountPurchased: 100 }), lot({ currency: 'USD', amountPurchased: 200 })],
            [
                expense({ currency: 'EUR', amountOriginal: 50, participants: ['u1'] }),
                expense({ id: 'exp2', currency: 'USD', amountOriginal: 300, participants: ['u1'] }),
            ],
            ['u1']
        );

        const eur = result.find((r) => r.currency === 'EUR')!;
        const usd = result.find((r) => r.currency === 'USD')!;
        expect(eur.shortfall).toBe(0);
        expect(usd.shortfall).toBe(100);
    });

    it('moeda só com lote (sem despesa carteira) aparece com necessário zero', () => {
        const result = summarizeWalletDemand([lot({ currency: 'GBP', amountPurchased: 30 })], [], ['u1']);
        expect(result).toEqual([{
            currency: 'GBP',
            totalPurchased: 30,
            totalBalance: 0,
            totalAvailable: 30,
            totalNeeded: 0,
            totalSettled: 0,
            shortfall: 0,
            surplus: 30,
            items: [],
            settledItems: [],
            purchasedByOwner: [{ ownerUid: 'u1', amount: 30 }],
        }]);
    });

    it('despesa concluída (purchased) é abatida do necessário e vai pra settledItems', () => {
        const result = summarizeWalletDemand([], [
            expense({ id: 'hotel', description: 'Hotel', amountOriginal: 400, participants: ['u1'], purchased: true }),
            expense({ id: 'jantar', description: 'Jantar', amountOriginal: 100, participants: ['u1'] }),
        ], ['u1']);

        expect(result[0].totalNeeded).toBe(100);
        expect(result[0].shortfall).toBe(100);
        expect(result[0].items).toEqual([{ expenseId: 'jantar', description: 'Jantar', amountNeeded: 100 }]);
        expect(result[0].totalSettled).toBe(400);
        expect(result[0].settledItems).toEqual([{ expenseId: 'hotel', description: 'Hotel', amountNeeded: 400 }]);
    });

    it('despesa sem o campo purchased conta como pendente', () => {
        const result = summarizeWalletDemand([], [expense({ amountOriginal: 80, participants: ['u1'], purchased: undefined })], ['u1']);
        expect(result[0].totalNeeded).toBe(80);
        expect(result[0].totalSettled).toBe(0);
    });

    it('só concluídas: nada falta comprar', () => {
        const result = summarizeWalletDemand([], [expense({ amountOriginal: 300, participants: ['u1'], purchased: true })], ['u1']);
        expect(result[0].totalNeeded).toBe(0);
        expect(result[0].shortfall).toBe(0);
    });

    it('saldo informado soma com as compras no disponível e abate o que falta', () => {
        const result = summarizeWalletDemand([
            lot({ id: 'saldo', kind: 'balance', amountPurchased: 200, ratePaidBRL: 0 }),
            lot({ id: 'compra', kind: 'purchase', amountPurchased: 100 }),
            lot({ id: 'legado', amountPurchased: 50 }), // sem `kind` = compra
        ], [expense({ amountOriginal: 500, participants: ['u1'] })], ['u1']);

        expect(result[0].totalBalance).toBe(200);
        expect(result[0].totalPurchased).toBe(150);
        expect(result[0].totalAvailable).toBe(350);
        expect(result[0].shortfall).toBe(150);
        expect(result[0].surplus).toBe(0);
        expect(result[0].purchasedByOwner).toEqual([{ ownerUid: 'u1', amount: 350 }]);
    });

    it('moeda só com saldo aparece com necessário zero', () => {
        const result = summarizeWalletDemand([lot({ kind: 'balance', amountPurchased: 75, ratePaidBRL: 0 })], [], ['u1']);
        expect(result[0].totalAvailable).toBe(75);
        expect(result[0].totalNeeded).toBe(0);
    });
});
