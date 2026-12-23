// src/services/expenses.ts
import { db } from '@/config/firebase';
import { arrayRemove, collection, deleteField, doc, getDocs, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import type { ExpenseReceipt } from '@/types';

// Teto de anexos por despesa. Espelha `receiptCount <= 6` em firestore.rules —
// mudar um exige mudar o outro.
export const MAX_RECEIPTS = 6;

export interface NewReceipt {
    data: string;
    name?: string;
}

export interface ReceiptChanges {
    add: NewReceipt[];
    // ids de docs de expenses/{id}/receipts a apagar
    removeIds: string[];
    // quantos anexos a despesa fica tendo na subcoleção depois destas mudanças
    finalCount: number;
}

function receiptDocData(tripId: string, receipt: NewReceipt, addedAt: number) {
    return {
        tripId,
        data: receipt.data,
        addedAt,
        ...(receipt.name ? { name: receipt.name } : {}),
    };
}

export interface ExpensePayload {
    tripId: string;
    description: string;
    category: string;
    amountOriginal: number;
    currency: string;
    exchangeRateUsed: number;
    baseRateAtTime: number;
    spreadApplied: number;
    amountBRL: number;
    paidBy: string;
    participants: string[];
    date: string;
    // Ausente = pendente (orçamento). Sempre mandado explícito na edição
    // (true/false) pra não depender de o campo já existir no doc.
    purchased?: boolean;
    // Mesma convenção do comprovante: ausente = não mexe (update) / sem
    // referência (create); `null` só faz sentido em update e remove a que existia.
    bookingRef?: string | null;
    // Só pro comprovante ÚNICO legado (campo anterior aos vários anexos): `null`
    // em update remove o que já existia; ausente = não mexe. Anexos novos não
    // passam por aqui — vão em `receipts` (subcoleção), ver createExpense/updateExpense.
    receiptBase64?: string | null;
}

// Despesa + anexos num único batch (atômico): o contador `receiptCount` nunca
// fica diferente do que foi gravado. O id da despesa é gerado antes (doc() sem
// id) pra os anexos poderem apontar pra subcoleção dela no mesmo commit.
export async function createExpense(payload: ExpensePayload, receipts: NewReceipt[] = []) {
    const expenseRef = doc(collection(db, 'expenses'));
    const batch = writeBatch(db);
    batch.set(expenseRef, {
        ...payload,
        ...(receipts.length > 0 ? { receiptCount: receipts.length } : {}),
        createdAt: serverTimestamp(),
    });
    const now = Date.now();
    receipts.forEach((receipt, i) => {
        batch.set(doc(collection(expenseRef, 'receipts')), receiptDocData(payload.tripId, receipt, now + i));
    });
    await batch.commit();
}

// `receipts` ausente = não mexe nos anexos (nem no contador).
export async function updateExpense(expenseId: string, payload: ExpensePayload, receipts?: ReceiptChanges) {
    const { receiptBase64, bookingRef, ...rest } = payload;
    const expenseRef = doc(db, 'expenses', expenseId);
    const batch = writeBatch(db);
    batch.update(expenseRef, {
        ...rest,
        ...(bookingRef === null ? { bookingRef: deleteField() } : bookingRef !== undefined ? { bookingRef } : {}),
        ...(receiptBase64 === null ? { receiptBase64: deleteField() } : receiptBase64 !== undefined ? { receiptBase64 } : {}),
        ...(receipts ? { receiptCount: receipts.finalCount } : {}),
        updatedAt: serverTimestamp(),
    });
    if (receipts) {
        const now = Date.now();
        receipts.removeIds.forEach((id) => batch.delete(doc(expenseRef, 'receipts', id)));
        receipts.add.forEach((receipt, i) => {
            batch.set(doc(collection(expenseRef, 'receipts')), receiptDocData(payload.tripId, receipt, now + i));
        });
    }
    await batch.commit();
}

// Leitura única (getDocs, sem listener) — só roda quando alguém abre o
// comprovante ou edita a despesa, nunca na lista (ver docs/FIREBASE.md).
export async function fetchExpenseReceipts(expenseId: string): Promise<ExpenseReceipt[]> {
    const snap = await getDocs(collection(db, 'expenses', expenseId, 'receipts'));
    return snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ExpenseReceipt, 'id'>) }))
        .sort((a, b) => a.addedAt - b.addedAt);
}

// Alterna só o status de compra (check da lista), sem tocar em valor/divisão.
export async function setExpensePurchased(expenseId: string, purchased: boolean) {
    await updateDoc(doc(db, 'expenses', expenseId), {
        purchased,
        updatedAt: serverTimestamp(),
    });
}

export interface ConfirmPurchasePatch {
    // Só presentes quando o valor real mudou (ver buildPurchaseValueUpdate).
    amountOriginal?: number;
    amountBRL?: number;
    exchangeRateUsed?: number;
    baseRateAtTime?: number;
    spreadApplied?: number;
    // string = grava, null = remove a que existia, undefined = não mexe.
    bookingRef?: string | null;
}

// "Confirmar compra": marca como comprado, opcionalmente atualizando o valor
// real e o código/link da reserva, numa única escrita.
export async function confirmExpensePurchase(expenseId: string, patch: ConfirmPurchasePatch) {
    const { bookingRef, ...values } = patch;
    // Firestore rejeita campo com valor undefined — só entram as chaves definidas.
    const definedValues = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined));
    await updateDoc(doc(db, 'expenses', expenseId), {
        ...definedValues,
        ...(bookingRef === null ? { bookingRef: deleteField() } : bookingRef !== undefined ? { bookingRef } : {}),
        purchased: true,
        updatedAt: serverTimestamp(),
    });
}

// Firestore não apaga subcoleção junto com o doc-pai: os anexos são listados e
// removidos no mesmo batch da despesa (sempre consulta, sem confiar em
// `receiptCount`, pra não deixar anexo órfão se o contador estiver defasado).
export async function deleteExpense(expenseId: string) {
    const expenseRef = doc(db, 'expenses', expenseId);
    const receiptsSnap = await getDocs(collection(expenseRef, 'receipts'));
    const batch = writeBatch(db);
    receiptsSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(expenseRef);
    await batch.commit();
}

// Corrige divisão de despesas antigas quando um participante sai da viagem
// via remoção direta (não via "sair da viagem", que já vira ghost em tudo) —
// o total (amountBRL) não muda, só divide entre quem sobrou.
export async function removeExpenseParticipant(expenseId: string, uid: string) {
    await updateDoc(doc(db, 'expenses', expenseId), {
        participants: arrayRemove(uid),
        updatedAt: serverTimestamp(),
    });
}
