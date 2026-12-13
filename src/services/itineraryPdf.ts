// src/services/itineraryPdf.ts
// Desenha o PDF do roteiro a partir do modelo pronto de lib/itineraryExport.ts.
// Fica em services/ por ser a "saída" do app (grava um arquivo no aparelho do
// usuário), não um cálculo puro como o resto de lib/. Peças comuns com o PDF de
// gastos (página, paleta, tabela, rodapé) vivem em pdfKit.ts.
import type { jsPDF } from 'jspdf';
import type { ExportDay, ExportItem, ExportModel } from '@/lib/itineraryExport';
import {
    ACCENT, CONTENT_W, DONE, FAINT, INK, LINE, MARGIN, MUTED, PAGE_W, SOFT, Writer,
    buildPdfFileName, capitalize, createPdf, drawCoverBand, drawFooters, drawSectionTitle, drawStatCards,
    plural, sanitizeForPdf,
} from './pdfKit';

const TEXT_X = MARGIN + 24;
const TEXT_W = PAGE_W - MARGIN - TEXT_X;

function drawCover(w: Writer, model: ExportModel) {
    const { doc } = w;
    drawCoverBand(w, 'ROTEIRO DA VIAGEM', model.tripName, model.periodLabel);
    drawStatCards(w, 56, [
        ['Dias', String(model.totalDays)],
        ['Atividades', String(model.totalActivities)],
        ['Com localização', String(model.locatedActivities)],
        ['Concluídas', String(model.completedActivities)],
    ]);

    w.y = 86;
    drawSectionTitle(w, 'Resumo dos dias');
    for (const day of model.days) {
        w.ensure(6);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        w.setColor(ACCENT);
        doc.text(`Dia ${day.dayNumber}`, MARGIN, w.y);
        doc.setFont('helvetica', 'normal');
        w.setColor(INK);
        doc.text(`${day.dateLabel.slice(0, 5)}  ${capitalize(day.weekDay)}`, MARGIN + 18, w.y);
        w.setColor(day.items.length ? MUTED : FAINT);
        doc.text(day.items.length ? plural(day.items.length, 'atividade', 'atividades') : 'sem atividades', MARGIN + 70, w.y);
        w.y += 5.5;
    }
}

function drawDayHeader(w: Writer, day: ExportDay, continued: boolean) {
    const { doc } = w;
    w.setFill(SOFT);
    doc.roundedRect(MARGIN, w.y, CONTENT_W, 9, 1.5, 1.5, 'F');
    w.setFill(ACCENT);
    doc.rect(MARGIN, w.y, 1.6, 9, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    w.setColor(INK);
    doc.text(
        sanitizeForPdf(`Dia ${day.dayNumber}  -  ${day.dateLabel}  -  ${capitalize(day.weekDay)}${continued ? '  (continuação)' : ''}`),
        MARGIN + 5,
        w.y + 6
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    w.setColor(MUTED);
    doc.text(plural(day.items.length, 'atividade', 'atividades'), PAGE_W - MARGIN - 3, w.y + 6, { align: 'right' });
    w.y += 13;
}

function measureItem(w: Writer, item: ExportItem) {
    const locLines = w.lines(item.location || '(sem local)', TEXT_W, 10, 'bold');
    const descLines = item.description ? w.lines(item.description, TEXT_W, 9, 'normal') : [];
    const height = locLines.length * 4.7 + descLines.length * 4.1 + (item.coordinates ? 5.5 : 0) + 5;
    return { locLines, descLines, height };
}

function drawItem(w: Writer, item: ExportItem, measured: ReturnType<typeof measureItem>) {
    const { doc } = w;
    const top = w.y;
    const { locLines, descLines } = measured;

    // caixa de conclusão
    w.setStroke(item.completed ? DONE : MUTED);
    doc.setLineWidth(0.3);
    doc.roundedRect(MARGIN, top + 0.6, 3.6, 3.6, 0.6, 0.6, 'S');
    if (item.completed) {
        doc.setLineWidth(0.5);
        doc.line(MARGIN + 0.8, top + 2.5, MARGIN + 1.7, top + 3.4);
        doc.line(MARGIN + 1.7, top + 3.4, MARGIN + 2.9, top + 1.4);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    w.setColor(ACCENT);
    doc.text(item.time || '--:--', MARGIN + 6, top + 3.8);

    let y = top + 3.8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    w.setColor(item.completed ? MUTED : INK);
    doc.text(locLines, TEXT_X, y, { lineHeightFactor: 1.2 });
    y += (locLines.length - 1) * 4.7 + 4.4;

    if (descLines.length) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        w.setColor(MUTED);
        doc.text(descLines, TEXT_X, y, { lineHeightFactor: 1.25 });
        y += (descLines.length - 1) * 4.1 + 4.1;
    }

    if (item.coordinates && item.mapsUrl) {
        const coordsText = `${item.coordinates.lat.toFixed(5)}, ${item.coordinates.lng.toFixed(5)}`;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        w.setColor(MUTED);
        doc.text(coordsText, TEXT_X, y + 0.4);
        const offset = doc.getTextWidth(coordsText) + 4;
        w.link('Abrir no Google Maps', TEXT_X + offset, y + 0.4, item.mapsUrl, 8);
    }

    w.y = top + measured.height;
    w.setStroke(LINE);
    doc.setLineWidth(0.2);
    doc.line(TEXT_X, w.y - 2, PAGE_W - MARGIN, w.y - 2);
}

function drawDay(w: Writer, day: ExportDay) {
    // cabeçalho nunca fica sozinho no fim da página: precisa caber com o primeiro item
    const first = day.items[0] ? measureItem(w, day.items[0]).height : 6;
    if (w.ensure(13 + (day.routeUrl ? 6 : 0) + first)) { /* página nova */ }
    drawDayHeader(w, day, false);

    if (day.routeUrl) {
        w.link('Ver a rota do dia no Google Maps', MARGIN + 1, w.y + 0.5, day.routeUrl, 9);
        w.y += 6;
    }

    if (day.items.length === 0) {
        w.doc.setFont('helvetica', 'italic');
        w.doc.setFontSize(9);
        w.setColor(FAINT);
        w.doc.text('Sem atividades planejadas.', MARGIN + 1, w.y);
        w.y += 9;
        return;
    }

    for (const item of day.items) {
        const measured = measureItem(w, item);
        if (w.ensure(measured.height)) drawDayHeader(w, day, true);
        drawItem(w, item, measured);
    }
    w.y += 6;
}

export async function buildItineraryPdf(model: ExportModel): Promise<jsPDF> {
    const doc = await createPdf(`Roteiro - ${model.tripName}`, 'Roteiro da viagem');

    const w = new Writer(doc);
    drawCover(w, model);

    doc.addPage();
    w.y = MARGIN;
    for (const day of model.days) drawDay(w, day);

    drawFooters(doc, model.tripName);
    return doc;
}

export async function downloadItineraryPdf(model: ExportModel) {
    const doc = await buildItineraryPdf(model);
    doc.save(buildPdfFileName('roteiro', model.tripName));
}
