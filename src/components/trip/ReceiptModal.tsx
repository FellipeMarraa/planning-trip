// src/components/trip/ReceiptModal.tsx
import { useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ExternalLink, Receipt } from "lucide-react";
import { isPdfDataUri } from "@/lib/image";
import type { Expense } from '@/types';

interface ReceiptModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    expense: Expense | null;
}

// Data URI em iframe/nova aba é bloqueado por vários browsers (e navegar
// direto pra data: no topo é bloqueado no Chrome) — Blob URL funciona nos dois.
function dataUriToBlobUrl(dataUri: string): string {
    const binary = atob(dataUri.slice(dataUri.indexOf(',') + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
}

function PdfReceiptViewer({ dataUri, title }: { dataUri: string; title: string }) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const linkRef = useRef<HTMLAnchorElement>(null);

    // Blob URL é recurso externo ao React: criado e revogado aqui, aplicado via
    // ref (sem estado) pra não re-renderizar à toa.
    useEffect(() => {
        let url: string;
        try {
            url = dataUriToBlobUrl(dataUri);
        } catch (error) {
            console.error('Erro ao abrir PDF do comprovante:', error);
            return;
        }
        if (iframeRef.current) iframeRef.current.src = url;
        if (linkRef.current) linkRef.current.href = url;
        return () => URL.revokeObjectURL(url);
    }, [dataUri]);

    return (
        <div className="p-4 flex-1 min-h-0 flex flex-col gap-3 bg-muted/20">
            <iframe
                ref={iframeRef}
                title={title}
                className="w-full h-[60vh] rounded-xl border border-border bg-background"
            />
            {/* Mobile (iOS/Android) não renderiza PDF em iframe — o botão é o caminho garantido. */}
            <Button asChild variant="outline" size="sm" className="self-center">
                <a ref={linkRef} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="mr-2 h-4 w-4" />
                    Abrir PDF em nova aba
                </a>
            </Button>
        </div>
    );
}

export function ReceiptModal({ open, onOpenChange, expense }: ReceiptModalProps) {
    if (!expense || !expense.receiptBase64) return null;

    const title = `Comprovante de ${expense.description}`;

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

                {isPdfDataUri(expense.receiptBase64) ? (
                    <PdfReceiptViewer dataUri={expense.receiptBase64} title={title} />
                ) : (
                    <div className="p-4 overflow-auto flex-1 min-h-0 flex items-center justify-center bg-muted/20">
                        <img
                            src={expense.receiptBase64}
                            alt={title}
                            className="max-w-full max-h-full rounded-xl border border-border"
                        />
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
