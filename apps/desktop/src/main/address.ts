// Omnibox address parsing for the main process. Pure logic lives in shared/url.
export {
  INTERNAL_PAGES,
  domainOf,
  formatAddressForDisplay,
  formatBytes,
  formatDuration,
  fuzzyScore,
  hostnameOf,
  internalPageOf,
  isInternalUrl,
  looksLikeUrl,
  normalizeNavUrl,
  resolveAddress,
  searchUrlFor,
  urlOrigin,
} from '../shared/url';
