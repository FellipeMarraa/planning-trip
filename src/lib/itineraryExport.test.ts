import { describe, it, expect } from 'vitest';
import { buildItineraryExportModel } from './itineraryExport';
import type { Activity, Trip } from '@/types';

const trip = { id: 't1', name: 'Lisboa', startDate: '2026-05-23', endDate: '2026-05-25' } as Trip;

function act(id: string, dateId: string, time: string, extra: Partial<Activity> = {}): Activity {
    return { id, tripId: 't1', dateId, time, location: `local ${id}`, description: '', completed: false, ...extra };
}

describe('buildItineraryExportModel', () => {
    it('gera um dia por data da viagem, inclusive os vazios, com data e dia da semana em pt-BR', () => {
        const model = buildItineraryExportModel(trip, []);

        expect(model.totalDays).toBe(3);
        expect(model.days.map((d) => [d.id, d.dateLabel, d.weekDay, d.items.length])).toEqual([
            ['2026-05-23', '23/05/2026', 'sábado', 0],
            ['2026-05-24', '24/05/2026', 'domingo', 0],
            ['2026-05-25', '25/05/2026', 'segunda-feira', 0],
        ]);
        expect(model.periodLabel).toBe('23/05/2026 a 25/05/2026');
    });

    it('ordena por horário, conta concluídas/localizadas e monta os links', () => {
        const model = buildItineraryExportModel(trip, [
            act('b', '2026-05-24', '14:00', { coordinates: { lat: 1, lng: 2 }, completed: true }),
            act('a', '2026-05-24', '09:00', { coordinates: { lat: 3, lng: 4 } }),
            act('c', '2026-05-24', '18:00'),
        ]);
        const day = model.days[1];

        expect(day.items.map((i) => i.time)).toEqual(['09:00', '14:00', '18:00']);
        expect(day.items[0].mapsUrl).toBe('https://www.google.com/maps/search/?api=1&query=3,4');
        expect(day.items[2].mapsUrl).toBeUndefined();
        expect(day.routeUrl).toContain('google.com/maps/dir');
        expect(model.totalActivities).toBe(3);
        expect(model.locatedActivities).toBe(2);
        expect(model.completedActivities).toBe(1);
    });

    it('rota do dia só com 2+ paradas localizadas', () => {
        const model = buildItineraryExportModel(trip, [act('a', '2026-05-23', '09:00', { coordinates: { lat: 1, lng: 2 } })]);
        expect(model.days[0].routeUrl).toBeNull();
    });

    it('atividade fora dos dias da viagem não é exportada nem contada', () => {
        const model = buildItineraryExportModel(trip, [act('orfa', '2026-04-01', '09:00'), act('ok', '2026-05-23', '09:00')]);
        expect(model.totalActivities).toBe(1);
    });
});
