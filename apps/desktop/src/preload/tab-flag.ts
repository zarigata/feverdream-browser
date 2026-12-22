// Must be the first import in tab.ts: it runs before chrome.ts evaluates.
import { markTabPreload } from './gate';

markTabPreload();
