// src/lib/cityMap.ts
// Dados (sem I/O) do mapa por cidade: agrupa as atividades de um intervalo de
// dias, dá uma cor a cada dia e numera as paradas na ordem do horário. "Cidade"
// aqui é só um intervalo de dias escolhido na tela — não existe entidade
// cidade no modelo (ver docs/ARCHITECTURE.md seção 8.5).
import type { Activity } from '@/types';
import { getLocatedActivitiesSorted, type LocatedActivity } from '@/lib/dayRoute';

export interface TripDayOption {
    id: string; // yyyy-MM-dd
    label: string;
    weekDayShort: string;
    dayNumber: number;
}

// Cores literais, não token do tema: Leaflet desenha fora do CSSOM e não
// resolve var() (mesma exceção documentada em DayRouteMap.tsx). Distintas entre
// si; com mais dias que cores, repete — o número da parada e o chip do dia
// continuam identificando.
export const DAY_COLORS = ['#2563eb', '#ea580c', '#10b981', '#a855f7', '#f43f5e', '#0891b2', '#ca8a04', '#db2777'];

export function getDayColor(index: number): string {
    return DAY_COLORS[((index % DAY_COLORS.length) + DAY_COLORS.length) % DAY_COLORS.length];
}

// Dias entre dois ids, inclusive, em ordem — aceita De > Até (inverte). Id fora
// da viagem = intervalo vazio.
export function getRangeDays(days: TripDayOption[], fromId: string, toId: string): TripDayOption[] {
    const a = days.findIndex((d) => d.id === fromId);
    const b = days.findIndex((d) => d.id === toId);
    if (a === -1 || b === -1) return [];
    return days.slice(Math.min(a, b), Math.max(a, b) + 1);
}

export interface CityMapMarker {
    activity: LocatedActivity;
    dayId: string;
    dayNumber: number;
    order: number; // 1-based, na ordem do horário dentro do dia (só entre as localizadas)
    color: string;
}

export interface CityMapDay {
    id: string;
    dayNumber: number;
    dateLabel: string; // dd/MM
    weekDayShort: string;
    color: string;
    total: number;
    located: number;
    markers: CityMapMarker[];
}

export interface CityMapData {
    days: CityMapDay[];
    // atividades do intervalo sem coordenada — não aparecem no mapa
    unlocatedCount: number;
}

export function buildCityMapData(activities: Activity[], rangeDays: TripDayOption[]): CityMapData {
    let unlocatedCount = 0;

    const days = rangeDays.map((day, index): CityMapDay => {
        const color = getDayColor(index);
        const ofDay = activities.filter((a) => a.dateId === day.id);
        const located = getLocatedActivitiesSorted(ofDay);
        unlocatedCount += ofDay.length - located.length;

        return {
            id: day.id,
            dayNumber: day.dayNumber,
            dateLabel: day.id.split('-').reverse().slice(0, 2).join('/'),
            weekDayShort: day.weekDayShort,
            color,
            total: ofDay.length,
            located: located.length,
            markers: located.map((activity, k) => ({ activity, dayId: day.id, dayNumber: day.dayNumber, order: k + 1, color })),
        };
    });

    return { days, unlocatedCount };
}
