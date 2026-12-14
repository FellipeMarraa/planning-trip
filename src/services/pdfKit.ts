// src/services/pdfKit.ts
// Peças compartilhadas pelos PDFs do app (roteiro e gastos): medidas da página,
// paleta, tratamento de texto, capa, tabela e rodapé. jsPDF só entra aqui como
// tipo — quem carrega a biblioteca de verdade (import dinâmico) é cada exportador.
import type { jsPDF } from 'jspdf';
import { format } from 'date-fns';

export const PAGE_W = 210;
export const PAGE_H = 297;
export const MARGIN = 15;
export const CONTENT_W = PAGE_W - MARGIN * 2;
export const BOTTOM = PAGE_H - 20; // reserva o rodapé

export type Rgb = [number, number, number];
export const INK: Rgb = [30, 41, 59];
export const MUTED: Rgb = [100, 116, 139];
export const FAINT: Rgb = [148, 163, 184];
export const LINE: Rgb = [226, 232, 240];
export const SOFT: Rgb = [241, 245, 249];
export const ACCENT: Rgb = [37, 99, 235];
export const DONE: Rgb = [22, 163, 74];
export const WARN: Rgb = [180, 83, 9];
export const DANGER: Rgb = [220, 38, 38];

// As fontes padrão do PDF (Helvetica) só cobrem Latin-1 + algumas pontuações
// (acentos do português ok). Texto fora disso — ex.: o endereço de um local no
// Japão que o Nominatim devolve em kanji, ou um emoji digitado nas notas —
// viraria lixo; troca por um equivalente simples ou "?" em vez de corromper a linha.
const PUNCTUATION: Record<string, string> = {
    '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', '→': '->',
};

export function sanitizeForPdf(text: string | null | undefined): string {
    let out = '';
    for (const ch of String(text ?? '').normalize('NFC')) {
        if (ch.length === 1 && ch.charCodeAt(0) <= 255) { out += ch; continue; }
        if (PUNCTUATION[ch]) { out += PUNCTUATION[ch]; continue; }
        const base = ch.normalize('NFD')[0];
        out += base && base.charCodeAt(0) < 128 ? base : '?';
    }
    return out;
}

export function buildPdfFileName(prefix: string, tripName: string): string {
    const slug = tripName
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return `${prefix}-${slug || 'viagem'}.pdf`;
}

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export class Writer {
    y = MARGIN;
    readonly doc: jsPDF;

    constructor(doc: jsPDF) {
        this.doc = doc;
    }

    setColor(c: Rgb) { this.doc.setTextColor(c[0], c[1], c[2]); }
    setFill(c: Rgb) { this.doc.setFillColor(c[0], c[1], c[2]); }
    setStroke(c: Rgb) { this.doc.setDrawColor(c[0], c[1], c[2]); }

    // Garante `height` mm livres; se não couber abre página nova. Devolve true
    // quando abriu (quem chama pode querer redesenhar um cabeçalho).
    ensure(height: number) {
        if (this.y + height <= BOTTOM) return false;
        this.doc.addPage();
        this.y = MARGIN;
        return true;
    }

    lines(text: string, width: number, size: number, style: 'normal' | 'bold' | 'italic'): string[] {
        this.doc.setFont('helvetica', style);
        this.doc.setFontSize(size);
        return this.doc.splitTextToSize(sanitizeForPdf(text), width) as string[];
    }

    link(text: string, x: number, baseline: number, url: string, size = 8.5) {
        const safe = sanitizeForPdf(text);
        this.doc.setFont('helvetica', 'normal');
        this.doc.setFontSize(size);
        this.setColor(ACCENT);
        this.doc.textWithLink(safe, x, baseline, { url });
        const width = this.doc.getTextWidth(safe);
        this.setStroke(ACCENT);
        this.doc.setLineWidth(0.15);
        this.doc.line(x, baseline + 0.6, x + width, baseline + 0.6);
        return width;
    }
}

export function drawCoverBand(w: Writer, kicker: string, title: string, subtitle: string) {
    const { doc } = w;

    w.setFill(INK);
    doc.rect(0, 0, PAGE_W, 46, 'F');
    w.setFill(ACCENT);
    doc.rect(0, 46, PAGE_W, 1.5, 'F');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(148, 163, 184);
    doc.text(sanitizeForPdf(kicker), MARGIN, 17);

    const lines = w.lines(title, CONTENT_W, 22, 'bold').slice(0, 2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(22);
    doc.setTextColor(255, 255, 255);
    doc.text(lines, MARGIN, 27, { lineHeightFactor: 1.15 });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(203, 213, 225);
    doc.text(sanitizeForPdf(subtitle), MARGIN, lines.length > 1 ? 42 : 37);
}

export function drawStatCards(w: Writer, top: number, stats: [label: string, value: string][]) {
    const { doc } = w;
    const gap = 4;
    const boxW = (CONTENT_W - gap * (stats.length - 1)) / stats.length;
    stats.forEach(([label, value], i) => {
        const x = MARGIN + i * (boxW + gap);
        w.setFill(SOFT);
        doc.roundedRect(x, top, boxW, 18, 2, 2, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(value.length > 11 ? 12 : 15);
        w.setColor(INK);
        doc.text(sanitizeForPdf(value), x + 4, top + 10);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        w.setColor(MUTED);
        doc.text(sanitizeForPdf(label), x + 4, top + 15);
    });
}

export function drawSectionTitle(w: Writer, title: string, note?: string) {
    const { doc } = w;
    // título nunca fica sozinho no fim da página: reserva espaço pro cabeçalho + 1ª linha
    w.ensure(8 + 18);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    w.setColor(INK);
    doc.text(sanitizeForPdf(title), MARGIN, w.y);
    if (note) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        w.setColor(MUTED);
        doc.text(sanitizeForPdf(note), PAGE_W - MARGIN, w.y, { align: 'right' });
    }
    w.y += 3;
    w.setStroke(LINE);
    doc.setLineWidth(0.3);
    doc.line(MARGIN, w.y, PAGE_W - MARGIN, w.y);
    w.y += 3.5;
}

export interface TableColumn {
    header: string;
    width: number; // mm — a soma deve dar CONTENT_W
    align?: 'left' | 'right';
}

export interface TableCell {
    text: string;
    bold?: boolean;
    color?: Rgb;
    // linhas menores e cinzas abaixo do texto principal
    sub?: string;
    // link clicável abaixo do sub
    link?: { text: string; url: string };
}

export type TableRow = { cells: (TableCell | string)[]; emphasis?: boolean };

const CELL_PAD = 2;
const MAIN_LH = 4.2;
const SUB_LH = 3.6;
const LINK_LH = 4;

function asCell(c: TableCell | string): TableCell {
    if (typeof c === 'string') return { text: c };
    return c ?? { text: '' };
}

function drawTableHeader(w: Writer, columns: TableColumn[]) {
    const { doc } = w;
    w.setFill(SOFT);
    doc.rect(MARGIN, w.y, CONTENT_W, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    w.setColor(MUTED);
    let x = MARGIN;
    for (const col of columns) {
        const label = sanitizeForPdf(col.header.toUpperCase());
        if (col.align === 'right') doc.text(label, x + col.width - CELL_PAD, w.y + 4.7, { align: 'right' });
        else doc.text(label, x + CELL_PAD, w.y + 4.7);
        x += col.width;
    }
    w.y += 7;
}

function measureRow(w: Writer, columns: TableColumn[], row: TableRow) {
    let tallest = 0;
    const measured = row.cells.map((raw, i) => {
        const cell = asCell(raw);
        const width = columns[i].width - CELL_PAD * 2;
        const main = w.lines(cell.text, width, 9, cell.bold || row.emphasis ? 'bold' : 'normal');
        const sub = cell.sub ? w.lines(cell.sub, width, 7.5, 'normal') : [];
        const height = main.length * MAIN_LH + sub.length * SUB_LH + (cell.link ? LINK_LH : 0);
        tallest = Math.max(tallest, height);
        return { cell, main, sub };
    });
    return { measured, height: tallest + 3.4 };
}

// Tabela com cabeçalho repetido a cada página. Uma linha nunca é cortada no meio
// (se não cabe, vai inteira pra próxima página); o cabeçalho nunca fica sozinho
// no fim da página.
export function drawTable(w: Writer, columns: TableColumn[], rows: TableRow[]) {
    const { doc } = w;
    if (rows.length === 0) return;

    const firstHeight = measureRow(w, columns, rows[0]).height;
    w.ensure(7 + firstHeight);
    drawTableHeader(w, columns);

    for (const row of rows) {
        const { measured, height } = measureRow(w, columns, row);
        if (w.ensure(height)) drawTableHeader(w, columns);

        if (row.emphasis) {
            w.setFill(SOFT);
            doc.rect(MARGIN, w.y, CONTENT_W, height, 'F');
        }

        let x = MARGIN;
        measured.forEach(({ cell, main, sub }, i) => {
            const col = columns[i];
            const textX = col.align === 'right' ? x + col.width - CELL_PAD : x + CELL_PAD;
            const opts = col.align === 'right' ? { align: 'right' as const } : undefined;
            let baseline = w.y + 4;

            doc.setFont('helvetica', cell.bold || row.emphasis ? 'bold' : 'normal');
            doc.setFontSize(9);
            w.setColor(cell.color ?? INK);
            doc.text(main, textX, baseline, { ...opts, lineHeightFactor: 1.15 });
            baseline += (main.length - 1) * MAIN_LH + MAIN_LH - 0.2;

            if (sub.length) {
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(7.5);
                w.setColor(MUTED);
                doc.text(sub, textX, baseline, { ...opts, lineHeightFactor: 1.2 });
                baseline += (sub.length - 1) * SUB_LH + SUB_LH;
            }

            if (cell.link) {
                const linkX = col.align === 'right'
                    ? textX - (doc.setFontSize(8), doc.getTextWidth(sanitizeForPdf(cell.link.text)))
                    : textX;
                w.link(cell.link.text, linkX, baseline + 0.4, cell.link.url, 8);
            }
            x += col.width;
        });

        w.y += height;
        w.setStroke(LINE);
        doc.setLineWidth(0.2);
        doc.line(MARGIN, w.y, PAGE_W - MARGIN, w.y);
    }
    w.y += 9;
}

export function drawFooters(doc: jsPDF, label: string) {
    const total = doc.getNumberOfPages();
    const generated = format(new Date(), 'dd/MM/yyyy HH:mm');
    for (let page = 1; page <= total; page++) {
        doc.setPage(page);
        doc.setDrawColor(LINE[0], LINE[1], LINE[2]);
        doc.setLineWidth(0.2);
        doc.line(MARGIN, PAGE_H - 14, PAGE_W - MARGIN, PAGE_H - 14);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(MUTED[0], MUTED[1], MUTED[2]);
        doc.text(sanitizeForPdf(`${label}  -  gerado em ${generated}`), MARGIN, PAGE_H - 9);
        doc.text(`Página ${page} de ${total}`, PAGE_W - MARGIN, PAGE_H - 9, { align: 'right' });
    }
}

export async function createPdf(title: string, subject: string): Promise<jsPDF> {
    // jsPDF só é baixado quando alguém exporta — fora do bundle inicial
    const { jsPDF: JsPdf } = await import('jspdf');
    const doc = new JsPdf({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    doc.setProperties({ title: sanitizeForPdf(title), subject, creator: 'planning-trip' });
    return doc;
}
