import type { PermissionRequestPayload } from '../../shared/ipc';

/** Prompts are answered oldest first; a newer request must not hide an older one. */
export function enqueuePermission(queue: PermissionRequestPayload[], req: PermissionRequestPayload): PermissionRequestPayload[] {
  return queue.some((q) => q.id === req.id) ? queue : [...queue, req];
}

export function dequeuePermission(queue: PermissionRequestPayload[], id: string): PermissionRequestPayload[] {
  return queue.filter((q) => q.id !== id);
}
