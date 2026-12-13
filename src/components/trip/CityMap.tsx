// src/components/trip/CityMap.tsx
import { useEffect } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type { Activity } from '@/types';
import type { CityMapDay } from '@/lib/cityMap';
import { MapAutoResize } from './MapAutoResize';
import { numberedIcon } from './DayRouteMap';

interface CityMapProps {
    days: CityMapDay[]; // só os dias visíveis
    draft: { lat: number; lng: number } | null;
    pickMode: boolean;
    onSelect: (activity: Activity) => void;
    onMapPick: (lat: number, lng: number) => void;
}

const WORLD_VIEW_CENTER: [number, number] = [20, 0];
const WORLD_VIEW_ZOOM = 2;
const FIT_MAX_ZOOM = 15;
const DRAFT_ZOOM = 15;
const DRAFT_COLOR = '#0f172a';

const draftIcon = L.divIcon({
    className: '',
    html: `<div style="
        width: 30px; height: 30px; border-radius: 9999px;
        background: ${DRAFT_COLOR}; color: white; font-weight: 700; font-size: 18px; line-height: 1;
        display: flex; align-items: center; justify-content: center;
        border: 3px solid white; box-shadow: 0 1px 6px rgba(0,0,0,0.5);
    ">+</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
});

// Enquadra todas as paradas visíveis. Só refaz quando o CONJUNTO de paradas
// muda (id), não quando uma atividade troca de dia/horário — mover uma parada
// não pode fazer o mapa pular enquanto o usuário organiza.
function FitToMarkers({ points, fitKey }: { points: [number, number][]; fitKey: string }) {
    const map = useMap();

    useEffect(() => {
        if (points.length === 0) return;
        map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: FIT_MAX_ZOOM });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, fitKey]);

    return null;
}

function FlyToDraft({ draft }: { draft: { lat: number; lng: number } | null }) {
    const map = useMap();

    useEffect(() => {
        if (!draft) return;
        map.flyTo([draft.lat, draft.lng], Math.max(map.getZoom(), DRAFT_ZOOM), { duration: 0.6 });
    }, [map, draft]);

    return null;
}

function PickOnClick({ active, onPick }: { active: boolean; onPick: (lat: number, lng: number) => void }) {
    useMapEvents({
        click(e) {
            if (active) onPick(e.latlng.lat, e.latlng.lng);
        },
    });
    return null;
}

// Mapa de vários dias de uma vez (uma "cidade" = intervalo de dias): cada dia
// tem a sua cor, cada parada é numerada na ordem do horário DAQUELE dia e uma
// linha fina por dia mostra a sequência — dá pra ver a proximidade entre
// atividades de dias diferentes e decidir o que fica em qual dia. Linha reta,
// não rota de rua (mesma limitação do mapa do dia, ver ARCHITECTURE.md 8.1).
// Renderizado dentro do painel de CityMapDialog.tsx (mesmo padrão de
// DayRouteMapDialog.tsx) — inclui MapAutoResize como todo mapa em layout dinâmico.
export function CityMap({ days, draft, pickMode, onSelect, onMapPick }: CityMapProps) {
    const markers = days.flatMap((d) => d.markers);
    const points = markers.map((m): [number, number] => [m.activity.coordinates.lat, m.activity.coordinates.lng]);
    const fitKey = markers.map((m) => m.activity.id).sort().join(',');

    return (
        <MapContainer
            center={WORLD_VIEW_CENTER}
            zoom={WORLD_VIEW_ZOOM}
            style={{ height: '100%', width: '100%', cursor: pickMode ? 'crosshair' : undefined }}
            scrollWheelZoom
        >
            <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <MapAutoResize />
            <FitToMarkers points={points} fitKey={fitKey} />
            <FlyToDraft draft={draft} />
            <PickOnClick active={pickMode} onPick={onMapPick} />

            {days.filter((d) => d.markers.length > 1).map((d) => (
                <Polyline
                    key={d.id}
                    positions={d.markers.map((m): [number, number] => [m.activity.coordinates.lat, m.activity.coordinates.lng])}
                    pathOptions={{ color: d.color, weight: 2.5, opacity: 0.55, dashArray: '6 6' }}
                />
            ))}

            {markers.map((m) => (
                <Marker
                    key={m.activity.id}
                    position={[m.activity.coordinates.lat, m.activity.coordinates.lng]}
                    icon={numberedIcon(m.order, m.color)}
                    eventHandlers={{ click: () => onSelect(m.activity) }}
                />
            ))}

            {draft && <Marker position={[draft.lat, draft.lng]} icon={draftIcon} interactive={false} />}
        </MapContainer>
    );
}
