import { X } from 'lucide-react';
import { cx } from '../lib/fd';

export interface ToastItem {
  id: string;
  kind: 'info' | 'success' | 'error';
  text: string;
  action?: { label: string; run: () => void };
}

export function ToastStack({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: string) => void }) {
  if (!toasts.length) return null;
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx('toast', t.kind)}>
          <div className="row between" style={{ gap: 10 }}>
            <span>{t.text}</span>
            <div className="row" style={{ gap: 4 }}>
              {t.action && (
                <button
                  className="btn primary sm"
                  onClick={() => {
                    t.action?.run();
                    onDismiss(t.id);
                  }}
                >
                  {t.action.label}
                </button>
              )}
              <button className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => onDismiss(t.id)} aria-label="Dismiss">
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
