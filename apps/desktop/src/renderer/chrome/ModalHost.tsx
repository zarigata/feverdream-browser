// Small dialog host for chrome-level modals triggered by main-process ui:command
// events (e.g. mod import dialog).
import { useEffect, useState } from 'react';
import type { ModImportResult, UiCommand } from '@shared/ipc';

export function ModalHost() {
  const [modDialogOpen, setModDialogOpen] = useState(false);
  const [modUrl, setModUrl] = useState('');
  const [modResult, setModResult] = useState<ModImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    return window.feverdream.ui.onCommand((cmd: UiCommand) => {
      if (cmd.cmd === 'mods-import-dialog') setModDialogOpen(true);
    });
  }, []);

  if (!modDialogOpen) return null;

  const runFile = async () => {
    setBusy(true);
    try {
      const res = await window.feverdream.mods.installFile();
      if (res) setModResult(res);
    } finally {
      setBusy(false);
    }
  };

  const runUrl = async () => {
    if (!modUrl.trim()) return;
    setBusy(true);
    try {
      setModResult(await window.feverdream.mods.installUrl(modUrl.trim()));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setModDialogOpen(false);
      }}
    >
      <div className="modal-card" role="dialog" aria-label="Install a mod">
        <h3>Install a mod (.fmod)</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          Mods change themes, sounds, wallpapers and cursors. Pick a local <span className="mono">.fmod</span> package or paste a direct URL.
        </p>
        <div className="row" style={{ marginBottom: 10 }}>
          <button className="btn primary" disabled={busy} onClick={() => void runFile()}>
            Choose .fmod file…
          </button>
        </div>
        <div className="row" style={{ marginBottom: 10 }}>
          <input className="input" placeholder="https://example.com/my-mod.fmod" value={modUrl} onChange={(e) => setModUrl(e.target.value)} />
          <button className="btn" disabled={busy || !modUrl.trim()} onClick={() => void runUrl()}>
            Install
          </button>
        </div>
        {modResult && (
          <div className="card" style={{ margin: '10px 0 0', padding: 12, background: 'var(--fd-bg-elev2)' }}>
            {modResult.ok ? (
              <div>Installed “{modResult.mod?.manifest.name}” successfully.</div>
            ) : (
              <div style={{ color: 'var(--fd-bad)' }}>Could not install mod: {modResult.error ?? 'invalid package'}</div>
            )}
          </div>
        )}
        <div className="row between" style={{ marginTop: 14 }}>
          <button className="btn ghost" onClick={() => void window.feverdream.tabs.create({ url: 'feverdream://mods' })}>
            Open Mods gallery
          </button>
          <button className="btn" onClick={() => setModDialogOpen(false)}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
