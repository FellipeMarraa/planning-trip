// src/services/expensesPdf.ts
// Desenha o PDF de gastos a partir do modelo pronto de lib/expensesExport.ts.
// Mesma divisão do PDF do roteiro (ver itineraryPdf.ts): saída do app, por isso
// em services/; peças comuns em pdfKit.ts.
import type { jsPDF } from 'jspdf';
import { describeBalance, formatMoney, type ExpensesExportModel } from '@/lib/expensesExport';
import {
    DANGER, DONE, FAINT, MARGIN, MUTED, WARN, Writer,
    buildPdfFileName, createPdf, drawCoverBand, drawFooters, drawSectionTitle, drawStatCards, drawTable,
    plural, type TableColumn, type TableRow,
} from './pdfKit';

const BRL = (v: number) => formatMoney(v, 'BRL');

function drawSummary(w: Writer, model: ExpensesExportModel) {
    const { summary } = model;
    drawCoverBand(w, 'RELATÓRIO DE GASTOS', model.tripName, `${model.periodLabel}  -  valores em reais (R$)`);
    drawStatCards(w, 56, [
        ['Total previsto', BRL(summary.totalBRL)],
        ['Comprado', BRL(summary.purchasedBRL)],
        ['Pendente', BRL(summary.pendingBRL)],
        ['Despesas', String(summary.count)],
    ]);
    w.y = 82;
    if (model.scopeNote) {
        w.doc.setFont('helvetica', 'italic');
        w.doc.setFontSize(8.5);
        w.setColor(MUTED);
        w.doc.text(model.scopeNote, MARGIN, w.y);
        w.y += 8;
    } else {
        w.y += 4;
    }
}

function drawCategories(w: Writer, model: ExpensesExportModel) {
    if (model.categories.length === 0) return;
    drawSectionTitle(w, 'Gastos por categoria');
    const columns: TableColumn[] = [
        { header: 'Categoria', width: 52 },
        { header: 'Itens', width: 14, align: 'right' },
        { header: 'Comprado', width: 32, align: 'right' },
        { header: 'Pendente', width: 32, align: 'right' },
        { header: 'Total', width: 32, align: 'right' },
        { header: '%', width: 18, align: 'right' },
    ];
    const rows: TableRow[] = model.categories.map((c) => ({
        cells: [
            c.category,
            String(c.count),
            BRL(c.purchasedBRL),
            BRL(c.pendingBRL),
            { text: BRL(c.totalBRL), bold: true },
            `${c.percent.toFixed(1).replace('.', ',')}%`,
        ],
    }));
    rows.push({
        emphasis: true,
        cells: ['Total', String(model.summary.count), BRL(model.summary.purchasedBRL), BRL(model.summary.pendingBRL), BRL(model.summary.totalBRL), '100%'],
    });
    drawTable(w, columns, rows);
}

function drawCurrencies(w: Writer, model: ExpensesExportModel) {
    if (model.currencies.length === 0) return;
    drawSectionTitle(w, 'Gastos por moeda');
    const columns: TableColumn[] = [
        { header: 'Moeda', width: 40 },
        { header: 'Itens', width: 20, align: 'right' },
        { header: 'Total na moeda original', width: 60, align: 'right' },
        { header: 'Equivalente em R$', width: 60, align: 'right' },
    ];
    drawTable(w, columns, model.currencies.map((c) => ({
        cells: [c.currency, String(c.count), formatMoney(c.totalOriginal, c.currency), BRL(c.totalBRL)],
    })));
}

function drawBalances(w: Writer, model: ExpensesExportModel) {
    if (model.balances.length === 0) return;
    drawSectionTitle(w, 'Saldo entre participantes', 'a receber / deve');
    const columns: TableColumn[] = [
        { header: 'Participante', width: 90 },
        { header: 'Situação', width: 45 },
        { header: 'Valor', width: 45, align: 'right' },
    ];
    drawTable(w, columns, model.balances.map((b) => {
        const kind = describeBalance(b.balance);
        const label = kind === 'receive' ? 'A receber' : kind === 'owe' ? 'Deve' : 'Quitado';
        const color = kind === 'receive' ? DONE : kind === 'owe' ? DANGER : MUTED;
        return { cells: [b.name, { text: label, color, bold: true }, { text: BRL(Math.abs(b.balance)), color }] };
    }));
}

function drawSettlements(w: Writer, model: ExpensesExportModel) {
    if (model.settlements.length === 0) return;
    drawSectionTitle(w, 'Acertos registrados', plural(model.settlements.length, 'pagamento', 'pagamentos'));
    const columns: TableColumn[] = [
        { header: 'Data', width: 28 },
        { header: 'Quem pagou', width: 56 },
        { header: 'Quem recebeu', width: 56 },
        { header: 'Valor', width: 40, align: 'right' },
    ];
    drawTable(w, columns, model.settlements.map((s) => ({
        cells: [s.dateLabel, s.fromName, s.toName, BRL(s.amount)],
    })));
}

function drawExpenseList(w: Writer, model: ExpensesExportModel) {
    drawSectionTitle(w, 'Despesas', plural(model.expenses.length, 'item', 'itens'));
    if (model.expenses.length === 0) {
        w.doc.setFont('helvetica', 'italic');
        w.doc.setFontSize(9);
        w.setColor(FAINT);
        w.doc.text('Nenhuma despesa registrada.', MARGIN, w.y);
        w.y += 8;
        return;
    }

    const columns: TableColumn[] = [
        { header: 'Data', width: 22 },
        { header: 'Descrição', width: 78 },
        { header: 'Valor original', width: 30, align: 'right' },
        { header: 'Valor em R$', width: 30, align: 'right' },
        { header: 'Status', width: 20 },
    ];

    const rows: TableRow[] = model.expenses.map((e) => {
        const participants = e.participantNames.length
            ? `Dividido entre ${e.participantNames.length}: ${e.participantNames.join(', ')}`
            : 'Sem divisão';
        const ref = e.bookingRef;
        return {
            cells: [
                e.dateLabel,
                {
                    text: e.description,
                    bold: true,
                    sub: `${e.category}  -  pago por ${e.paidByName}\n${participants}${ref?.kind === 'text' ? `\nReserva: ${ref.label}` : ''}`,
                    link: ref?.kind === 'url' ? { text: `Reserva: ${ref.label}`, url: ref.href } : undefined,
                },
                e.currency === 'BRL' ? '-' : formatMoney(e.amountOriginal, e.currency),
                { text: BRL(e.amountBRL), bold: true },
                { text: e.purchased ? 'Comprado' : 'Pendente', color: e.purchased ? DONE : WARN, bold: true },
            ],
        };
    });
    rows.push({
        emphasis: true,
        cells: ['', `Total (${plural(model.summary.count, 'despesa', 'despesas')})`, '', BRL(model.summary.totalBRL), ''],
    });
    drawTable(w, columns, rows);
}

export async function buildExpensesPdf(model: ExpensesExportModel): Promise<jsPDF> {
    const doc = await createPdf(`Gastos - ${model.tripName}`, 'Relatório de gastos da viagem');
    const w = new Writer(doc);

    drawSummary(w, model);
    drawCategories(w, model);
    drawCurrencies(w, model);
    drawBalances(w, model);
    drawSettlements(w, model);
    drawExpenseList(w, model);

    drawFooters(doc, `${model.tripName} - gastos`);
    return doc;
}

export async function downloadExpensesPdf(model: ExpensesExportModel) {
    const doc = await buildExpensesPdf(model);
    doc.save(buildPdfFileName('gastos', model.tripName));
}
