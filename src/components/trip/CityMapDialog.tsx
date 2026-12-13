// src/components/trip/CityMapDialog.tsx
import { useMemo, useState } from 'react';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Activity } from '@/types';
import { buildCityMapData, getRangeDays, type TripDayOption } from '@/lib/cityMap';
import { reverseGeocode, type AddressResult } from '@/lib/geocoding';
import { useAddressSearch } from '@/hooks/useAddressSearch';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CityMap } from './CityMap';
import { MapActivityDialog, type MapActivityTarget } from './MapActivityDialog';

export interface CityRange {
    from: string;
    to: string;
}

interface CityMapDialogProps {
    open: boolean;
    onClose: () => void;
    tripId: string;
    activities: Activity[];
    days: TripDayOption[];
    canEdit: boolean;
    range: CityRange;
    onRangeChange: (range: CityRange) => void;
}

const dayText = (d: TripDayOption) => `Dia ${d.dayNumber} · ${d.id.split('-').reverse().slice(0, 2).join('/')}`;

// Painel próprio em tela cheia no mobile, mesmo padrão de DayRouteMapDialog.tsx
// (ver UI_UX.md seção 4.1 e a nota de lá sobre montar o mapa só quando aberto e
// sobre o contexto de empilhamento isolando os z-index do Leaflet). Os formulários
// (organizar/adicionar) abrem no Dialog padrão do app, por cima do painel.
export function CityMapDialog(props: CityMapDialogProps) {
    if (!props.open) return null;
    return <CityMapPanel {...props} />;
}

function CityMapPanel({ onClose, tripId, activities, days, canEdit, range, onRangeChange }: CityMapDialogProps) {
    const [hidden, setHidden] = useState<Set<string>>(new Set());
    const [pickMode, setPickMode] = useState(false);
    const [picking, setPicking] = useState(false);
    const [query, setQuery] = useState('');
    const [draft, setDraft] = useState<{ lat: number; lng: number } | null>(null);
    const [target, setTarget] = useState<MapActivityTarget | null>(null);
    const { results, searching, clear: clearResults } = useAddressSearch(query);

    const rangeDays = useMemo(() => getRangeDays(days, range.from, range.to), [days, range.from, range.to]);
    const data = useMemo(() => buildCityMapData(activities, rangeDays), [activities, rangeDays]);
    const visibleDays = useMemo(() => data.days.filter((d) => !hidden.has(d.id)), [data.days, hidden]);
    const visibleMarkerCount = visibleDays.reduce((sum, d) => sum + d.markers.length, 0);
    const totalLocated = data.days.reduce((sum, d) => sum + d.located, 0);

    const indexOf = (id: string) => days.findIndex((d) => d.id === id);

    const handleFrom = (from: string) => {
        onRangeChange({ from, to: indexOf(range.to) < indexOf(from) ? from : range.to });
        setHidden(new Set());
    };
    const handleTo = (to: string) => {
        onRangeChange({ from: indexOf(range.from) > indexOf(to) ? to : range.from, to });
        setHidden(new Set());
    };

    const toggleDay = (id: string) => {
        setHidden((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const openCreate = (coordinates: { lat: number; lng: number }, label: string) => {
        setDraft(coordinates);
        setTarget({ kind: 'create', coordinates, label });
    };

    // Mesmo comportamento de LocationPicker.handleMapPick: o endereço vem do
    // reverse geocoding, com as coordenadas como último recurso.
    const handleMapPick = async (lat: number, lng: number) => {
        setPickMode(false);
        setPicking(true);
        const label = await reverseGeocode(lat, lng);
        setPicking(false);
        openCreate({ lat, lng }, label || `${lat.toFixed(5)}, ${lng.toFixed(5)}`);
    };

    const handlePickResult = (result: AddressResult) => {
        setQuery('');
        clearResults();
        openCreate({ lat: result.lat, lng: result.lng }, result.label);
    };

    const handleCloseTarget = () => {
        setTarget(null);
        setDraft(null);
    };

    const defaultDayId = rangeDays[0]?.id ?? days[0]?.id ?? '';

    return (
        <>
            <div className="fixed inset-0 z-50 bg-black/50" onClick={onClose} />
            <div className={cn(
                "fixed z-50 flex flex-col bg-background border border-border shadow-2xl overflow-hidden",
                "inset-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]",
                "sm:inset-8 sm:rounded-3xl sm:pt-0 sm:pb-0"
            )}>
                <div className="flex items-center justify-between gap-3 p-4 border-b border-border shrink-0">
                    <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-foreground">Mapa da cidade</h3>
                        <p className="text-xs text-muted-foreground truncate">
                            {totalLocated} {totalLocated === 1 ? 'atividade' : 'atividades'} no mapa
                            {rangeDays.length > 1 ? ` · ${rangeDays.length} dias` : ''}
                        </p>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-2 hover:bg-muted rounded-full text-muted-foreground hover:text-foreground transition-colors shrink-0"
                        aria-label="Fechar mapa"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                <div className="p-3 space-y-3 border-b border-border shrink-0">
                    <div className="grid grid-cols-2 gap-2">
                        <Select value={range.from} onValueChange={handleFrom}>
                            <SelectTrigger className="w-full h-9 text-xs" aria-label="Primeiro dia">
                                <span className="text-muted-foreground mr-1">De</span><SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {days.map((d) => <SelectItem key={d.id} value={d.id}>{dayText(d)}</SelectItem>)}
                            </SelectContent>
                        </Select>
                        <Select value={range.to} onValueChange={handleTo}>
                            <SelectTrigger className="w-full h-9 text-xs" aria-label="Último dia">
                                <span className="text-muted-foreground mr-1">Até</span><SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {days.map((d) => <SelectItem key={d.id} value={d.id}>{dayText(d)}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="flex gap-2 overflow-x-auto scrollbar-none -mx-3 px-3">
                        {data.days.map((d) => (
                            <button
                                key={d.id}
                                type="button"
                                aria-pressed={!hidden.has(d.id)}
                                onClick={() => toggleDay(d.id)}
                                className={cn(
                                    "flex-shrink-0 flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-medium transition-opacity",
                                    hidden.has(d.id) ? "opacity-40 border-border bg-muted" : "border-border bg-muted/40"
                                )}
                            >
                                <span className="w-2.5 h-2.5 rounded-full" style={{ background: d.color }} />
                                <span className="tabular-nums">{d.dateLabel}</span>
                                <span className="text-muted-foreground tabular-nums">{d.located}/{d.total}</span>
                            </button>
                        ))}
                    </div>

                    {canEdit && (
                        <div className="space-y-2">
                            <div className="flex gap-2">
                                <div className="relative flex-1">
                                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                                    <Input
                                        placeholder="Buscar endereço..."
                                        className="h-9 text-sm pl-9 pr-8"
                                        value={query}
                                        onChange={(e) => setQuery(e.target.value)}
                                    />
                                    {searching && <Loader2 className="w-3.5 h-3.5 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />}
                                </div>
                                <Button
                                    type="button"
                                    variant={pickMode ? 'default' : 'outline'}
                                    onClick={() => setPickMode((v) => !v)}
                                    className="h-9 px-3 text-xs gap-1.5 shrink-0"
                                    aria-pressed={pickMode}
                                >
                                    <MapPin className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Marcar no mapa</span><span className="sm:hidden">Marcar</span>
                                </Button>
                            </div>
                            {results.length > 0 && (
                                <div className="border border-border rounded-xl overflow-hidden divide-y divide-border max-h-40 overflow-y-auto">
                                    {results.map((r, i) => (
                                        <button
                                            key={`${r.lat}-${r.lng}-${i}`}
                                            type="button"
                                            onClick={() => handlePickResult(r)}
                                            className="w-full text-left px-3 py-2 text-xs text-foreground hover:bg-muted/60 transition-colors truncate"
                                        >
                                            {r.label}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <div className="flex-1 min-h-0 relative">
                    <CityMap
                        days={visibleDays}
                        draft={draft}
                        pickMode={pickMode}
                        onSelect={(activity) => setTarget({ kind: 'edit', activity })}
                        onMapPick={handleMapPick}
                    />

                    {pickMode && (
                        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[1100] px-4 py-2 rounded-full bg-foreground text-background text-xs font-medium shadow-lg pointer-events-none">
                            Toque no mapa para escolher o local
                        </div>
                    )}
                    {visibleMarkerCount === 0 && !picking && (
                        <div className="absolute inset-x-6 top-1/2 -translate-y-1/2 z-[1100] text-center pointer-events-none">
                            <p className="inline-block px-4 py-2 rounded-2xl bg-background/90 border border-border text-xs text-muted-foreground shadow">
                                Nenhuma atividade com localização {hidden.size > 0 ? 'nos dias visíveis' : 'neste período'}.
                                {canEdit && ' Busque um endereço ou marque no mapa para adicionar.'}
                            </p>
                        </div>
                    )}
                    {picking && (
                        <div className="absolute inset-0 z-[1100] flex items-center justify-center bg-background/40">
                            <Loader2 className="w-5 h-5 animate-spin text-primary" />
                        </div>
                    )}
                </div>

                {data.unlocatedCount > 0 && (
                    <p className="px-4 py-2 text-xs text-muted-foreground border-t border-border shrink-0">
                        {data.unlocatedCount} {data.unlocatedCount === 1 ? 'atividade deste período não tem' : 'atividades deste período não têm'} localização e não {data.unlocatedCount === 1 ? 'aparece' : 'aparecem'} no mapa — edite no roteiro para marcar o local.
                    </p>
                )}
            </div>

            <MapActivityDialog
                target={target}
                onClose={handleCloseTarget}
                tripId={tripId}
                days={days}
                defaultDayId={defaultDayId}
                canEdit={canEdit}
            />
        </>
    );
}
