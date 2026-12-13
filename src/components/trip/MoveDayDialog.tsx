// src/components/trip/MoveDayDialog.tsx
import { useMemo, useState } from 'react';
import { transferDayActivities } from '@/services/activities';
import { planDayTransfer, type DayTransferConflict, type DayTransferMode } from '@/lib/itineraryDays';
import { useToast } from '@/context/ToastContext';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowRightLeft } from "lucide-react";
import type { Activity } from '@/types';

export interface MoveDayOption {
    id: string;
    label: string;
    weekDayShort: string;
    dayNumber: number;
}

interface MoveDayDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    days: MoveDayOption[];
    activities: Activity[];
    fromId: string;
    onDone: (toId: string) => void;
}

const ERROR_MESSAGES = {
    'empty-source': 'O dia de origem não tem atividades.',
    'invalid-day': 'Dia inválido.',
    'same-day': '',
} as const;

function OptionButton({ active, onClick, title, hint }: { active: boolean; onClick: () => void; title: string; hint: string }) {
    return (
        <button
            type="button"
            aria-pressed={active}
            onClick={onClick}
            className={`w-full text-left p-3 rounded-xl border transition-colors ${active ? 'border-primary bg-primary/5' : 'border-border bg-muted/40 hover:bg-muted'}`}
        >
            <span className="block text-sm font-medium text-foreground">{title}</span>
            <span className="block text-xs text-muted-foreground mt-0.5">{hint}</span>
        </button>
    );
}

// O estado vive aqui dentro porque o Radix desmonta o DialogContent ao fechar —
// cada abertura começa do zero, sem effect de reset.
function MoveDayContent({ onOpenChange, days, activities, fromId, onDone }: Omit<MoveDayDialogProps, 'open'>) {
    const { showError, showSuccess } = useToast();
    const [mode, setMode] = useState<DayTransferMode>('move');
    const [toId, setToId] = useState('');
    const [conflict, setConflict] = useState<DayTransferConflict>('push');
    const [loading, setLoading] = useState(false);

    const dayIds = useMemo(() => days.map(d => d.id), [days]);
    const countByDay = useMemo(() => {
        const map = new Map<string, number>();
        for (const a of activities) map.set(a.dateId, (map.get(a.dateId) ?? 0) + 1);
        return map;
    }, [activities]);

    const fromDay = days.find(d => d.id === fromId);
    const sourceCount = countByDay.get(fromId) ?? 0;
    const destCount = toId ? countByDay.get(toId) ?? 0 : 0;

    const plan = useMemo(
        () => toId ? planDayTransfer({ activities, fromId, toId, dayIds, mode, conflict }) : null,
        [activities, fromId, toId, dayIds, mode, conflict]
    );

    const fmt = (id: string) => id.split('-').reverse().slice(0, 2).join('/');

    const handleConfirm = async () => {
        if (!plan?.ok) return;
        setLoading(true);
        try {
            await transferDayActivities(plan);
            showSuccess(mode === 'move' ? 'Roteiro do dia movido.' : 'Roteiro do dia copiado.');
            onDone(toId);
            onOpenChange(false);
        } catch (error) {
            console.error("Erro ao mover/copiar dia do roteiro:", error);
            showError("Não foi possível concluir. Confira o roteiro e tente novamente.");
        } finally {
            setLoading(false);
        }
    };

    const errorText = plan && !plan.ok ? ERROR_MESSAGES[plan.reason] : '';

    return (
        <DialogContent className="max-w-[400px] rounded-3xl p-0 overflow-hidden">
            <div className="flex flex-col max-h-[85vh]">
                <div className="p-6 space-y-5 overflow-y-auto">
                    <DialogHeader className="space-y-1">
                        <div className="flex items-center gap-2 mb-1">
                            <ArrowRightLeft className="w-4 h-4 text-primary" />
                            <DialogTitle className="text-base font-semibold text-foreground">Mover ou copiar dia</DialogTitle>
                        </div>
                        <DialogDescription>
                            {sourceCount} {sourceCount === 1 ? 'atividade' : 'atividades'} do dia{' '}
                            <span className="text-primary font-medium">{fromDay ? fmt(fromDay.id) : ''}</span>.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="grid grid-cols-2 gap-2">
                        <OptionButton active={mode === 'move'} onClick={() => setMode('move')} title="Mover" hint="O dia de origem fica vazio" />
                        <OptionButton active={mode === 'copy'} onClick={() => setMode('copy')} title="Copiar" hint="O dia de origem continua igual" />
                    </div>

                    <div className="space-y-2">
                        <Label className="text-sm font-medium text-muted-foreground">Para o dia</Label>
                        <Select value={toId} onValueChange={setToId}>
                            <SelectTrigger className="w-full h-10">
                                <SelectValue placeholder="Escolha o dia de destino" />
                            </SelectTrigger>
                            <SelectContent>
                                {days.filter(d => d.id !== fromId).map(d => {
                                    const n = countByDay.get(d.id) ?? 0;
                                    return (
                                        <SelectItem key={d.id} value={d.id}>
                                            Dia {d.dayNumber} · {fmt(d.id)} ({d.weekDayShort}){n > 0 ? ` — ${n} ${n === 1 ? 'atividade' : 'atividades'}` : ''}
                                        </SelectItem>
                                    );
                                })}
                            </SelectContent>
                        </Select>
                    </div>

                    {destCount > 0 && (
                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground">
                                O dia {fmt(toId)} já tem {destCount} {destCount === 1 ? 'atividade' : 'atividades'}
                            </Label>
                            <OptionButton
                                active={conflict === 'push'}
                                onClick={() => setConflict('push')}
                                title="Empurrar"
                                hint="O roteiro do destino e dos dias seguintes desce um dia, sem encavalar"
                            />
                            <OptionButton
                                active={conflict === 'merge'}
                                onClick={() => setConflict('merge')}
                                title="Juntar"
                                hint="As atividades ficam misturadas no mesmo dia, ordenadas por horário"
                            />
                        </div>
                    )}

                    {errorText && <p className="text-sm text-destructive">{errorText}</p>}
                    {plan?.ok && plan.pushedDays > 0 && (
                        <p className="text-xs text-muted-foreground">
                            {plan.pushedDays} {plan.pushedDays === 1 ? 'dia será empurrado' : 'dias serão empurrados'} um dia pra frente.
                        </p>
                    )}
                    {plan?.ok && plan.mergedIntoLastDay && (
                        <p className="text-xs text-muted-foreground">
                            A viagem acaba no dia {fmt(dayIds[dayIds.length - 1])}, então as atividades que desceram ficam juntas com as que já estavam nele.
                        </p>
                    )}
                </div>

                <div className="p-4 bg-muted/40 border-t border-border shrink-0">
                    <Button
                        type="button"
                        onClick={handleConfirm}
                        disabled={loading || !plan?.ok}
                        className="w-full h-10 rounded-lg shadow-sm"
                    >
                        {loading ? "Salvando..." : mode === 'move' ? "Mover dia" : "Copiar dia"}
                    </Button>
                </div>
            </div>
        </DialogContent>
    );
}

export function MoveDayDialog({ open, onOpenChange, ...content }: MoveDayDialogProps) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <MoveDayContent onOpenChange={onOpenChange} {...content} />
        </Dialog>
    );
}
