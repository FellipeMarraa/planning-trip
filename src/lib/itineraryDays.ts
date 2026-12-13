// src/lib/itineraryDays.ts
// Planejamento puro (sem I/O) de mover/copiar o roteiro de um dia pra outro.
// Quem escreve no Firestore é services/activities.ts (transferDayActivities).
import type { Activity } from '@/types';

export type DayTransferMode = 'move' | 'copy';

// 'push'  = o que já existe no destino (e nos dias seguintes colados nele) desce
//           um dia, pra nada ficar encavalado.
// 'merge' = junta com o que já existe no destino, sem mexer em outros dias.
export type DayTransferConflict = 'push' | 'merge';

export interface DayTransferInput {
    activities: Activity[];
    fromId: string;
    toId: string;
    // ids (yyyy-MM-dd) dos dias da viagem, em ordem — o teto do "empurrar".
    dayIds: string[];
    mode: DayTransferMode;
    conflict: DayTransferConflict;
}

export interface ActivityCopy {
    tripId: string;
    dateId: string;
    time: string;
    location: string;
    description: string;
    coordinates?: { lat: number; lng: number };
}

export type DayTransferPlan =
    | {
        ok: true;
        // atividades que só trocam de dia (movidas + empurradas), na ordem em que devem ser gravadas
        relocations: { id: string; dateId: string }[];
        // atividades novas (modo copiar)
        copies: ActivityCopy[];
        // quantos dias já ocupados foram empurrados
        pushedDays: number;
        // a cascata chegou no último dia da viagem: ele não desce (não existe dia
        // depois), então o que desceu do penúltimo se junta ao que já estava nele
        mergedIntoLastDay: boolean;
    }
    | { ok: false; reason: 'same-day' | 'empty-source' | 'invalid-day' };

export function planDayTransfer({ activities, fromId, toId, dayIds, mode, conflict }: DayTransferInput): DayTransferPlan {
    if (fromId === toId) return { ok: false, reason: 'same-day' };

    const toIdx = dayIds.indexOf(toId);
    if (toIdx === -1 || dayIds.indexOf(fromId) === -1) return { ok: false, reason: 'invalid-day' };

    const source = activities.filter(a => a.dateId === fromId);
    if (source.length === 0) return { ok: false, reason: 'empty-source' };

    const relocations: { id: string; dateId: string }[] = [];
    let pushedDays = 0;
    let mergedIntoLastDay = false;

    if (conflict === 'push') {
        // Ao mover, o dia de origem fica vazio — não entra na conta de "ocupado",
        // senão mover pra trás empurraria o destino por cima de um dia que já vai esvaziar.
        const sourceIds = new Set(mode === 'move' ? source.map(a => a.id) : []);
        const byDay = new Map<string, Activity[]>();
        for (const a of activities) {
            if (sourceIds.has(a.id)) continue;
            const list = byDay.get(a.dateId);
            if (list) list.push(a); else byDay.set(a.dateId, [a]);
        }

        // Faixa contínua de dias ocupados a partir do destino; o primeiro dia
        // vazio absorve a sobra e a cascata para ali.
        let lastIdx = toIdx - 1;
        while (lastIdx + 1 < dayIds.length && byDay.has(dayIds[lastIdx + 1])) lastIdx++;

        if (lastIdx >= toIdx) {
            // Nunca cria um dia além do fim da viagem: se a faixa ocupada vai até o
            // último dia, ele fica onde está e recebe o que desceu do penúltimo.
            mergedIntoLastDay = lastIdx + 1 >= dayIds.length;
            const lastShiftedIdx = mergedIntoLastDay ? lastIdx - 1 : lastIdx;
            // do fim pro começo: se uma gravação parcial falhar, o dia mais à frente já foi liberado
            for (let i = lastShiftedIdx; i >= toIdx; i--) {
                for (const a of byDay.get(dayIds[i])!) {
                    relocations.push({ id: a.id, dateId: dayIds[i + 1] });
                }
                pushedDays++;
            }
        }
    }

    const copies: ActivityCopy[] = [];
    if (mode === 'move') {
        for (const a of source) relocations.push({ id: a.id, dateId: toId });
    } else {
        for (const a of source) {
            copies.push({
                tripId: a.tripId,
                dateId: toId,
                time: a.time,
                location: a.location,
                description: a.description,
                // Firestore rejeita undefined — omitir a chave quando não há coordenada
                ...(a.coordinates ? { coordinates: a.coordinates } : {}),
            });
        }
    }

    return { ok: true, relocations, copies, pushedDays, mergedIntoLastDay };
}
