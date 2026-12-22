import { describe, expect, it } from 'vitest';

// Replica of sync.ts:526-532 (reconcileVaultMeta's newer-remote check).
// readLocalVaultMeta returns the raw parsed meta (no Date.now()
// normalization, unlike VaultServiceImpl.loadMeta), so the comparison
// coerces with Number(x) || 0.
function remoteLooksNewer(remoteUpdatedAt: unknown, localUpdatedAt: unknown): boolean {
  const remoteUpdated = Number(remoteUpdatedAt) || 0;
  const localUpdated = Number(localUpdatedAt) || 0;
  return remoteUpdated > localUpdated;
}

describe('sync vault-meta updatedAt comparison (readLocalVaultMeta semantics)', () => {
  it('garbage local timestamp coerces to 0: any remote looks newer (safe: warn + keep local)', () => {
    expect(remoteLooksNewer(1_700_000_000_000, 'garbage')).toBe(true);
    expect(remoteLooksNewer(1, 'garbage')).toBe(true);
    expect(remoteLooksNewer(0, 'garbage')).toBe(false); // 0 > 0 is false
  });

  it('garbage remote timestamp coerces to 0: never looks newer (safe: no swap)', () => {
    expect(remoteLooksNewer('garbage', 1_700_000_000_000)).toBe(false);
    expect(remoteLooksNewer('garbage', 0)).toBe(false);
  });

  it('numeric boundaries: -1, 0, +1 around equality', () => {
    expect(remoteLooksNewer(1000, 999)).toBe(true);
    expect(remoteLooksNewer(1000, 1000)).toBe(false); // equal: not newer
    expect(remoteLooksNewer(1000, 1001)).toBe(false);
    expect(remoteLooksNewer(-1, 0)).toBe(false);
    expect(remoteLooksNewer(0, -1)).toBe(true); // 0 > -1: negative local counts as older
    expect(remoteLooksNewer(-5, -1)).toBe(false);
  });

  it('null/undefined timestamps coerce to 0', () => {
    expect(remoteLooksNewer(null, undefined)).toBe(false);
    expect(remoteLooksNewer(1, null)).toBe(true);
    expect(remoteLooksNewer(null, 1)).toBe(false);
  });
});
