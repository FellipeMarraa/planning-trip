// src/lib/itineraryExport.ts
// Monta, sem I/O, o modelo que o PDF do roteiro desenha (services/itineraryPdf.ts).
// Separado do desenho pra poder testar a organização (ordem, contagens, links)
// sem renderizar PDF.
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import type { Activity, Trip } from '@/types';
import { formatDateBR } from '@/lib/dates';
import { getLocatedActivitiesSorted } from '@/lib/dayRoute';
import { buildGoogleMapsPlaceUrl, buildGoogleMapsRouteUrl } from '@/lib/mapLinks';

export interface ExportItem {
    time: string;
    location: string;
    description: string;
    completed: boolean;
    coordinates?: { lat: number; lng: number };
    mapsUrl?: string;
}

export interface ExportDay {
    id: string;
    dayNumber: number;
    dateLabel: string; // dd/MM/yyyy
    weekDay: string; // "sábado"
    items: ExportItem[];
    // rota do dia no Google Maps — só com 2+ paradas localizadas (1 só já tem o link do próprio local)
    routeUrl: string | null;
}

export interface ExportModel {
    tripName: string;
    periodLabel: string;
    totalDays: number;
    totalActivities: number;
    locatedActivities: number;
    completedActivities: number;
    days: ExportDay[];
}

export function buildItineraryExportModel(trip: Trip, activities: Activity[]): ExportModel {
    const start = parseISO(trip.startDate);
    const totalDays = differenceInCalendarDays(parseISO(trip.endDate), start) + 1;

    const byDay = new Map<string, Activity[]>();
    for (const a of activities) {
        const list = byDay.get(a.dateId);
        if (list) list.push(a); else byDay.set(a.dateId, [a]);
    }

    const days: ExportDay[] = Array.from({ length: Math.max(totalDays, 0) }, (_, i) => {
        const date = addDays(start, i);
        const id = format(date, 'yyyy-MM-dd');
        const sorted = (byDay.get(id) ?? []).slice().sort((a, b) => a.time.localeCompare(b.time));
        const located = getLocatedActivitiesSorted(sorted);

        return {
            id,
            dayNumber: i + 1,
            dateLabel: formatDateBR(id),
            weekDay: format(date, 'EEEE', { locale: ptBR }),
            items: sorted.map((a) => ({
                time: a.time,
                location: a.location,
                description: a.description,
                completed: a.completed,
                ...(a.coordinates ? { coordinates: a.coordinates, mapsUrl: buildGoogleMapsPlaceUrl(a.coordinates) } : {}),
            })),
            routeUrl: located.length >= 2 ? buildGoogleMapsRouteUrl(located.map((a) => a.coordinates)) : null,
        };
    });

    // Só conta o que aparece no PDF — atividade com dateId fora dos dias da
    // viagem (ex.: data da viagem mudou depois) não é exportada nem somada.
    const exported = days.flatMap((d) => d.items);

    return {
        tripName: trip.name,
        periodLabel: `${formatDateBR(trip.startDate)} a ${formatDateBR(trip.endDate)}`,
        totalDays: days.length,
        totalActivities: exported.length,
        locatedActivities: exported.filter((i) => i.coordinates).length,
        completedActivities: exported.filter((i) => i.completed).length,
        days,
    };
}
