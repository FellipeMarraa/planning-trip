// src/components/trip/ExpenseTable.tsx
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/common/section-header";
import { EmptyState } from "@/components/common/empty-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ExpenseCard } from "@/components/trip/ExpenseCard";
import { getMemberName } from "@/lib/members";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Pencil, Receipt, Trash2, Users, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDateTimeBR } from "@/lib/dates";
import { isPurchased } from "@/lib/purchaseStatus";
import { hasReceipts } from "@/lib/receipts";
import { BookingRefLine, PurchaseCheck } from "@/components/trip/purchase-status-parts";
import type { Expense, Trip, UserProfile } from '@/types';

export type ExpenseSortKey = 'description' | 'category' | 'amountOriginal' | 'amountBRL';
export type SortDirection = 'asc' | 'desc';

// No celular não há cabeçalho de tabela clicável: a ordenação vira um seletor.
const MOBILE_SORT_OPTIONS: { value: ExpenseSortKey; label: string }[] = [
    { value: 'description', label: 'Descrição' },
    { value: 'category', label: 'Categoria' },
    { value: 'amountOriginal', label: 'Valor de origem' },
    { value: 'amountBRL', label: 'Total (BRL)' },
];

interface ExpenseTableProps {
    trip: Trip;
    profiles: Record<string, UserProfile>;
    expenses: Expense[];
    totalCount: number;
    canEdit: boolean;
    currentPage: number;
    totalPages: number;
    currentRates: Record<string, number>;
    isDomesticBRL: boolean;
    sortKey: ExpenseSortKey | null;
    sortDirection: SortDirection;
    onSort: (key: ExpenseSortKey) => void;
    onPageChange: (page: number) => void;
    onEdit: (expense: Expense) => void;
    onDelete: (expense: Expense) => void;
    onViewParticipants: (expense: Expense) => void;
    onViewReceipt: (expense: Expense) => void;
    onTogglePurchased: (expense: Expense) => void;
}

const formatBRL = (value: number) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

export function ExpenseTable({ trip, profiles, expenses, totalCount, canEdit, currentPage, totalPages, currentRates, isDomesticBRL, sortKey, sortDirection, onSort, onPageChange, onEdit, onDelete, onViewParticipants, onViewReceipt, onTogglePurchased }: ExpenseTableProps) {
    const SortableHeader = ({ column, label, align }: { column: ExpenseSortKey; label: string; align?: 'right' }) => (
        <th className={cn("px-6 py-3 font-medium", align === 'right' && "text-right")}>
            <button
                type="button"
                onClick={() => onSort(column)}
                className={cn("flex items-center gap-1 hover:text-foreground transition-colors", align === 'right' && "ml-auto")}
            >
                {label}
                {sortKey === column ? (
                    sortDirection === 'asc' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />
                ) : (
                    <ChevronDown className="w-3 h-3 opacity-30" />
                )}
            </button>
        </th>
    );

    return (
        <div className="bg-card border border-border rounded-3xl overflow-hidden">
            <div className="px-6 py-5 border-b border-border bg-muted/30">
                <SectionHeader>Despesas</SectionHeader>
            </div>

            {/* Tabela: tela média pra cima. No celular (< md) vira lista de cartões, abaixo. */}
            <div className="hidden md:block overflow-x-auto w-full">
                <table className="w-full text-left border-collapse min-w-[700px]">
                    <thead>
                    <tr className="text-xs text-muted-foreground border-b border-border">
                        <th className="sticky left-0 z-10 bg-card pl-4 pr-2 py-3 w-12">
                            <span className="sr-only">Status de compra</span>
                        </th>
                        <SortableHeader column="description" label="Descrição" />
                        <SortableHeader column="category" label="Categoria" />
                        <th className="px-6 py-3 font-medium">Pago por</th>
                        <SortableHeader column="amountOriginal" label="Origem" align="right" />
                        <SortableHeader column="amountBRL" label="Total (BRL)" align="right" />
                        {canEdit && <th className="px-6 py-3 text-right font-medium">Ações</th>}
                    </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                    {expenses.length === 0 ? (
                        <tr>
                            <td colSpan={canEdit ? 7 : 6} className="p-0">
                                <EmptyState icon={Wallet} message="Nenhuma despesa registrada" dashed={false} />
                            </td>
                        </tr>
                    ) : (
                        expenses.map((expense) => (
                            <tr key={expense.id} className="hover:bg-muted/30 transition-colors">
                                <td className="sticky left-0 z-10 bg-card pl-4 pr-2 py-4 w-12">
                                    <PurchaseCheck
                                        purchased={isPurchased(expense)}
                                        description={expense.description}
                                        canEdit={canEdit}
                                        onToggle={() => onTogglePurchased(expense)}
                                    />
                                </td>
                                <td className="px-6 py-4">
                                    <div className="flex items-center gap-1.5">
                                        <p className="text-sm font-medium text-foreground">{expense.description}</p>
                                        {hasReceipts(expense) && (
                                            <button
                                                type="button"
                                                onClick={() => onViewReceipt(expense)}
                                                className="text-muted-foreground hover:text-primary transition-colors flex-shrink-0"
                                                aria-label="Ver comprovante"
                                            >
                                                <Receipt className="h-3.5 w-3.5" />
                                            </button>
                                        )}
                                    </div>
                                    <p className="text-xs text-muted-foreground tabular-nums">{formatDateTimeBR(expense.date)}</p>
                                    <p className={cn("text-xs font-medium", isPurchased(expense) ? "text-chart-2" : "text-muted-foreground")}>
                                        {isPurchased(expense) ? 'Comprado' : 'Pendente'}
                                    </p>
                                    <BookingRefLine value={expense.bookingRef} />
                                    <p className="text-xs text-muted-foreground">
                                        {expense.currency === 'BRL' ? 'Sem conversão' : expense.spreadApplied ? `Spread: ${expense.spreadApplied}%` : 'Taxa não informada'}
                                    </p>
                                </td>
                                <td className="px-6 py-4">
                                    <Badge variant="outline" className="font-medium">
                                        {expense.category}
                                    </Badge>
                                </td>
                                <td className="px-6 py-4">
                                    <span className="text-sm text-muted-foreground truncate">
                                        {expense.paidBy ? getMemberName(expense.paidBy, trip, profiles) : '—'}
                                    </span>
                                </td>
                                <td className="px-6 py-4 text-right whitespace-nowrap">
                                    <span className="text-sm text-muted-foreground tabular-nums">
                                        {expense.amountOriginal} {expense.currency}
                                    </span>
                                </td>
                                <td className="px-6 py-4 text-right whitespace-nowrap">
                                    <span className="text-sm font-semibold text-foreground tabular-nums">
                                        {formatBRL(expense.amountBRL)}
                                    </span>
                                    {!isDomesticBRL && expense.currency !== 'BRL' && (
                                        <p className="text-xs text-muted-foreground tabular-nums">
                                            Hoje: {formatBRL(expense.amountOriginal * (currentRates[expense.currency] || 0))}
                                        </p>
                                    )}
                                </td>
                                {canEdit && (
                                    <td className="px-6 py-4 text-right whitespace-nowrap">
                                        <div className="flex items-center justify-end gap-1">
                                            <button
                                                type="button"
                                                onClick={() => onViewParticipants(expense)}
                                                className="h-9 w-9 flex items-center justify-center text-muted-foreground active:text-primary active:bg-primary/10 rounded-lg transition-colors"
                                                aria-label="Ver participantes"
                                            >
                                                <Users className="h-4 w-4" />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => onEdit(expense)}
                                                className="h-9 w-9 flex items-center justify-center text-muted-foreground active:text-primary active:bg-primary/10 rounded-lg transition-colors"
                                                aria-label="Editar despesa"
                                            >
                                                <Pencil className="h-4 w-4" />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => onDelete(expense)}
                                                className="h-9 w-9 flex items-center justify-center text-muted-foreground active:text-destructive active:bg-destructive/10 rounded-lg transition-colors"
                                                aria-label="Excluir despesa"
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </button>
                                        </div>
                                    </td>
                                )}
                            </tr>
                        ))
                    )}
                    </tbody>
                </table>
            </div>

            <div className="md:hidden">
                <div className="flex items-center gap-2 px-4 py-3 border-b border-border">
                    <Select
                        value={sortKey ?? ''}
                        onValueChange={(value) => { if (value !== sortKey) onSort(value as ExpenseSortKey); }}
                    >
                        <SelectTrigger className="h-9 flex-1 rounded-xl" aria-label="Ordenar despesas por">
                            <SelectValue placeholder="Ordenar por" />
                        </SelectTrigger>
                        <SelectContent>
                            {MOBILE_SORT_OPTIONS.map(({ value, label }) => (
                                <SelectItem key={value} value={value}>{label}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={!sortKey}
                        onClick={() => sortKey && onSort(sortKey)}
                        aria-label={sortDirection === 'asc' ? 'Ordem crescente — tocar para inverter' : 'Ordem decrescente — tocar para inverter'}
                        className="h-9 w-9 p-0 rounded-xl"
                    >
                        {sortDirection === 'asc' ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </Button>
                </div>

                {expenses.length === 0 ? (
                    <EmptyState icon={Wallet} message="Nenhuma despesa registrada" dashed={false} />
                ) : (
                    <ul className="divide-y divide-border">
                        {expenses.map((expense) => (
                            <ExpenseCard
                                key={expense.id}
                                expense={expense}
                                trip={trip}
                                profiles={profiles}
                                canEdit={canEdit}
                                currentRates={currentRates}
                                isDomesticBRL={isDomesticBRL}
                                onEdit={onEdit}
                                onDelete={onDelete}
                                onViewParticipants={onViewParticipants}
                                onViewReceipt={onViewReceipt}
                                onTogglePurchased={onTogglePurchased}
                            />
                        ))}
                    </ul>
                )}
            </div>

            {totalPages > 1 && (
                <div className="px-6 py-4 bg-muted/30 border-t border-border flex flex-col sm:flex-row items-center justify-between gap-4">
                    <p className="text-xs text-muted-foreground">
                        Mostrando <span className="text-foreground font-medium">{expenses.length}</span> de {totalCount}
                    </p>
                    <div className="flex items-center gap-3">
                        <Button variant="outline" size="sm" disabled={currentPage === 1} onClick={() => onPageChange(currentPage - 1)} className="h-8 w-8 p-0 rounded-lg">
                            <ChevronLeft className="w-4 h-4" />
                        </Button>
                        <div className="text-xs text-muted-foreground tabular-nums">{currentPage} / {totalPages}</div>
                        <Button variant="outline" size="sm" disabled={currentPage === totalPages} onClick={() => onPageChange(currentPage + 1)} className="h-8 w-8 p-0 rounded-lg">
                            <ChevronRight className="w-4 h-4" />
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}
