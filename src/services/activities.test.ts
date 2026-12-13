import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockGetDocs, mockUpdateDoc, mockBatchDelete, mockBatchUpdate, mockBatchSet, mockBatchCommit } = vi.hoisted(() => ({
    mockGetDocs: vi.fn(),
    mockUpdateDoc: vi.fn(),
    mockBatchDelete: vi.fn(),
    mockBatchUpdate: vi.fn(),
    mockBatchSet: vi.fn(),
    mockBatchCommit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/config/firebase', () => ({ db: {} }));

vi.mock('firebase/firestore', () => ({
    // doc(collectionRef) com 1 arg = id novo gerado pelo Firestore
    doc: vi.fn((...args: unknown[]) => args.length === 1
        ? { __ref: true, id: 'novo' }
        : { __ref: true, collectionName: args[1] as string, id: args[2] as string }),
    collection: vi.fn((_db, name: string) => ({ __collection: true, name })),
    query: vi.fn((...args: unknown[]) => args),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    getDocs: mockGetDocs,
    writeBatch: vi.fn(() => ({ delete: mockBatchDelete, update: mockBatchUpdate, set: mockBatchSet, commit: mockBatchCommit })),
    addDoc: vi.fn(),
    updateDoc: mockUpdateDoc,
    deleteDoc: vi.fn(),
    serverTimestamp: vi.fn(() => 'TS'),
}));

import { deleteAllActivities, rescheduleActivity, transferDayActivities } from './activities';

function fakeSnap(count: number) {
    return {
        docs: Array.from({ length: count }, (_, i) => ({ ref: { __ref: true, id: `act${i}` } })),
    };
}

beforeEach(() => {
    mockGetDocs.mockReset();
    mockBatchDelete.mockClear();
    mockUpdateDoc.mockClear();
    mockBatchUpdate.mockClear();
    mockBatchSet.mockClear();
    mockBatchCommit.mockClear();
});

describe('rescheduleActivity', () => {
    it('atualiza só dateId e time, sem tocar em local/coordenadas', async () => {
        await rescheduleActivity('act1', { dateId: '2026-05-22', time: '15:30' });

        expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
        expect(mockUpdateDoc).toHaveBeenCalledWith(expect.objectContaining({ id: 'act1' }), { dateId: '2026-05-22', time: '15:30' });
    });
});

describe('transferDayActivities', () => {
    it('atualiza só o dateId das movidas/empurradas e cria as cópias como não concluídas', async () => {
        await transferDayActivities({
            ok: true,
            pushedDays: 1,
            mergedIntoLastDay: false,
            relocations: [{ id: 'b', dateId: '2026-05-26' }, { id: 'a', dateId: '2026-05-25' }],
            copies: [{ tripId: 't1', dateId: '2026-05-25', time: '09:00', location: 'X', description: '' }],
        });

        expect(mockBatchUpdate).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 'b' }), { dateId: '2026-05-26' });
        expect(mockBatchUpdate).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 'a' }), { dateId: '2026-05-25' });
        expect(mockBatchSet).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'novo' }),
            { tripId: 't1', dateId: '2026-05-25', time: '09:00', location: 'X', description: '', completed: false, createdAt: 'TS' }
        );
        expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    });

    it('divide em lotes de até 500 operações', async () => {
        await transferDayActivities({
            ok: true,
            pushedDays: 0,
            mergedIntoLastDay: false,
            relocations: Array.from({ length: 600 }, (_, i) => ({ id: `act${i}`, dateId: '2026-05-25' })),
            copies: [],
        });

        expect(mockBatchUpdate).toHaveBeenCalledTimes(600);
        expect(mockBatchCommit).toHaveBeenCalledTimes(2);
    });
});

describe('deleteAllActivities', () => {
    it('não faz nenhum commit se não há atividades', async () => {
        mockGetDocs.mockResolvedValueOnce(fakeSnap(0));

        await deleteAllActivities('trip1');

        expect(mockBatchCommit).not.toHaveBeenCalled();
        expect(mockBatchDelete).not.toHaveBeenCalled();
    });

    it('apaga tudo num único lote quando cabe no limite', async () => {
        mockGetDocs.mockResolvedValueOnce(fakeSnap(3));

        await deleteAllActivities('trip1');

        expect(mockBatchDelete).toHaveBeenCalledTimes(3);
        expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    });

    it('divide em lotes de até 500 quando passa do limite', async () => {
        mockGetDocs.mockResolvedValueOnce(fakeSnap(600));

        await deleteAllActivities('trip1');

        expect(mockBatchDelete).toHaveBeenCalledTimes(600);
        expect(mockBatchCommit).toHaveBeenCalledTimes(2);
    });
});
