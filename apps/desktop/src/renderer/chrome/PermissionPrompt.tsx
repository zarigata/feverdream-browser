import { useState } from 'react';
import { Mic, Camera, MapPin, Bell, Clipboard, ShieldAlert, Monitor, Usb, type LucideIcon } from 'lucide-react';
import type { PermissionRequestPayload } from '@shared/ipc';
import { fd } from '../lib/fd';

const LABELS: Record<string, { label: string; icon: LucideIcon }> = {
  media: { label: 'use your camera and microphone', icon: Camera },
  camera: { label: 'use your camera', icon: Camera },
  microphone: { label: 'use your microphone', icon: Mic },
  geolocation: { label: 'know your location', icon: MapPin },
  notifications: { label: 'show notifications', icon: Bell },
  clipboard: { label: 'read your clipboard', icon: Clipboard },
  'clipboard-read': { label: 'read your clipboard', icon: Clipboard },
  midi: { label: 'use MIDI devices', icon: Monitor },
  usb: { label: 'access USB devices', icon: Usb },
  'display-capture': { label: 'see your screen', icon: Monitor },
};

export function PermissionPrompt({ request, onDone }: { request: PermissionRequestPayload; onDone: () => void }) {
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const info = LABELS[request.permission] ?? { label: `use ${request.permission}`, icon: ShieldAlert };
  const Icon = info.icon;

  const respond = async (decision: 'allow' | 'deny') => {
    setBusy(true);
    try {
      await fd.permissions.respond(request.id, decision, remember);
    } finally {
      setBusy(false);
      onDone();
    }
  };

  return (
    <div className="permission-toast" role="alertdialog" aria-label="Permission request">
      <Icon size={18} strokeWidth={1.5} style={{ color: 'var(--fd-accent-ink)', flex: '0 0 auto' }} />
      <div style={{ minWidth: 0 }}>
        <div className="permission-title">
          {request.origin.replace(/^https?:\/\//, '')} wants to {info.label}
        </div>
        <label className="permission-remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember this decision
        </label>
      </div>
      <div className="btn-row">
        <button className="btn ghost sm" disabled={busy} onClick={() => void respond('deny')}>
          Block
        </button>
        <button className="btn primary sm" disabled={busy} onClick={() => void respond('allow')}>
          Allow
        </button>
      </div>
    </div>
  );
}
