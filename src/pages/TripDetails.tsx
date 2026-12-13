// src/pages/TripDetails.tsx
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { useTrip } from '@/hooks/useTrip';
import { useExchange } from '@/hooks/useExchange';
import { useTripRole } from '@/hooks/useTripRole';
import { useSettlements } from '@/hooks/useSettlements';
import { useTripBalances } from '@/hooks/useTripBalances';
import { useUserProfiles } from '@/hooks/useUserProfiles';
import { getMemberName, isGhostUid } from '@/lib/members';
import { buildExpensesExportModel } from '@/lib/expensesExport';
import { cn } from '@/lib/utils';
import { addGhostMember, changeMemberRole, deleteTripCascade, leaveTripAsGhost, linkGhostToUser, removeMember, renameGhostMember, transferOwnership } from '@/services/trips';
import { createInvite } from '@/services/invites';
import { confirmExpensePurchase, deleteExpense, removeExpenseParticipant, setExpensePurchased, type ConfirmPurchasePatch } from '@/services/expenses';
import { createSettlement, deleteSettlement, undoExpensePayment } from '@/services/settlements';
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/common/stat-card";
import { TripMembers } from "@/components/trip/TripMembers";
import { LinkGhostModal } from "@/components/trip/LinkGhostModal";
import { BalancesSummary } from "@/components/trip/BalancesSummary";
import { MemberDebtModal } from "@/components/trip/MemberDebtModal";
import { ExpenseFilters } from "@/components/trip/ExpenseFilters";
import { ExpenseTable, type ExpenseSortKey, type SortDirection } from "@/components/trip/ExpenseTable";
import { ExpenseParticipantsModal } from "@/components/trip/ExpenseParticipantsModal";
import { ReceiptModal } from "@/components/trip/ReceiptModal";
import { PurchaseProgressCard } from "@/components/trip/PurchaseProgressCard";
import { ConfirmPurchaseDialog } from "@/components/trip/ConfirmPurchaseDialog";
import { PurchaseChecklist } from "@/components/trip/PurchaseChecklist";
import {
    Calendar,
    FileDown,
    LogOut,
    Map,
    MoreHorizontal,
    Pencil,
    Plus,
    Share2,
    ShieldAlert,
    Trash2,
    TrendingDown,
    TrendingUp,
} from "lucide-react";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import AddExpenseDialog from '@/components/trip/AddExpenseDialog';
import EditTripDialog from '@/components/trip/EditTripDialog';
import TripAnalytics from '@/components/trip/TripAnalytics';
import { formatDateBR } from '@/lib/dates';
import { matchesPurchaseFilter, summarizePurchases, type PurchaseFilter } from '@/lib/purchaseStatus';
import type { Expense, SettlementAllocation, UserRole } from '@/types';

export default function TripDetails() {
    const { tripId } = useParams();
    const navigate = useNavigate();

    const [isAddExpenseOpen, setIsAddExpenseOpen] = useState(false);
    const [expenseToEdit, setExpenseToEdit] = useState<Expense | undefined>(undefined);
    const [expenseToDelete, setExpenseToDelete] = useState<Expense | null>(null);
    // Guarda só o id (não o objeto Expense inteiro) pra sempre exibir a versão
    // ao vivo de `expenses` — sem isso, remover um participante dentro do modal
    // não refletiria na hora, o modal ficaria mostrando o snapshot de quando foi aberto.
    const [expenseToViewId, setExpenseToViewId] = useState<string | null>(null);
    const [receiptToViewId, setReceiptToViewId] = useState<string | null>(null);
    // Despesa pendente aguardando o passo "Confirmar compra" (valor real + código da reserva).
    const [expenseToConfirmId, setExpenseToConfirmId] = useState<string | null>(null);
    const [isDeleteTripOpen, setIsDeleteTripOpen] = useState(false);
    const [isLeaveTripOpen, setIsLeaveTripOpen] = useState(false);
    const [isEditTripOpen, setIsEditTripOpen] = useState(false);
    const [isExportingExpenses, setIsExportingExpenses] = useState(false);

    const [filterCategory, setFilterCategory] = useState<string>('all');
    const [filterCurrency, setFilterCurrency] = useState<string>('all');
    const [filterPurchase, setFilterPurchase] = useState<PurchaseFilter>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [sortKey, setSortKey] = useState<ExpenseSortKey | null>(null);
    const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 8;

    const [ghostToLink, setGhostToLink] = useState<string | null>(null);
    const [memberToInspect, setMemberToInspect] = useState<string | null>(null);
    const [memberToOwnerize, setMemberToOwnerize] = useState<string | null>(null);

    const { user } = useAuth();
    const { showError, showSuccess } = useToast();
    const { trip, expenses, loading, error } = useTrip(tripId || '');
    const { rates: currentRates } = useExchange();
    const { role, canEdit, isOwner } = useTripRole(trip);
    const { settlements } = useSettlements(tripId || '');
    const balances = useTripBalances(trip?.participants || [], expenses, settlements);
    // Busca única dos perfis, compartilhada com todos os componentes da página
    // (evita 6+ listeners independentes pros mesmos usuários).
    const { profiles, error: profilesError } = useUserProfiles((trip?.participants || []).filter((uid) => !isGhostUid(uid)));
    useEffect(() => {
        if (profilesError) showError(profilesError);
    }, [profilesError, showError]);

    const expenseToView = useMemo(
        () => expenses.find((expense) => expense.id === expenseToViewId) || null,
        [expenses, expenseToViewId]
    );
    const expenseToConfirm = useMemo(
        () => expenses.find((expense) => expense.id === expenseToConfirmId) || null,
        [expenses, expenseToConfirmId]
    );
    const receiptToView = useMemo(
        () => expenses.find((expense) => expense.id === receiptToViewId) || null,
        [expenses, receiptToViewId]
    );

    // Visualizador só vê despesas em que participou; owner/editor vê tudo.
    const visibleExpenses = useMemo(() => {
        if (canEdit) return expenses;
        return expenses.filter(expense => (expense.participants || []).includes(user?.uid || ''));
    }, [expenses, canEdit, user?.uid]);

    const filteredExpenses = useMemo(() => {
        const query = searchQuery.trim().toLowerCase();
        return visibleExpenses.filter(expense => {
            const matchCategory = filterCategory === 'all' || expense.category === filterCategory;
            const matchCurrency = filterCurrency === 'all' || expense.currency === filterCurrency;
            const matchSearch = query === '' || expense.description.toLowerCase().includes(query);
            const matchPurchase = matchesPurchaseFilter(expense, filterPurchase);
            return matchCategory && matchCurrency && matchSearch && matchPurchase;
        });
    }, [visibleExpenses, filterCategory, filterCurrency, filterPurchase, searchQuery]);

    // Resumo e contagens do filtro de status sobre o que o usuário pode ver
    // (visualizador só enxerga despesas em que participa), antes dos demais filtros.
    const purchaseSummary = useMemo(() => summarizePurchases(visibleExpenses), [visibleExpenses]);
    const purchaseCounts = useMemo<Record<PurchaseFilter, number>>(() => ({
        all: purchaseSummary.totalCount,
        pending: purchaseSummary.pendingCount,
        purchased: purchaseSummary.purchasedCount,
    }), [purchaseSummary]);

    const sortedExpenses = useMemo(() => {
        if (!sortKey) return filteredExpenses;
        const sorted = [...filteredExpenses].sort((a, b) => {
            const aValue = a[sortKey];
            const bValue = b[sortKey];
            if (typeof aValue === 'number' && typeof bValue === 'number') return aValue - bValue;
            return String(aValue).localeCompare(String(bValue), 'pt-BR');
        });
        return sortDirection === 'asc' ? sorted : sorted.reverse();
    }, [filteredExpenses, sortKey, sortDirection]);

    const categories = useMemo(() => {
        const set = new Set(expenses.map(e => e.category));
        return Array.from(set).sort();
    }, [expenses]);

    const totalBRLRealizado = useMemo(() => {
        return expenses.reduce((acc, curr) => acc + (Number(curr.amountBRL) || 0), 0);
    }, [expenses]);

    const totalBRLMercado = useMemo(() => {
        return expenses.reduce((acc, curr) => {
            const taxaComercialHoje = currentRates[curr.currency] || 1;
            return acc + (Number(curr.amountOriginal) * taxaComercialHoje);
        }, 0);
    }, [expenses, currentRates]);

    const variacao = totalBRLRealizado > 0 ? ((totalBRLMercado / totalBRLRealizado - 1) * 100) : 0;
    // Viagem com referência em BRL: comparação de cotação não faz sentido.
    const isDomesticBRL = trip?.baseCurrency === 'BRL';

    // Se o usuário aparece em alguma despesa/acerto, sair "de vez" deixaria
    // dívidas/créditos órfãos — nesse caso ele é substituído por um fantasma.
    const hasFinancialFootprint = useMemo(() => {
        if (!user?.uid) return false;
        return expenses.some((exp) => exp.paidBy === user.uid || (exp.participants || []).includes(user.uid))
            || settlements.some((s) => s.from === user.uid || s.to === user.uid);
    }, [expenses, settlements, user?.uid]);

    const totalPages = Math.ceil(sortedExpenses.length / itemsPerPage);
    const paginatedExpenses = sortedExpenses.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

    if (loading) return null;

    if (error) {
        return (
            <div className="max-w-md mx-auto mt-20 text-center space-y-4">
                <div className="w-12 h-12 mx-auto rounded-full bg-destructive/10 flex items-center justify-center">
                    <ShieldAlert className="w-6 h-6 text-destructive" />
                </div>
                <p className="text-foreground font-medium">{error}</p>
                <Button variant="outline" onClick={() => navigate('/')}>Voltar para minhas viagens</Button>
            </div>
        );
    }

    const handleDeleteExpense = async () => {
        if (!expenseToDelete) return;
        try {
            await deleteExpense(expenseToDelete.id);
            setExpenseToDelete(null);
        } catch (err) {
            console.error("Erro ao excluir despesa:", err);
            showError("Não foi possível excluir a despesa. Tente novamente.");
        }
    };

    // Check da lista. Pendente → abre "Confirmar compra" (valor real + código da
    // reserva; confirmar sem mexer em nada também funciona). Comprado → volta pra
    // pendente direto, em 1 toque (desfazer clique errado); valor e referência
    // ficam como estavam.
    const handleTogglePurchased = async (expense: Expense) => {
        if (expense.purchased !== true) {
            setExpenseToConfirmId(expense.id);
            return;
        }
        try {
            await setExpensePurchased(expense.id, false);
            showSuccess(`"${expense.description}" voltou para pendente.`);
        } catch (err) {
            console.error("Erro ao alterar status de compra:", err);
            showError("Não foi possível alterar o status da despesa.");
        }
    };

    const handleConfirmPurchase = async (expense: Expense, patch: ConfirmPurchasePatch): Promise<boolean> => {
        try {
            await confirmExpensePurchase(expense.id, patch);
            showSuccess(`"${expense.description}" marcado como comprado.`);
            return true;
        } catch (err) {
            console.error("Erro ao confirmar compra:", err);
            showError("Não foi possível confirmar a compra. Tente novamente.");
            return false;
        }
    };

    const handleRemoveExpenseParticipant = async (expenseId: string, uid: string) => {
        try {
            await removeExpenseParticipant(expenseId, uid);
            showSuccess("Participante removido da despesa.");
        } catch (err) {
            console.error("Erro ao remover participante da despesa:", err);
            showError("Não foi possível remover o participante.");
        }
    };

    const handleDeleteTrip = async () => {
        if (!tripId) return;
        try {
            await deleteTripCascade(tripId);
            navigate('/');
        } catch (err) {
            console.error("Erro ao excluir viagem:", err);
            showError("Não foi possível excluir a viagem. Tente novamente.");
        }
    };

    const handleLeaveTrip = async () => {
        if (!tripId || !user?.uid) return;
        try {
            if (hasFinancialFootprint) {
                const myName = profiles[user.uid]?.displayName || user.displayName || 'Ex-participante';
                await leaveTripAsGhost(tripId, user.uid, myName);
            } else {
                await removeMember(tripId, user.uid);
            }
            navigate('/');
        } catch (err) {
            console.error("Erro ao sair da viagem:", err);
            showError("Não foi possível sair da viagem. Tente novamente.");
        }
    };

    // Exporta o que o usuário pode ver (buildExpensesExportModel aplica a mesma
    // regra da tela: visualizador só enxerga o que participa), ignorando os
    // filtros/ordenação da tabela — o PDF é o relatório completo.
    const handleExportExpenses = async () => {
        if (!trip || isExportingExpenses) return;
        setIsExportingExpenses(true);
        try {
            const model = buildExpensesExportModel({
                trip,
                expenses,
                settlements,
                balances,
                getName: (uid) => getMemberName(uid, trip, profiles),
                viewerUid: user?.uid ?? null,
                canViewAll: canEdit,
            });
            // jsPDF só é baixado aqui, na hora de exportar — fora do bundle inicial
            const { downloadExpensesPdf } = await import('@/services/expensesPdf');
            await downloadExpensesPdf(model);
        } catch (err) {
            console.error("Erro ao exportar gastos:", err);
            showError("Não foi possível gerar o PDF de gastos.");
        } finally {
            setIsExportingExpenses(false);
        }
    };

    const resetFilters = () => {
        setFilterCategory('all');
        setFilterCurrency('all');
        setFilterPurchase('all');
        setSearchQuery('');
        setCurrentPage(1);
    };

    const handleSort = (key: ExpenseSortKey) => {
        if (sortKey === key) {
            setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
        } else {
            setSortKey(key);
            setSortDirection('asc');
        }
    };

    const copyInviteLink = async (role: 'EDITOR' | 'VIEWER') => {
        if (!tripId || !user?.uid) return;
        try {
            const inviteId = await createInvite(tripId, role, user.uid);
            const url = `${window.location.origin}/join/${inviteId}`;
            await navigator.clipboard.writeText(url);
            showSuccess(`Link de convite para ${role === 'EDITOR' ? 'editor' : 'visualizador'} copiado!`);
        } catch (error) {
            console.error("Erro ao criar convite:", error);
            showError("Não foi possível gerar o link de convite.");
        }
    };

    const handleChangeRole = async (uid: string, newRole: Exclude<UserRole, 'OWNER'>) => {
        if (!tripId) return;
        try {
            await changeMemberRole(tripId, uid, newRole);
        } catch (err) {
            console.error("Erro ao trocar papel do membro:", err);
            showError("Não foi possível trocar o papel do membro.");
        }
    };

    const handleTransferOwnership = async () => {
        if (!tripId || !user || !memberToOwnerize) return;
        try {
            await transferOwnership(tripId, user.uid, memberToOwnerize);
            showSuccess("Novo dono definido.");
        } catch (err) {
            console.error("Erro ao transferir dono da viagem:", err);
            showError("Não foi possível transferir a posse da viagem.");
        } finally {
            setMemberToOwnerize(null);
        }
    };

    const handleRemoveMember = async (uid: string) => {
        if (!tripId) return;
        try {
            await removeMember(tripId, uid);
        } catch (err) {
            console.error("Erro ao remover membro:", err);
            showError("Não foi possível remover o membro.");
        }
    };

    const handleAddGhost = async (name: string) => {
        if (!tripId) return;
        try {
            await addGhostMember(tripId, name);
        } catch (err) {
            console.error("Erro ao adicionar convidado:", err);
            showError("Não foi possível adicionar o convidado.");
        }
    };

    const handleRenameGhost = async (ghostUid: string, name: string) => {
        if (!tripId) return;
        try {
            await renameGhostMember(tripId, ghostUid, name);
        } catch (err) {
            console.error("Erro ao renomear convidado:", err);
            showError("Não foi possível renomear o convidado.");
        }
    };

    const handleLinkGhost = async (ghostUid: string, realUid: string) => {
        if (!tripId) return;
        try {
            await linkGhostToUser(tripId, ghostUid, realUid);
            setGhostToLink(null);
        } catch (err) {
            console.error("Erro ao vincular convidado:", err);
            showError("Não foi possível vincular o convidado.");
        }
    };

    const handleSettle = async (from: string, to: string, amount: number, allocations: SettlementAllocation[]) => {
        if (!tripId) return;
        try {
            await createSettlement(tripId, from, to, amount, allocations);
        } catch (err) {
            console.error("Erro ao registrar pagamento:", err);
            showError("Não foi possível registrar o pagamento.");
        }
    };

    // "Marcar como pago" no modal de participantes da despesa: cobre a cota
    // inteira daquela pessoa nessa despesa específica, sem recalcular a
    // divisão (diferente de remover participante).
    const handleMarkExpenseAsPaid = async (expenseId: string, uid: string, amount: number) => {
        if (!tripId || !expenseToView) return;
        try {
            await createSettlement(tripId, uid, expenseToView.paidBy, amount, [{ expenseId, uid, amount }]);
        } catch (err) {
            console.error("Erro ao marcar despesa como paga:", err);
            showError("Não foi possível marcar como pago.");
        }
    };

    // Desfaz "marcar como pago" (clique errado) — apaga ou reduz o(s) acerto(s)
    // que cobriam essa cota, sem mexer em nenhum outro item pago.
    const handleUndoExpensePayment = async (expenseId: string, uid: string) => {
        try {
            await undoExpensePayment(expenseId, uid, settlements);
        } catch (err) {
            console.error("Erro ao desfazer pagamento:", err);
            showError("Não foi possível desfazer o pagamento.");
        }
    };

    const handleDeleteSettlement = async (settlementId: string) => {
        try {
            await deleteSettlement(settlementId);
        } catch (err) {
            console.error("Erro ao excluir acerto:", err);
            showError("Não foi possível excluir o acerto.");
        }
    };

    return (
        <div className="w-full pb-16 space-y-7">
            <div className="flex items-center justify-between">
                <nav className="flex items-center gap-2 text-sm text-muted-foreground">
                    <button onClick={() => navigate('/')} className="hover:text-primary transition-colors">Minhas viagens</button>
                    <span className="opacity-40">/</span>
                    <span className="text-foreground font-medium">{trip?.name}</span>
                </nav>

                {role && (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button aria-label="Gerenciar viagem" className="p-2 text-muted-foreground hover:text-foreground hover:bg-muted rounded-full transition-colors outline-none">
                                <MoreHorizontal className="w-5 h-5" />
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                            <DropdownMenuLabel>Gerenciar viagem</DropdownMenuLabel>
                            {canEdit && (
                                <>
                                    <DropdownMenuItem onClick={() => setIsEditTripOpen(true)}>
                                        <Pencil className="w-4 h-4 mr-2 text-primary" /> Editar viagem
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => copyInviteLink('EDITOR')}>
                                        <Share2 className="w-4 h-4 mr-2 text-primary" /> Convidar editor
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => copyInviteLink('VIEWER')}>
                                        <Share2 className="w-4 h-4 mr-2 text-chart-2" /> Convidar visualizador
                                    </DropdownMenuItem>
                                </>
                            )}
                            {isOwner && (
                                <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem variant="destructive" onClick={() => setIsDeleteTripOpen(true)}>
                                        <Trash2 className="w-4 h-4 mr-2" /> Excluir viagem
                                    </DropdownMenuItem>
                                </>
                            )}
                            {!isOwner && (
                                <>
                                    {canEdit && <DropdownMenuSeparator />}
                                    <DropdownMenuItem variant="destructive" onClick={() => setIsLeaveTripOpen(true)}>
                                        <LogOut className="w-4 h-4 mr-2" /> Sair da viagem
                                    </DropdownMenuItem>
                                </>
                            )}
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </div>

            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-border pb-7">
                <div className="space-y-3">
                    <div className="flex items-center gap-3">
                        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{trip?.name}</h1>
                        <Button
                            variant="outline"
                            onClick={() => navigate(`/trip/${tripId}/itinerary`)}
                            className="h-8 px-4 rounded-full border-primary/30 text-primary hover:bg-primary hover:text-primary-foreground"
                        >
                            <Map className="w-3.5 h-3.5 mr-1.5" /> Roteiro
                        </Button>
                    </div>
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Calendar className="w-4 h-4" />
                        {formatDateBR(trip?.startDate)} — {formatDateBR(trip?.endDate)}
                    </div>
                </div>
                <div className="flex items-center gap-3">
                    <Button
                        variant="outline"
                        onClick={handleExportExpenses}
                        disabled={isExportingExpenses || expenses.length === 0}
                        className="h-10 px-5 rounded-xl"
                    >
                        <FileDown className="w-4 h-4 mr-2" /> {isExportingExpenses ? 'Gerando...' : 'Exportar gastos'}
                    </Button>
                    {canEdit && (
                        <Button
                            onClick={() => { setExpenseToEdit(undefined); setIsAddExpenseOpen(true); }}
                            className="h-10 px-6 rounded-xl shadow-sm"
                        >
                            <Plus className="w-4 h-4 mr-2" /> Nova despesa
                        </Button>
                    )}
                </div>
            </div>

            {trip && (
                <TripMembers
                    trip={trip}
                    profiles={profiles}
                    canEdit={canEdit}
                    isOwner={isOwner}
                    onChangeRole={handleChangeRole}
                    onRemoveMember={handleRemoveMember}
                    onAddGhost={handleAddGhost}
                    onLinkGhost={setGhostToLink}
                    onRenameGhost={handleRenameGhost}
                    onTransferOwnership={setMemberToOwnerize}
                />
            )}

            <PurchaseProgressCard summary={purchaseSummary} />

            <PurchaseChecklist expenses={visibleExpenses} canEdit={canEdit} onTogglePurchased={handleTogglePurchased} />

            <div className={cn("grid grid-cols-1 gap-4", !isDomesticBRL && "sm:grid-cols-3")}>
                <StatCard
                    label="Total previsto"
                    value={new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totalBRLRealizado)}
                    hint="Comprado + pendente"
                    accent="primary"
                />
                {!isDomesticBRL && (
                    <>
                        <StatCard
                            label="Cotação comercial"
                            value={new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totalBRLMercado)}
                            hint="Câmbio atualizado agora"
                            pulse
                            className="bg-muted/40"
                        />
                        <StatCard
                            label="Eficiência cambial"
                            value={totalBRLRealizado > 0 ? `${variacao > 0 ? '+' : ''}${variacao.toFixed(2)}%` : '0,00%'}
                            hint="vs. câmbio comercial"
                            valueClassName={totalBRLRealizado > 0 ? (variacao > 0 ? 'text-destructive' : 'text-chart-2') : 'text-muted-foreground'}
                            icon={totalBRLRealizado > 0 ? (variacao > 0 ? TrendingUp : TrendingDown) : undefined}
                        />
                    </>
                )}
            </div>

            <TripAnalytics expenses={expenses} />

            {trip && (
                <BalancesSummary
                    trip={trip}
                    profiles={profiles}
                    balances={balances}
                    currentUserUid={user?.uid || ''}
                    canViewAll={canEdit}
                    onSelectMember={setMemberToInspect}
                />
            )}

            <ExpenseFilters
                categories={categories}
                filterCategory={filterCategory}
                filterCurrency={filterCurrency}
                filterPurchase={filterPurchase}
                searchQuery={searchQuery}
                purchaseCounts={purchaseCounts}
                onCategoryChange={(v) => { setFilterCategory(v); setCurrentPage(1); }}
                onCurrencyChange={(v) => { setFilterCurrency(v); setCurrentPage(1); }}
                onPurchaseChange={(v) => { setFilterPurchase(v); setCurrentPage(1); }}
                onSearchChange={(v) => { setSearchQuery(v); setCurrentPage(1); }}
                onReset={resetFilters}
            />

            {trip && (
                <ExpenseTable
                    trip={trip}
                    profiles={profiles}
                    expenses={paginatedExpenses}
                    totalCount={sortedExpenses.length}
                    canEdit={canEdit}
                    currentPage={currentPage}
                    totalPages={totalPages}
                    currentRates={currentRates}
                    isDomesticBRL={isDomesticBRL}
                    sortKey={sortKey}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                    onPageChange={setCurrentPage}
                    onEdit={(expense) => { setExpenseToEdit(expense); setIsAddExpenseOpen(true); }}
                    onDelete={setExpenseToDelete}
                    onViewParticipants={(expense) => setExpenseToViewId(expense.id)}
                    onViewReceipt={(expense) => setReceiptToViewId(expense.id)}
                    onTogglePurchased={handleTogglePurchased}
                />
            )}

            <ConfirmPurchaseDialog
                open={!!expenseToConfirmId}
                onOpenChange={(open) => { if (!open) setExpenseToConfirmId(null); }}
                expense={expenseToConfirm}
                marketRate={expenseToConfirm ? currentRates[expenseToConfirm.currency] : undefined}
                onConfirm={handleConfirmPurchase}
            />

            <ReceiptModal
                open={!!receiptToViewId}
                onOpenChange={() => setReceiptToViewId(null)}
                expense={receiptToView}
            />

            {trip && (
                <ExpenseParticipantsModal
                    open={!!expenseToViewId}
                    onOpenChange={() => setExpenseToViewId(null)}
                    trip={trip}
                    profiles={profiles}
                    expense={expenseToView}
                    settlements={settlements}
                    canEdit={canEdit}
                    onRemoveParticipant={(uid) => handleRemoveExpenseParticipant(expenseToView!.id, uid)}
                    onMarkAsPaid={(uid, amount) => handleMarkExpenseAsPaid(expenseToView!.id, uid, amount)}
                    onUndoPayment={(uid) => handleUndoExpensePayment(expenseToView!.id, uid)}
                />
            )}

            {trip && (
                <AddExpenseDialog
                    open={isAddExpenseOpen}
                    onOpenChange={setIsAddExpenseOpen}
                    trip={trip}
                    profiles={profiles}
                    rates={currentRates}
                    expenseToEdit={expenseToEdit}
                />
            )}

            {trip && (
                <EditTripDialog
                    open={isEditTripOpen}
                    onOpenChange={setIsEditTripOpen}
                    trip={trip}
                />
            )}

            {trip && (
                <LinkGhostModal
                    open={!!ghostToLink}
                    onOpenChange={() => setGhostToLink(null)}
                    trip={trip}
                    profiles={profiles}
                    ghostUid={ghostToLink}
                    onConfirm={handleLinkGhost}
                />
            )}

            {trip && (
                <MemberDebtModal
                    open={!!memberToInspect}
                    onOpenChange={() => setMemberToInspect(null)}
                    trip={trip}
                    profiles={profiles}
                    memberUid={memberToInspect}
                    expenses={expenses}
                    settlements={settlements}
                    onSettle={handleSettle}
                    onDeleteSettlement={handleDeleteSettlement}
                    canEdit={canEdit}
                />
            )}

            <AlertDialog open={!!memberToOwnerize} onOpenChange={() => setMemberToOwnerize(null)}>
                <AlertDialogContent className="rounded-3xl max-w-[360px] p-8">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-foreground text-center">Transferir a posse da viagem?</AlertDialogTitle>
                        <AlertDialogDescription className="text-center">
                            {trip && memberToOwnerize && (
                                <>{getMemberName(memberToOwnerize, trip, profiles)} vira o novo dono. Você continua com acesso total, como editor.</>
                            )}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className="flex-1 rounded-xl h-10">Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={handleTransferOwnership} className="flex-1 rounded-xl h-10">Transferir</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={!!expenseToDelete} onOpenChange={() => setExpenseToDelete(null)}>
                <AlertDialogContent className="rounded-3xl max-w-[360px] p-8">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-foreground text-center">Remover despesa?</AlertDialogTitle>
                        <AlertDialogDescription className="text-center">
                            Essa ação é permanente e não pode ser desfeita.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="flex gap-3 mt-6">
                        <AlertDialogCancel className="flex-1 rounded-xl h-10">Cancelar</AlertDialogCancel>
                        <AlertDialogAction variant="destructive" onClick={handleDeleteExpense} className="flex-1 rounded-xl h-10">Remover</AlertDialogAction>
                    </div>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={isDeleteTripOpen} onOpenChange={setIsDeleteTripOpen}>
                <AlertDialogContent className="rounded-3xl max-w-[420px] border-destructive/30">
                    <AlertDialogHeader>
                        <ShieldAlert className="w-12 h-12 text-destructive mb-2 mx-auto" />
                        <AlertDialogTitle className="text-foreground text-center">Excluir viagem?</AlertDialogTitle>
                        <AlertDialogDescription className="text-center">
                            Todos os dados e o roteiro desta viagem serão apagados permanentemente.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-3 mt-4">
                        <AlertDialogCancel className="rounded-xl h-11 flex-1">Cancelar</AlertDialogCancel>
                        <AlertDialogAction variant="destructive" onClick={handleDeleteTrip} className="rounded-xl h-11 flex-1">Excluir viagem</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={isLeaveTripOpen} onOpenChange={setIsLeaveTripOpen}>
                <AlertDialogContent className="rounded-3xl max-w-[420px] border-destructive/30">
                    <AlertDialogHeader>
                        <LogOut className="w-12 h-12 text-destructive mb-2 mx-auto" />
                        <AlertDialogTitle className="text-foreground text-center">Sair da viagem?</AlertDialogTitle>
                        <AlertDialogDescription className="text-center">
                            {hasFinancialFootprint
                                ? "Você deixará de ter acesso a esta viagem. Como você tem despesas ou acertos registrados, seu nome será mantido como convidado (sem login) para preservar dívidas e saldos. Para voltar, será preciso um novo convite."
                                : "Você deixará de ter acesso a esta viagem. Para voltar, será preciso um novo convite."}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-3 mt-4">
                        <AlertDialogCancel className="rounded-xl h-11 flex-1">Cancelar</AlertDialogCancel>
                        <AlertDialogAction variant="destructive" onClick={handleLeaveTrip} className="rounded-xl h-11 flex-1">Sair da viagem</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
