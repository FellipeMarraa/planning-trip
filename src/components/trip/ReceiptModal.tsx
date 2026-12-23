// src/components/trip/ReceiptModal.tsx
import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ExternalLink, FileText, Loader2, Receipt } from "lucide-react";
import { isPdfDataUri } from "@/lib/image";
import { hasReceipts } from "@/lib/receipts";
import { fetchExpenseReceipts } from "@/services/expenses";
import type { Expense, ExpenseReceipt } from '@/types';

interface ReceiptModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    expense: Expense | null;
}

// Data URI em nova aba é bloqueado por vários browsers (navegar direto pra
// data: no topo é bloqueado no Chrome) — Blob URL funciona.
function dataUriToBlobUrl(dataUri: string): string {
    const binary = atob(dataUri.slice(dataUri.indexOf(',') + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
}

interface ViewerItem {
    key: string;
    data: string;
    name?: string;
}

function PdfReceiptCard({ item, index }: { item: ViewerItem; index: number }) {
    const blobUrlRef = useRef<string | null>(null);

    // Abre o PDF em nova aba (o viewer nativo do browser mostra o QR em tela
    // cheia e permite baixar). O Blob URL não é revogado aqui de propósito:
    // a aba aberta precisa dele pra recarregar/baixar mesmo depois de fechar
    // este modal; o browser libera tudo quando o app é descarregado.
    const openPdf = () => {
        try {
            blobUrlRef.current ??= dataUriToBlobUrl(item.data);
            window.open(blobUrlRef.current, '_blank', 'noopener');
        } catch (error) {
            console.error('Erro ao abrir PDF do comprovante:', error);
        }
    };

    return (
        <div className="w-full rounded-xl border border-border bg-background p-4 flex items-center gap-3">
            <div className="p-2 bg-primary/10 rounded-lg flex-shrink-0">
                <FileText className="w-5 h-5 text-primary" />
            </div>
            <p className="text-sm font-medium text-foreground truncate flex-1 min-w-0">{item.name || `Comprovante ${index + 1} (PDF)`}</p>
            <Button type="button" variant="outline" size="sm" onClick={openPdf} className="flex-shrink-0">
                <ExternalLink className="mr-2 h-4 w-4" />
                Abrir
            </Button>
        </div>
    );
}

// Montado só enquanto o modal está aberto: lê a subcoleção uma vez (getDocs,
// sem listener) e junta ao comprovante legado do próprio doc.
function ReceiptViewer({ expense }: { expense: Expense }) {
    const needsFetch = (expense.receiptCount ?? 0) > 0;
    const [saved, setSaved] = useState<ExpenseReceipt[] | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        if (!needsFetch) return;
        let cancelled = false;
        fetchExpenseReceipts(expense.id)
            .then((receipts) => { if (!cancelled) setSaved(receipts); })
            .catch((error) => {
                console.error('Erro ao carregar comprovantes:', error);
                if (!cancelled) setFailed(true);
            });
        return () => { cancelled = true; };
    }, [expense.id, needsFetch]);

    const items: ViewerItem[] = [
        ...(expense.receiptBase64 ? [{ key: 'legacy', data: expense.receiptBase64 }] : []),
        ...(saved ?? []).map((r) => ({ key: r.id, data: r.data, name: r.name })),
    ];
    const loading = needsFetch && saved === null && !failed;

    return (
        <div className="p-4 overflow-auto flex-1 min-h-0 flex flex-col items-center gap-4 bg-muted/20">
            {items.map((item, index) =>
                isPdfDataUri(item.data) ? (
                    <PdfReceiptCard key={item.key} item={item} index={index} />
                ) : (
                    <img
                        key={item.key}
                        src={item.data}
                        alt={`Comprovante ${index + 1} de ${expense.description}`}
                        className="max-w-full rounded-xl border border-border"
                    />
                )
            )}
            {loading && (
                <p className="text-sm text-muted-foreground flex items-center gap-2 py-4">
                    <Loader2 className="h-4 w-4 animate-spin" /> Carregando anexos...
                </p>
            )}
            {failed && (
                <p className="text-sm text-destructive text-center py-4">Não foi possível carregar os comprovantes. Tente novamente.</p>
            )}
        </div>
    );
}

export function ReceiptModal({ open, onOpenChange, expense }: ReceiptModalProps) {
    if (!expense || !hasReceipts(expense)) return null;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-[480px] max-h-[90vh] rounded-3xl p-0 overflow-hidden flex flex-col">
                <DialogHeader className="p-6 border-b border-border bg-muted/40 flex-shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-primary/10 rounded-lg">
                            <Receipt className="w-4 h-4 text-primary" />
                        </div>
                        <DialogTitle className="text-base font-semibold text-foreground">{expense.description}</DialogTitle>
                    </div>
                </DialogHeader>

                <ReceiptViewer expense={expense} />
            </DialogContent>
        </Dialog>
    );
}
