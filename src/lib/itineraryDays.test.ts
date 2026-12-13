import { describe, it, expect } from 'vitest';
import { planDayTransfer } from './itineraryDays';
import type { Activity } from '@/types';

const DAYS = ['2026-05-23', '2026-05-24', '2026-05-25', '2026-05-26', '2026-05-27'];

function act(id: string, dateId: string, extra: Partial<Activity> = {}): Activity {
    return { id, tripId: 't1', dateId, time: '09:00', location: `local ${id}`, description: '', completed: false, ...extra };
}

describe('planDayTransfer', () => {
    it('mover pra dia vazio só troca o dateId da origem', () => {
        const activities = [act('a', '2026-05-24'), act('b', '2026-05-24')];
        const plan = planDayTransfer({ activities, fromId: '2026-05-24', toId: '2026-05-26', dayIds: DAYS, mode: 'move', conflict: 'push' });

        expect(plan).toEqual({
            ok: true,
            relocations: [{ id: 'a', dateId: '2026-05-26' }, { id: 'b', dateId: '2026-05-26' }],
            copies: [],
            pushedDays: 0,
            mergedIntoLastDay: false,
        });
    });

    it('mover o dia 24 pro 25 empurra 25 pro 26 e 26 pro 27 (cascata até o primeiro dia vazio)', () => {
        const activities = [act('a', '2026-05-24'), act('b', '2026-05-25'), act('c', '2026-05-26')];
        const plan = planDayTransfer({ activities, fromId: '2026-05-24', toId: '2026-05-25', dayIds: DAYS, mode: 'move', conflict: 'push' });

        expect(plan).toEqual({
            ok: true,
            relocations: [
                { id: 'c', dateId: '2026-05-27' },
                { id: 'b', dateId: '2026-05-26' },
                { id: 'a', dateId: '2026-05-25' },
            ],
            copies: [],
            pushedDays: 2,
            mergedIntoLastDay: false,
        });
    });

    it('a cascata para no primeiro dia vazio — dias depois da lacuna não são tocados', () => {
        const activities = [act('a', '2026-05-23'), act('b', '2026-05-24'), act('far', '2026-05-27')];
        const plan = planDayTransfer({ activities, fromId: '2026-05-23', toId: '2026-05-24', dayIds: DAYS, mode: 'move', conflict: 'push' });

        expect(plan.ok && plan.relocations).toEqual([
            { id: 'b', dateId: '2026-05-25' },
            { id: 'a', dateId: '2026-05-24' },
        ]);
    });

    it('mover pra trás: o dia de origem vazio absorve a cascata, sem empurrar além dele', () => {
        const activities = [act('a', '2026-05-23'), act('b', '2026-05-24'), act('c', '2026-05-25')];
        const plan = planDayTransfer({ activities, fromId: '2026-05-25', toId: '2026-05-23', dayIds: DAYS, mode: 'move', conflict: 'push' });

        expect(plan).toEqual({
            ok: true,
            relocations: [
                { id: 'b', dateId: '2026-05-25' },
                { id: 'a', dateId: '2026-05-24' },
                { id: 'c', dateId: '2026-05-23' },
            ],
            copies: [],
            pushedDays: 2,
            mergedIntoLastDay: false,
        });
    });

    it('no limite da viagem o último dia não desce: junta com o que desceu do penúltimo', () => {
        const activities = [act('a', '2026-05-24'), act('b', '2026-05-25'), act('c', '2026-05-26'), act('d', '2026-05-27')];
        const plan = planDayTransfer({ activities, fromId: '2026-05-24', toId: '2026-05-25', dayIds: DAYS, mode: 'move', conflict: 'push' });

        expect(plan).toEqual({
            ok: true,
            relocations: [
                { id: 'c', dateId: '2026-05-27' },
                { id: 'b', dateId: '2026-05-26' },
                { id: 'a', dateId: '2026-05-25' },
            ],
            copies: [],
            pushedDays: 2,
            mergedIntoLastDay: true,
        });
    });

    it('destino é o último dia ocupado: nada desce, só junta', () => {
        const activities = [act('a', '2026-05-26'), act('d', '2026-05-27')];
        const plan = planDayTransfer({ activities, fromId: '2026-05-26', toId: '2026-05-27', dayIds: DAYS, mode: 'move', conflict: 'push' });

        expect(plan).toEqual({
            ok: true,
            relocations: [{ id: 'a', dateId: '2026-05-27' }],
            copies: [],
            pushedDays: 0,
            mergedIntoLastDay: true,
        });
    });

    it('juntar não empurra nada', () => {
        const activities = [act('a', '2026-05-24'), act('b', '2026-05-25'), act('c', '2026-05-26'), act('d', '2026-05-27')];
        const plan = planDayTransfer({ activities, fromId: '2026-05-24', toId: '2026-05-25', dayIds: DAYS, mode: 'move', conflict: 'merge' });

        expect(plan).toEqual({ ok: true, relocations: [{ id: 'a', dateId: '2026-05-25' }], copies: [], pushedDays: 0, mergedIntoLastDay: false });
    });

    it('copiar não mexe na origem e cria cópias novas sem completed/id, com coordenadas só quando existem', () => {
        const activities = [
            act('a', '2026-05-24', { completed: true, coordinates: { lat: 1, lng: 2 } }),
            act('b', '2026-05-24'),
        ];
        const plan = planDayTransfer({ activities, fromId: '2026-05-24', toId: '2026-05-26', dayIds: DAYS, mode: 'copy', conflict: 'push' });

        expect(plan.ok && plan.relocations).toEqual([]);
        expect(plan.ok && plan.copies).toEqual([
            { tripId: 't1', dateId: '2026-05-26', time: '09:00', location: 'local a', description: '', coordinates: { lat: 1, lng: 2 } },
            { tripId: 't1', dateId: '2026-05-26', time: '09:00', location: 'local b', description: '' },
        ]);
        expect(plan.ok && 'coordinates' in plan.copies[1]).toBe(false);
    });

    it('copiar pra dia ocupado com "empurrar" mantém a origem ocupada e empurra o destino', () => {
        const activities = [act('a', '2026-05-24'), act('b', '2026-05-25')];
        const plan = planDayTransfer({ activities, fromId: '2026-05-24', toId: '2026-05-25', dayIds: DAYS, mode: 'copy', conflict: 'push' });

        expect(plan.ok && plan.relocations).toEqual([{ id: 'b', dateId: '2026-05-26' }]);
        expect(plan.ok && plan.copies).toHaveLength(1);
    });

    it('rejeita mesmo dia, origem vazia e dia fora da viagem', () => {
        const activities = [act('a', '2026-05-24')];
        const base = { activities, dayIds: DAYS, mode: 'move' as const, conflict: 'push' as const };

        expect(planDayTransfer({ ...base, fromId: '2026-05-24', toId: '2026-05-24' })).toEqual({ ok: false, reason: 'same-day' });
        expect(planDayTransfer({ ...base, fromId: '2026-05-25', toId: '2026-05-26' })).toEqual({ ok: false, reason: 'empty-source' });
        expect(planDayTransfer({ ...base, fromId: '2026-05-24', toId: '2026-06-30' })).toEqual({ ok: false, reason: 'invalid-day' });
    });

    it('ignora atividades órfãs (dateId fora dos dias da viagem) na cascata', () => {
        const activities = [act('a', '2026-05-24'), act('orfa', '2026-04-01')];
        const plan = planDayTransfer({ activities, fromId: '2026-05-24', toId: '2026-05-25', dayIds: DAYS, mode: 'move', conflict: 'push' });

        expect(plan.ok && plan.relocations).toEqual([{ id: 'a', dateId: '2026-05-25' }]);
    });
});
