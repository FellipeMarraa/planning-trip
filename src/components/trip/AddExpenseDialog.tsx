// src/components/trip/AddExpenseDialog.tsx
import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { createExpense, fetchExpenseReceipts, MAX_RECEIPTS, updateExpense } from '@/services/expenses';
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MoneyInput } from "@/components/common/money-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Camera, Check, FileText, Loader2, Sparkles, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { getMemberName } from "@/lib/members";
import { cn } from "@/lib/utils";
import { CURRENCIES, type CurrencyCode } from "@/lib/currencies";
import { EXPENSE_CATEGORIES } from "@/lib/categories";
import { isPdfDataUri, processReceiptFile } from "@/lib/image";
import { BOOKING_REF_MAX_LENGTH, normalizeBookingRef } from "@/lib/bookingRef";
import type { Expense, Trip, UserProfile } from '@/types';

const nowForInput = () => format(new Date(), "yyyy-MM-dd'T'HH:mm");

interface AddExpenseDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    trip: Trip;
    profiles: Record<string, UserProfile>;
    rates: Record<string, number>;
    expenseToEdit?: Expense;
}

type CurrencyType = CurrencyCode;

// Anexo no formulário. `id` = já existe em expenses/{id}/receipts; `legacy` =
// o comprovante único antigo (campo receiptBase64 da despesa); nenhum dos dois
// = recém-escolhido, ainda não salvo.
interface Attachment {
    key: string;
    id?: string;
    legacy?: boolean;
    data: string;
    name?: string;
}

// ready = pode salvar; loading = anexos já salvos ainda sendo lidos; failed =
// não deu pra ler (aí salvar a despesa não mexe nos anexos).
type ReceiptsStatus = 'ready' | 'loading' | 'failed';

export default function AddExpenseDialog({ open, onOpenChange, trip, profiles, rates: liveRates, expenseToEdit }: AddExpenseDialogProps) {
    const { user } = useAuth();
    const { showError } = useToast();
    const [loading, setLoading] = useState(false);
    const [processingReceipt, setProcessingReceipt] = useState(false);
    const receiptInputRef = useRef<HTMLInputElement>(null);

    const [formData, setFormData] = useState({
        description: '',
        category: 'Alimentação',
        currency: 'BRL' as CurrencyType,
        unitValue: 0,
        paidBy: user?.uid || '',
        participants: trip.participants || [],
        date: nowForInput(),
        attachments: [] as Attachment[],
        // ids de anexos já salvos que o usuário removeu (apagados só ao salvar)
        removedReceiptIds: [] as string[],
        receiptsStatus: 'ready' as ReceiptsStatus,
        // Padrão pendente (orçamento): é como o usuário lança hoje — marca
        // "Comprado" quando de fato comprar e atualiza o valor real.
        purchased: false,
        bookingRef: '',
    });

    useEffect(() => {
        let cancelled = false;
        if (expenseToEdit) {
            const hasSavedReceipts = (expenseToEdit.receiptCount ?? 0) > 0;
            setFormData({
                description: expenseToEdit.description,
                category: expenseToEdit.category,
                currency: expenseToEdit.currency as CurrencyType,
                unitValue: expenseToEdit.amountOriginal,
                paidBy: expenseToEdit.paidBy || user?.uid || '',
                participants: expenseToEdit.participants?.length ? expenseToEdit.participants : (trip.participants || []),
                // Despesa antiga sem `date` (campo só passou a ser gravado
                // em 2026-09-02) cai no "agora" — usuário ajusta se lembrar.
                date: expenseToEdit.date || nowForInput(),
                attachments: expenseToEdit.receiptBase64
                    ? [{ key: 'legacy', legacy: true, data: expenseToEdit.receiptBase64 }]
                    : [],
                removedReceiptIds: [],
                receiptsStatus: hasSavedReceipts ? 'loading' : 'ready',
                purchased: expenseToEdit.purchased === true,
                bookingRef: expenseToEdit.bookingRef ?? '',
            });
            if (open && hasSavedReceipts) {
                fetchExpenseReceipts(expenseToEdit.id)
                    .then((saved) => {
                        if (cancelled) return;
                        setFormData((prev) => ({
                            ...prev,
                            attachments: [
                                ...prev.attachments,
                                ...saved.map((r) => ({ key: r.id, id: r.id, data: r.data, name: r.name })),
                            ],
                            receiptsStatus: 'ready',
                        }));
                    })
                    .catch((error) => {
                        if (cancelled) return;
                        console.error('Erro ao carregar comprovantes:', error);
                        showError('Não foi possível carregar os comprovantes. Eles não serão alterados ao salvar.');
                        setFormData((prev) => ({ ...prev, receiptsStatus: 'failed' }));
                    });
            }
        } else {
            setFormData({
                description: '',
                category: 'Alimentação',
                currency: 'BRL',
                unitValue: 0,
                paidBy: user?.uid || '',
                participants: trip.participants || [],
                date: nowForInput(),
                attachments: [],
                removedReceiptIds: [],
                receiptsStatus: 'ready',
                purchased: false,
                bookingRef: '',
            });
        }
        return () => { cancelled = true; };
    }, [expenseToEdit, open]);

    const handleReceiptChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = '';
        if (files.length === 0) return;

        const slots = MAX_RECEIPTS - formData.attachments.length;
        if (files.length > slots) {
            showError(`Máximo de ${MAX_RECEIPTS} anexos por despesa.`);
        }

        setProcessingReceipt(true);
        try {
            const added: Attachment[] = [];
            for (const file of files.slice(0, Math.max(slots, 0))) {
                try {
                    added.push({ key: crypto.randomUUID(), data: await processReceiptFile(file), name: file.name });
                } catch (error) {
                    console.error('Erro ao processar comprovante:', error);
                    showError(error instanceof Error ? error.message : 'Não foi possível processar o arquivo.');
                }
            }
            if (added.length > 0) {
                setFormData((prev) => ({ ...prev, attachments: [...prev.attachments, ...added].slice(0, MAX_RECEIPTS) }));
            }
        } finally {
            setProcessingReceipt(false);
        }
    };

    const removeAttachment = (attachment: Attachment) => {
        setFormData((prev) => ({
            ...prev,
            attachments: prev.attachments.filter((a) => a.key !== attachment.key),
            removedReceiptIds: attachment.id ? [...prev.removedReceiptIds, attachment.id] : prev.removedReceiptIds,
        }));
    };

    const toggleParticipant = (uid: string) => {
        setFormData((prev) => ({
            ...prev,
            participants: prev.participants.includes(uid)
                ? prev.participants.filter((p) => p !== uid)
                : [...prev.participants, uid],
        }));
    };

    const categoryOptions = EXPENSE_CATEGORIES.includes(formData.category as typeof EXPENSE_CATEGORIES[number])
        ? EXPENSE_CATEGORIES
        : [...EXPENSE_CATEGORIES, formData.category];

    const isBRL = formData.currency === 'BRL';
    const currentMarketRate = liveRates[formData.currency] || 1;
    // Moeda != BRL é sempre "carteira de câmbio" — se você registra em
    // EUR/GBP/etc. é porque precisa ter esse dinheiro físico no destino,
    // nunca uma conversão nova na hora (ver lib/currencyWallet.ts,
    // useWalletExpenses.ts filtra por currency != 'BRL'). Por isso a
    // cotação é sempre a de mercado, sem spread editável — não existe mais
    // "taxa de cartão/Wise escolhida na hora" separada da carteira.
    const realRate = isBRL ? 1 : currentMarketRate;
    const totalBRL = formData.unitValue * realRate;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (totalBRL <= 0 || formData.participants.length === 0) return;

        setLoading(true);
        const payload = {
            tripId: trip.id,
            description: formData.description,
            category: formData.category,
            amountOriginal: formData.unitValue,
            currency: formData.currency,
            exchangeRateUsed: realRate,
            baseRateAtTime: realRate,
            spreadApplied: 0,
            amountBRL: totalBRL,
            paidBy: formData.paidBy,
            participants: formData.participants,
            date: formData.date,
            purchased: formData.purchased,
        };

        try {
            const newReceipts = formData.attachments
                .filter((a) => !a.id && !a.legacy)
                .map((a) => ({ data: a.data, name: a.name }));

            if (expenseToEdit) {
                // Comprovante único legado: só some se o usuário removeu (null =
                // deleteField); mantido = não mexe (campo omitido).
                const legacyRemoved = !!expenseToEdit.receiptBase64 && !formData.attachments.some((a) => a.legacy);
                await updateExpense(
                    expenseToEdit.id,
                    {
                        ...payload,
                        ...(legacyRemoved ? { receiptBase64: null } : {}),
                        // null remove a referência que já existia (campo apagado de verdade).
                        bookingRef: normalizeBookingRef(formData.bookingRef),
                    },
                    // Anexos que não deu pra carregar não são tocados.
                    formData.receiptsStatus === 'failed'
                        ? undefined
                        : {
                            add: newReceipts,
                            removeIds: formData.removedReceiptIds,
                            finalCount: formData.attachments.filter((a) => a.id).length + newReceipts.length,
                        }
                );
            } else {
                await createExpense(
                    {
                        ...payload,
                        ...(normalizeBookingRef(formData.bookingRef) ? { bookingRef: normalizeBookingRef(formData.bookingRef)! } : {}),
                    },
                    newReceipts
                );
            }
            onOpenChange(false);
        } catch (error) {
            console.error("Erro ao salvar despesa:", error);
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-[400px] max-h-[90vh] rounded-3xl p-0 overflow-hidden flex flex-col">
                <form onSubmit={handleSubmit} className="flex flex-col min-h-0">
                    <DialogHeader className="p-6 border-b border-border bg-muted/40 flex-shrink-0">
                        <div className="flex items-center gap-3">
                            <div className="p-2 bg-primary/10 rounded-lg">
                                <Sparkles className="w-4 h-4 text-primary" />
                            </div>
                            <DialogTitle className="text-base font-semibold text-foreground">
                                {expenseToEdit ? 'Editar despesa' : 'Nova despesa'}
                            </DialogTitle>
                        </div>
                    </DialogHeader>

                    <div className="p-6 space-y-5 overflow-y-auto scrollbar-none flex-1 min-h-0">
                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground">Status</Label>
                            <div role="group" aria-label="Status de compra" className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-muted/50 border border-border">
                                {([
                                    { value: false, label: 'Pendente', hint: 'Só orçamento' },
                                    { value: true, label: 'Comprado', hint: 'Já foi comprado' },
                                ] as const).map(({ value, label, hint }) => (
                                    <button
                                        key={label}
                                        type="button"
                                        aria-pressed={formData.purchased === value}
                                        onClick={() => setFormData({...formData, purchased: value})}
                                        className={cn(
                                            "h-12 rounded-lg text-sm font-medium transition-colors flex flex-col items-center justify-center leading-tight",
                                            formData.purchased === value
                                                ? "bg-card text-foreground shadow-sm border border-border"
                                                : "text-muted-foreground hover:text-foreground"
                                        )}
                                    >
                                        {label}
                                        <span className="text-[10px] font-normal opacity-70">{hint}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground">Descrição</Label>
                            <Input
                                className="h-10"
                                value={formData.description}
                                onChange={e => setFormData({...formData, description: e.target.value})}
                                placeholder="Ex: Restaurante, bilhete de trem..."
                                required
                            />
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground">Categoria</Label>
                            <Select value={formData.category} onValueChange={(v) => setFormData({...formData, category: v})}>
                                <SelectTrigger className="h-10 w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {categoryOptions.map((cat) => (
                                        <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground">Data e hora</Label>
                            <Input
                                type="datetime-local"
                                className="h-10"
                                value={formData.date}
                                onChange={(e) => setFormData({...formData, date: e.target.value})}
                                required
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label className="text-sm font-medium text-muted-foreground">Moeda</Label>
                                <Select
                                    value={formData.currency}
                                    onValueChange={(v: CurrencyType) => setFormData({...formData, currency: v})}
                                >
                                    <SelectTrigger className="h-10 w-full">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {CURRENCIES.map((c) => (
                                            <SelectItem key={c.code} value={c.code}>{c.label} ({c.symbol})</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label className="text-sm font-medium text-muted-foreground">Valor ({formData.currency})</Label>
                                <MoneyInput
                                    className="h-10"
                                    prefix={CURRENCIES.find(c => c.code === formData.currency)?.symbol}
                                    value={formData.unitValue}
                                    onValueChange={(v) => setFormData({...formData, unitValue: v})}
                                    required
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground">Quem pagou</Label>
                            <Select value={formData.paidBy} onValueChange={(v) => setFormData({...formData, paidBy: v})}>
                                <SelectTrigger className="h-10 w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {(trip.participants || []).map((uid) => (
                                        <SelectItem key={uid} value={uid}>{getMemberName(uid, trip, profiles)}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground">Dividir com</Label>
                            <div className="flex flex-wrap gap-2">
                                {(trip.participants || []).map((uid) => {
                                    const selected = formData.participants.includes(uid);
                                    return (
                                        <button
                                            key={uid}
                                            type="button"
                                            onClick={() => toggleParticipant(uid)}
                                            className={cn(
                                                "flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium border transition-colors",
                                                selected ? "bg-primary/15 border-primary text-primary" : "bg-muted/50 border-border text-muted-foreground"
                                            )}
                                        >
                                            {selected && <Check className="w-3 h-3" />}
                                            {getMemberName(uid, trip, profiles)}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground">Código ou link da reserva (opcional)</Label>
                            <Input
                                className="h-10"
                                value={formData.bookingRef}
                                maxLength={BOOKING_REF_MAX_LENGTH}
                                onChange={(e) => setFormData({...formData, bookingRef: e.target.value})}
                                placeholder="Ex: ABC123 ou https://booking.com/..."
                            />
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm font-medium text-muted-foreground">
                                Comprovantes ({formData.attachments.length}/{MAX_RECEIPTS})
                            </Label>
                            <input
                                ref={receiptInputRef}
                                type="file"
                                accept="image/*,application/pdf,.pdf"
                                multiple
                                hidden
                                onChange={handleReceiptChange}
                            />
                            {formData.receiptsStatus === 'loading' && (
                                <p className="text-xs text-muted-foreground flex items-center gap-2">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando anexos...
                                </p>
                            )}
                            {formData.attachments.length > 0 && (
                                <ul className="flex flex-wrap gap-3">
                                    {formData.attachments.map((attachment, index) => (
                                        <li key={attachment.key} className="relative w-24">
                                            {isPdfDataUri(attachment.data) ? (
                                                <div className="h-24 w-24 rounded-xl border border-border bg-muted/40 flex flex-col items-center justify-center gap-1 px-1 text-muted-foreground">
                                                    <FileText className="h-8 w-8 text-primary" />
                                                    <span className="text-xs font-medium w-full text-center truncate">{attachment.name || 'PDF'}</span>
                                                </div>
                                            ) : (
                                                <img
                                                    src={attachment.data}
                                                    alt={`Comprovante ${index + 1}`}
                                                    className="h-24 w-24 object-cover rounded-xl border border-border"
                                                />
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => removeAttachment(attachment)}
                                                className="absolute -top-2 -right-2 h-6 w-6 rounded-full bg-destructive text-destructive-foreground flex items-center justify-center shadow-sm"
                                                aria-label={`Remover comprovante ${index + 1}`}
                                            >
                                                <X className="w-3.5 h-3.5" />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {formData.attachments.length < MAX_RECEIPTS && formData.receiptsStatus === 'ready' && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={processingReceipt}
                                    onClick={() => receiptInputRef.current?.click()}
                                >
                                    {processingReceipt ? (
                                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    ) : (
                                        <Camera className="mr-2 h-4 w-4" />
                                    )}
                                    {formData.attachments.length > 0 ? 'Adicionar outro' : 'Anexar foto ou PDF'}
                                </Button>
                            )}
                        </div>

                        <div className="bg-primary/5 border border-primary/15 rounded-2xl p-5 space-y-3">
                            {!isBRL && (
                                <div className="flex items-center justify-between border-b border-border pb-3">
                                    <div className="flex flex-col">
                                        <span className="text-xs text-muted-foreground">Cotação de mercado</span>
                                        <span className="text-sm font-semibold text-primary tabular-nums">R$ {realRate.toFixed(4)}</span>
                                    </div>
                                </div>
                            )}
                            <div>
                                <span className="text-xs text-muted-foreground">Total em BRL</span>
                                <p className="text-2xl font-semibold text-foreground tabular-nums">
                                    {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totalBRL)}
                                </p>
                            </div>
                        </div>
                    </div>

                    <div className="p-4 bg-muted/40 border-t border-border flex gap-3 flex-shrink-0">
                        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} className="flex-1">Cancelar</Button>
                        <Button
                            type="submit"
                            disabled={loading || processingReceipt || formData.receiptsStatus === 'loading' || totalBRL <= 0 || formData.participants.length === 0}
                            className="flex-[2] h-11 rounded-xl shadow-sm"
                        >
                            {loading ? "Salvando..." : (expenseToEdit ? "Salvar alteração" : "Adicionar despesa")}
                        </Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    );
}
