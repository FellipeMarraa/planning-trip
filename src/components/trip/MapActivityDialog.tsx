// src/components/trip/MapActivityDialog.tsx
import { useState } from 'react';
import { createActivity, rescheduleActivity } from '@/services/activities';
import { useToast } from '@/context/ToastContext';
import type { TripDayOption } from '@/lib/cityMap';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlignLeft, CalendarDays, Clock, MapPin, Sparkles } from "lucide-react";
import type { Activity } from '@/types';

export type MapActivityTarget =
    | { kind: 'edit'; activity: Activity }
    | { kind: 'create'; coordinates: { lat: number; lng: number }; label: string };

interface MapActivityDialogProps {
    target: MapActivityTarget | null;
    onClose: () => void;
    tripId: string;
    days: TripDayOption[];
    defaultDayId: string;
    canEdit: boolean;
}

const dayText = (d: TripDayOption) => `Dia ${d.dayNumber} · ${d.id.split('-').reverse().slice(0, 2).join('/')} (${d.weekDayShort})`;

// Estado no componente interno: o Radix desmonta o DialogContent ao fechar,
// então cada abertura começa do zero (mesmo padrão de MoveDayDialog.tsx).
function MapActivityForm({ target, onClose, tripId, days, defaultDayId, canEdit }: Omit<MapActivityDialogProps, 'target'> & { target: MapActivityTarget }) {
    const { showError } = useToast();
    const isEdit = target.kind === 'edit';

    const [dateId, setDateId] = useState(isEdit ? target.activity.dateId : defaultDayId);
    const [time, setTime] = useState(isEdit ? target.activity.time : '');
    const [location, setLocation] = useState(isEdit ? target.activity.location : target.label);
    const [description, setDescription] = useState('');
    const [loading, setLoading] = useState(false);

    const readOnly = isEdit && !canEdit;
    const currentDay = days.find((d) => d.id === dateId);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (readOnly) return onClose();
        setLoading(true);
        try {
            if (target.kind === 'edit') {
                await rescheduleActivity(target.activity.id, { dateId, time });
            } else {
                // Mesmo createActivity do formulário manual: o endereço vai em
                // `location` (rótulo do Nominatim, editável) e o ponto em `coordinates`.
                await createActivity({ tripId, dateId, time, location: location.trim(), description, coordinates: target.coordinates });
            }
            onClose();
        } catch (error) {
            console.error("Erro ao salvar atividade pelo mapa:", error);
            showError("Não foi possível salvar. Tente novamente.");
        } finally {
            setLoading(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} className="flex flex-col max-h-[85vh]">
            <div className="p-6 space-y-5 overflow-y-auto">
                <DialogHeader className="space-y-1">
                    <div className="flex items-center gap-2 mb-1">
                        <Sparkles className="w-4 h-4 text-primary" />
                        <DialogTitle className="text-base font-semibold text-foreground">
                            {isEdit ? (readOnly ? "Atividade" : "Organizar atividade") : "Adicionar ao roteiro"}
                        </DialogTitle>
                    </div>
                    <DialogDescription>
                        {isEdit
                            ? (readOnly ? "Detalhes dessa parada." : "Escolha o dia e o horário. O endereço continua o mesmo.")
                            : "Escolha o dia e o horário dessa parada. O endereço é salvo como no formulário."}
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                    {isEdit ? (
                        <div className="p-3 rounded-xl bg-muted/40 border border-border space-y-1">
                            <p className="text-sm font-medium text-foreground flex items-start gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-primary mt-0.5 shrink-0" />
                                <span className="break-words min-w-0">{target.activity.location}</span>
                            </p>
                            {target.activity.description && (
                                <p className="text-xs text-muted-foreground break-words">{target.activity.description}</p>
                            )}
                        </div>
                    ) : (
                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                                <MapPin className="w-3.5 h-3.5" /> Local
                            </Label>
                            <Input
                                className="h-10"
                                value={location}
                                onChange={(e) => setLocation(e.target.value)}
                                placeholder="Nome do local ou atração"
                                required
                            />
                            <p className="text-xs text-muted-foreground">
                                {target.coordinates.lat.toFixed(5)}, {target.coordinates.lng.toFixed(5)}
                            </p>
                        </div>
                    )}

                    <div className="space-y-2">
                        <Label className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                            <CalendarDays className="w-3.5 h-3.5" /> Dia
                        </Label>
                        {readOnly ? (
                            <p className="text-sm text-foreground">{currentDay ? dayText(currentDay) : dateId}</p>
                        ) : (
                            <Select value={dateId} onValueChange={setDateId}>
                                <SelectTrigger className="w-full h-10">
                                    <SelectValue placeholder="Escolha o dia" />
                                </SelectTrigger>
                                <SelectContent>
                                    {days.map((d) => (
                                        <SelectItem key={d.id} value={d.id}>{dayText(d)}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                    </div>

                    <div className="space-y-2">
                        <Label className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                            <Clock className="w-3.5 h-3.5" /> Horário
                        </Label>
                        {readOnly ? (
                            <p className="text-sm text-foreground tabular-nums">{time}</p>
                        ) : (
                            <Input type="time" className="h-10" value={time} onChange={(e) => setTime(e.target.value)} required />
                        )}
                    </div>

                    {!isEdit && (
                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                                <AlignLeft className="w-3.5 h-3.5" /> Notas
                            </Label>
                            <Textarea
                                placeholder="Ex: reserva confirmada, levar ingressos..."
                                className="min-h-[90px] resize-none"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                            />
                        </div>
                    )}
                </div>
            </div>

            <div className="p-4 bg-muted/40 border-t border-border shrink-0">
                <Button disabled={loading || (!readOnly && (!dateId || !time || !location.trim()))} className="w-full h-10 rounded-lg shadow-sm">
                    {readOnly ? "Fechar" : loading ? "Salvando..." : isEdit ? "Salvar alterações" : "Adicionar ao roteiro"}
                </Button>
            </div>
        </form>
    );
}

export function MapActivityDialog({ target, onClose, ...rest }: MapActivityDialogProps) {
    return (
        <Dialog open={!!target} onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="max-w-[400px] rounded-3xl p-0 overflow-hidden">
                {target && <MapActivityForm key={target.kind === 'edit' ? target.activity.id : 'new'} target={target} onClose={onClose} {...rest} />}
            </DialogContent>
        </Dialog>
    );
}
