import { describe, it, expect } from 'vitest';
import { buildPdfFileName, sanitizeForPdf } from './pdfKit';

describe('sanitizeForPdf', () => {
    it('mantém acentos do português', () => {
        expect(sanitizeForPdf('Coração, ação, Ç, ñ')).toBe('Coração, ação, Ç, ñ');
    });

    it('troca pontuação tipográfica por equivalente simples', () => {
        expect(sanitizeForPdf('“oi” — a…b → c')).toBe('"oi" - a...b -> c');
    });

    it('troca o que a fonte padrão não cobre (emoji, kanji) por "?", sem corromper o resto', () => {
        expect(sanitizeForPdf('Torre 😀 東京')).toBe('Torre ? ??');
    });

    it('reduz letras latinas estendidas ao caractere base quando possível (ź vira z; Ł não tem base ASCII)', () => {
        expect(sanitizeForPdf('Łódź')).toBe('?ódz');
    });
});

describe('buildPdfFileName', () => {
    it('gera nome seguro, sem acento nem símbolo', () => {
        expect(buildPdfFileName('roteiro', 'Férias em Lisboa & Porto!')).toBe('roteiro-ferias-em-lisboa-porto.pdf');
    });

    it('cai pra "viagem" quando o nome não tem nenhum caractere aproveitável', () => {
        expect(buildPdfFileName('gastos', '東京')).toBe('gastos-viagem.pdf');
    });
});
