// src/lib/dates.ts
import { differenceInCalendarDays, format, parseISO } from 'date-fns';

// Datas de viagem são strings 'yyyy-MM-dd' sem timezone. new Date(str) as
// interpreta como UTC meia-noite, o que no fuso do Brasil (UTC-3) exibe o
// dia anterior. Formata a partir da string, sem passar por Date/timezone.
export function formatDateBR(dateStr: string | undefined): string {
    if (!dateStr) return '--/--/----';
    const [year, month, day] = dateStr.split('-');
    return `${day}/${month}/${year}`;
}

// Data/hora da despesa (Expense.date), formato 'yyyy-MM-ddTHH:mm' vindo do
// <input type="datetime-local">. Diferente de formatDateBR: aqui passar por
// parseISO/Date é seguro porque o valor já tem hora explícita (sem o bug de
// meia-noite UTC virar o dia anterior, que só existe pra data pura).
export function formatDateTimeBR(value: string | undefined): string {
    if (!value) return '--/--/---- --:--';
    try {
        return format(parseISO(value), 'dd/MM/yyyy HH:mm');
    } catch {
        return '--/--/---- --:--';
    }
}

// `createdAt` vem de `serverTimestamp()` (ver services/settlements.ts), então
// lido do Firestore é um Timestamp (`toMillis()`), não o `number` que o tipo
// declara — e é null no snapshot local antes do servidor confirmar. Aceita
// número/Date/Timestamp e nunca lança: valor ausente ou inválido vira o
// placeholder (new Date(Timestamp) é Invalid Date e `format` joga RangeError).
export function formatCreatedAtBR(value: unknown): string {
    const placeholder = '--/--/----';
    let millis: unknown = value;
    if (value && typeof value === 'object') {
        const v = value as { toMillis?: () => number; seconds?: number };
        if (typeof v.toMillis === 'function') millis = v.toMillis();
        else if (typeof v.seconds === 'number') millis = v.seconds * 1000;
        else if (value instanceof Date) millis = value.getTime();
    }
    if (typeof millis !== 'number' || !millis) return placeholder;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? placeholder : format(date, 'dd/MM/yyyy');
}

export type TripCountdownStatus = 'upcoming' | 'ongoing' | 'finished';

export interface TripCountdown {
    durationDays: number;
    status: TripCountdownStatus;
    daysUntilStart: number;
    daysUntilEnd: number;
}

// parseISO (diferente de new Date()) interpreta 'yyyy-MM-dd' como meia-noite
// local, então não sofre do mesmo bug de fuso horário.
export function getTripCountdown(startDate: string, endDate: string): TripCountdown {
    const start = parseISO(startDate);
    const end = parseISO(endDate);
    const today = new Date();

    const durationDays = differenceInCalendarDays(end, start) + 1;
    const daysUntilStart = differenceInCalendarDays(start, today);
    const daysUntilEnd = differenceInCalendarDays(end, today);

    const status: TripCountdownStatus = daysUntilEnd < 0 ? 'finished' : daysUntilStart <= 0 ? 'ongoing' : 'upcoming';

    return { durationDays, status, daysUntilStart, daysUntilEnd };
}

// Ordena pela "mais próxima" primeiro: em andamento (a que termina antes,
// primeiro) > futura (a que começa antes, primeiro) > finalizada (a mais
// recente primeiro). Usado em useUserTrips.ts — extraído aqui pra ficar perto
// do resto da lógica de data/status da viagem, mesmo padrão de getTripCountdown.
const STATUS_RANK: Record<TripCountdownStatus, number> = { ongoing: 0, upcoming: 1, finished: 2 };

export function compareTripsByProximity(
    a: { startDate: string; endDate: string },
    b: { startDate: string; endDate: string }
): number {
    const ca = getTripCountdown(a.startDate, a.endDate);
    const cb = getTripCountdown(b.startDate, b.endDate);

    if (ca.status !== cb.status) return STATUS_RANK[ca.status] - STATUS_RANK[cb.status];
    if (ca.status === 'finished') return cb.daysUntilEnd - ca.daysUntilEnd;
    if (ca.status === 'ongoing') return ca.daysUntilEnd - cb.daysUntilEnd;
    return ca.daysUntilStart - cb.daysUntilStart;
}
