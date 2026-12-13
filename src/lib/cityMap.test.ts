import { describe, it, expect } from 'vitest';
import { buildCityMapData, DAY_COLORS, getDayColor, getRangeDays, type TripDayOption } from './cityMap';
import type { Activity } from '@/types';

const DAYS: TripDayOption[] = ['2026-05-20', '2026-05-21', '2026-05-22', '2026-05-23'].map((id, i) => ({
    id, label: id, weekDayShort: 'sex', dayNumber: i + 1,
}));

function act(id: string, dateId: string, time: string, located = true): Activity {
    return { id, tripId: 't', dateId, time, location: `local ${id}`, description: '', completed: false, ...(located ? { coordinates: { lat: 1, lng: 2 } } : {}) };
}

describe('getRangeDays', () => {
    it('devolve os dias entre os dois ids, inclusive', () => {
        expect(getRangeDays(DAYS, '2026-05-21', '2026-05-23').map((d) => d.id)).toEqual(['2026-05-21', '2026-05-22', '2026-05-23']);
    });

    it('aceita De depois de Até (inverte) e um dia só', () => {
        expect(getRangeDays(DAYS, '2026-05-22', '2026-05-21').map((d) => d.id)).toEqual(['2026-05-21', '2026-05-22']);
        expect(getRangeDays(DAYS, '2026-05-22', '2026-05-22')).toHaveLength(1);
    });

    it('id fora da viagem = intervalo vazio', () => {
        expect(getRangeDays(DAYS, '2026-05-21', '2030-01-01')).toEqual([]);
    });
});

describe('getDayColor', () => {
    it('repete as cores quando há mais dias que cores', () => {
        expect(getDayColor(0)).toBe(DAY_COLORS[0]);
        expect(getDayColor(DAY_COLORS.length)).toBe(DAY_COLORS[0]);
    });
});

describe('buildCityMapData', () => {
    it('numera as paradas por horário dentro de cada dia e dá uma cor por dia', () => {
        const data = buildCityMapData(
            [act('b', '2026-05-20', '14:00'), act('a', '2026-05-20', '09:00'), act('c', '2026-05-21', '10:00')],
            DAYS.slice(0, 2)
        );

        expect(data.days[0].markers.map((m) => [m.activity.id, m.order])).toEqual([['a', 1], ['b', 2]]);
        expect(data.days[1].markers.map((m) => [m.activity.id, m.order])).toEqual([['c', 1]]);
        expect(data.days[0].color).not.toBe(data.days[1].color);
        expect(data.days[0]).toMatchObject({ dateLabel: '20/05', dayNumber: 1, total: 2, located: 2 });
    });

    it('conta as sem localização à parte e não as põe no mapa', () => {
        const data = buildCityMapData([act('a', '2026-05-20', '09:00'), act('x', '2026-05-20', '10:00', false)], DAYS.slice(0, 1));

        expect(data.days[0]).toMatchObject({ total: 2, located: 1 });
        expect(data.unlocatedCount).toBe(1);
    });

    it('ignora atividades de dias fora do intervalo', () => {
        const data = buildCityMapData([act('a', '2026-05-23', '09:00')], DAYS.slice(0, 2));
        expect(data.days.flatMap((d) => d.markers)).toEqual([]);
        expect(data.unlocatedCount).toBe(0);
    });
});
