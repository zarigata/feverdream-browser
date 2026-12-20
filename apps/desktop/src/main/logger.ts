// Minimal timestamped logger for the main process.
const DEBUG = process.env.FEVERDREAM_DEBUG === '1' || process.env.NODE_ENV === 'development';

function stamp(): string {
  return new Date().toISOString().slice(11, 23);
}

export const log = {
  info(...args: unknown[]): void {
    console.log(`[${stamp()}] [fd]`, ...args);
  },
  warn(...args: unknown[]): void {
    console.warn(`[${stamp()}] [fd:warn]`, ...args);
  },
  error(...args: unknown[]): void {
    console.error(`[${stamp()}] [fd:error]`, ...args);
  },
  debug(...args: unknown[]): void {
    if (DEBUG) console.log(`[${stamp()}] [fd:debug]`, ...args);
  },
};
