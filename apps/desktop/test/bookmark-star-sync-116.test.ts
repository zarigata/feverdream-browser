import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Real-app sequence probe (variation 116): after 3 parallel toggleForTab calls the page was
// bookmarked but the star still read "Bookmark this page"; Ctrl+D, the Bookmarks page and the
// bar also left it stale because the star only re-checked on URL change or its own click.
const src = fs.readFileSync(path.join(__dirname, '../src/renderer/chrome/Omnibox.tsx'), 'utf8');
const star = src.slice(src.indexOf('export function BookmarkStar'));

describe('bookmark star stays in sync', () => {
  it('re-checks isBookmarked on every bookmarks change and unsubscribes on cleanup', () => {
    expect(star).toMatch(/const off = fd\.bookmarks\.onChanged\(refresh\);/);
    expect(star).toMatch(/off\(\);/);
    expect(star).toMatch(/mine === seq && setBookmarked/);
  });
  it('the click does not set state from its own (possibly out-of-order) reply', () => {
    expect(star).toContain('void fd.bookmarks.toggleForTab(tab.id);');
    expect(star).not.toMatch(/toggleForTab\(tab\.id\)\.then/);
  });
});
