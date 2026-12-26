import { describe, expect, it } from 'vitest';
import {
  clearAllMarkazDrafts,
  deleteMarkazDraft,
  listMarkazDrafts,
  loadMarkazDraft,
  saveMarkazDraft,
  type MarkazDraftStorageBackend,
  type MarkazLocalDraft,
} from '../../utils/markazDraftStore';

function createMemoryBackend(): MarkazDraftStorageBackend & {
  store: Map<string, unknown>;
} {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(batchId: string) {
      const val = store.get(batchId);
      return val !== undefined ? structuredClone(val) : null;
    },
    async getAll() {
      return Array.from(store.values()).map((v) => structuredClone(v));
    },
    async put(record: MarkazLocalDraft) {
      store.set(record.batchId, structuredClone(record));
    },
    async delete(batchId: string) {
      store.delete(batchId);
    },
  };
}

function makeDraft(overrides: Partial<MarkazLocalDraft> = {}): MarkazLocalDraft {
  const id = overrides.batchId ?? 'mkz_batch_1';
  return {
    batchId: id,
    ownerId: overrides.ownerId ?? 'owner_a',
    markazCode: '1001',
    markazName: 'দারুল উলূম মাদরাসা',
    selectedZone: 'নরসিংদী সদর',
    division: 'p10_b1',
    marhala: 'দশ পারা',
    paraGroup: '1-10',
    examTitle: '২৪তম কেন্দ্রীয় পরীক্ষা',
    createdAtIso: '2026-12-26T08:00:00.000Z',
    updatedAtIso: '2026-12-26T08:05:00.000Z',
    papers: [
      {
        index: 0,
        docId: `${id}_doc_0`,
        paper: {
          examTitle: '২৪তম কেন্দ্রীয় পরীক্ষা',
          marhala: 'দশ পারা',
          paraGroup: '১-১০',
          markaz: 'নরসিংদী সদর',
          madrasa: '1001',
          madrasaName: 'দারুল উলূম মাদরাসা',
          quranQuestions: [
            { id: 1, surah: '2', ayat: '1-5', page: '3', text: 'الم ... هدى للمتقين' },
          ],
          tajweedQuestionIds: ['t1'],
          duaMasalaQuestionIds: ['m1'],
          tajweedSnapshot: [],
          duaMasalaSnapshot: [],
        },
        generated: {
          setIndex: 0,
          selected: {} as never,
          audit: {
            status: 'green',
            attempts: 1,
            hardErrors: [],
            softWarnings: [],
            distinctRegions: 3,
            maxGlobalReuse: 0,
            chosenMutashabihatIds: [],
            chosenCanonicalGroupIds: [],
          },
          seedUsed: 42,
          usageRef: { rangeKeys: ['2:1-5'], mutashabihatIds: [] },
        },
      },
    ],
    committedDocIds: [],
    reviewedDocIds: [],
    approvedToSave: false,
    ...overrides,
  };
}

describe('markazDraftStore (Browser-Only IndexedDB Auto-Drafts)', () => {
  it('saves and loads a draft preserving papers, edits, committedDocIds, and reviewedDocIds', async () => {
    const backend = createMemoryBackend();
    const draft = makeDraft({
      batchId: 'mkz_roundtrip',
      committedDocIds: ['mkz_roundtrip_doc_0'],
      reviewedDocIds: ['mkz_roundtrip_doc_0', 'mkz_roundtrip_doc_0'], // deduped on save
      approvedToSave: true,
    });

    const res = await saveMarkazDraft(draft, { backend });
    expect(res.saved).toBe(true);
    expect(res.error).toBeUndefined();

    const loaded = await loadMarkazDraft('owner_a', 'mkz_roundtrip', { backend });
    expect(loaded).not.toBeNull();
    expect(loaded!.markazName).toBe('দারুল উলূম মাদরাসা');
    expect(loaded!.papers[0].paper.quranQuestions[0].text).toBe('الم ... هدى للمتقين');
    expect(loaded!.committedDocIds).toEqual(['mkz_roundtrip_doc_0']);
    expect(loaded!.reviewedDocIds).toEqual(['mkz_roundtrip_doc_0']);
    expect(loaded!.approvedToSave).toBe(true);
  });

  it('sorts listMarkazDrafts descending, ignores corrupted records, and isolates strictly by ownerId', async () => {
    const backend = createMemoryBackend();
    await saveMarkazDraft(
      makeDraft({ batchId: 'a_old', ownerId: 'owner_a', updatedAtIso: '2026-12-26T08:00:00.000Z' }),
      { backend }
    );
    await saveMarkazDraft(
      makeDraft({ batchId: 'a_new', ownerId: 'owner_a', updatedAtIso: '2026-12-26T10:00:00.000Z' }),
      { backend }
    );
    await saveMarkazDraft(
      makeDraft({ batchId: 'a_mid', ownerId: 'owner_a', updatedAtIso: '2026-12-26T09:00:00.000Z' }),
      { backend }
    );
    await saveMarkazDraft(
      makeDraft({ batchId: 'b_secret', ownerId: 'owner_b', updatedAtIso: '2026-12-26T11:00:00.000Z' }),
      { backend }
    );
    // Inject corrupted records
    backend.store.set('corrupt_1', { broken: true });
    backend.store.set('corrupt_2', null);

    const listA = await listMarkazDrafts('owner_a', { backend });
    expect(listA.map((d) => d.batchId)).toEqual(['a_new', 'a_mid', 'a_old']);

    const listB = await listMarkazDrafts('owner_b', { backend });
    expect(listB.map((d) => d.batchId)).toEqual(['b_secret']);

    // Cross-owner load must return null
    expect(await loadMarkazDraft('owner_a', 'b_secret', { backend })).toBeNull();
    expect(await loadMarkazDraft('owner_b', 'a_new', { backend })).toBeNull();
  });

  it('prunes oldest drafts beyond max 10 per ownerId without touching other owners', async () => {
    const backend = createMemoryBackend();
    await saveMarkazDraft(
      makeDraft({ batchId: 'other_owner_1', ownerId: 'owner_b', updatedAtIso: '2026-12-20T00:00:00.000Z' }),
      { backend }
    );

    for (let i = 1; i <= 12; i++) {
      const hh = String(i).padStart(2, '0');
      const res = await saveMarkazDraft(
        makeDraft({
          batchId: `mkz_${i}`,
          ownerId: 'owner_a',
          updatedAtIso: `2026-12-26T${hh}:00:00.000Z`,
        }),
        { backend }
      );
      expect(res.saved).toBe(true);
    }

    const listA = await listMarkazDrafts('owner_a', { backend });
    expect(listA.length).toBe(10);
    expect(listA[0].batchId).toBe('mkz_12');
    expect(listA[9].batchId).toBe('mkz_3');
    expect(listA.some((d) => d.batchId === 'mkz_1' || d.batchId === 'mkz_2')).toBe(false);

    // Other owner's older draft must remain untouched
    expect(await loadMarkazDraft('owner_b', 'other_owner_1', { backend })).not.toBeNull();
  });

  it('deletes a single draft cleanly on full save, supports clearAllMarkazDrafts, and surfaces storage errors', async () => {
    const backend = createMemoryBackend();
    await saveMarkazDraft(makeDraft({ batchId: 'd1', ownerId: 'owner_a' }), { backend });
    await saveMarkazDraft(makeDraft({ batchId: 'd2', ownerId: 'owner_a' }), { backend });
    await saveMarkazDraft(makeDraft({ batchId: 'b1', ownerId: 'owner_b' }), { backend });

    const delRes = await deleteMarkazDraft('d1', { backend });
    expect(delRes.deleted).toBe(true);
    expect((await listMarkazDrafts('owner_a', { backend })).map((d) => d.batchId)).toEqual(['d2']);

    const clrRes = await clearAllMarkazDrafts('owner_a', { backend });
    expect(clrRes.deletedCount).toBe(1);
    expect(await listMarkazDrafts('owner_a', { backend })).toEqual([]);
    expect((await listMarkazDrafts('owner_b', { backend })).map((d) => d.batchId)).toEqual(['b1']);

    // Simulate quota exceeded error
    const failingBackend: MarkazDraftStorageBackend = {
      async get() {
        throw new Error('QuotaExceededError: Storage full');
      },
      async getAll() {
        throw new Error('QuotaExceededError: Storage full');
      },
      async put() {
        throw new Error('QuotaExceededError: Storage full');
      },
      async delete() {
        throw new Error('QuotaExceededError: Storage full');
      },
    };
    const failSave = await saveMarkazDraft(makeDraft({ batchId: 'fail_1' }), {
      backend: failingBackend,
    });
    expect(failSave.saved).toBe(false);
    expect(failSave.error).toContain('পূর্ণ');
  });
});
