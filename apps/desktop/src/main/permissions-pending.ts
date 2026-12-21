/** Pending permission-prompt registry: request → (resolve once | timeout).
 *  Each request gets a unique id; `respond` resolves exactly once (second
 *  calls and unknown ids are no-ops) and clears the timeout. */
export interface PendingRegistry {
  request(id: string, timeoutMs: number, onRemember: (decision: 'allow' | 'deny') => void): Promise<boolean>;
  respond(id: string, decision: 'allow' | 'deny', remember: boolean): void;
  size(): number;
}

export function createPendingRegistry(): PendingRegistry {
  const resolvers = new Map<string, (decision: 'allow' | 'deny', remember: boolean) => void>();
  return {
    request(id, timeoutMs, onRemember) {
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          resolvers.delete(id);
          resolve(false);
        }, timeoutMs);
        resolvers.set(id, (decision, remember) => {
          clearTimeout(timer);
          resolvers.delete(id);
          if (remember) onRemember(decision);
          resolve(decision === 'allow');
        });
      });
    },
    respond(id, decision, remember) {
      resolvers.get(id)?.(decision, remember);
    },
    size: () => resolvers.size,
  };
}
