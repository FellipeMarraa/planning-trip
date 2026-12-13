// src/hooks/useAddressSearch.ts
import { useEffect, useState } from 'react';
import { searchAddress, type AddressResult } from '@/lib/geocoding';

// Busca de endereço com debounce de 600ms — a política de uso do Nominatim
// pede ~1 req/s e searchAddress não faz throttling sozinha (ver lib/geocoding.ts).
// Mesma lógica de LocationPicker.tsx, aqui isolada pra o mapa por cidade.
// Sem I/O próprio além do fetch público do Nominatim: não toca o Firestore.
//
// O estado guarda o resultado JUNTO da consulta que o gerou; `searching` e
// `results` são derivados da consulta atual — assim o efeito só chama setState
// no callback assíncrono, nunca direto no corpo.
export function useAddressSearch(query: string) {
    const [resolved, setResolved] = useState<{ query: string; results: AddressResult[] } | null>(null);

    const trimmed = query.trim();

    useEffect(() => {
        if (!trimmed) return;

        let cancelled = false;
        const timer = setTimeout(async () => {
            const found = await searchAddress(query);
            if (!cancelled) setResolved({ query, results: found });
        }, 600);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [query, trimmed]);

    const results = trimmed && resolved?.query === query ? resolved.results : [];
    const searching = !!trimmed && resolved?.query !== query;
    const clear = () => setResolved(null);

    return { results, searching, clear };
}
