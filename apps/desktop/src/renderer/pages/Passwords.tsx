import { useEffect, useMemo, useState } from 'react';
import {
  KeyRound,
  Lock,
  Unlock,
  Plus,
  Search,
  Copy,
  Eye,
  EyeOff,
  Trash2,
  Pencil,
  Wand2,
  ShieldCheck,
  Download,
  Upload,
  RefreshCw,
  Check,
  X,
  AlertTriangle,
  Globe,
  Folder,
} from 'lucide-react';
import type { PasswordGeneratorOptions, VaultEntry, VaultStatus, VaultEntrySummary } from '@shared/types';
import { fd, timeAgo } from '../lib/fd';
import { BackForward, InlineToast, useInlineToast } from './shared';

const DEFAULT_GEN: PasswordGeneratorOptions = {
  length: 20,
  uppercase: true,
  lowercase: true,
  numbers: true,
  symbols: true,
  passphrase: false,
  words: 4,
  separator: '-',
};

export function PasswordsPage() {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [entries, setEntries] = useState<VaultEntrySummary[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const { toast, show } = useInlineToast();

  // Setup / unlock / recover forms.
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string | null>(null);
  const [showRecover, setShowRecover] = useState(false);
  const [recoverCode, setRecoverCode] = useState('');
  const [recoverPassword, setRecoverPassword] = useState('');
  const [recoverConfirm, setRecoverConfirm] = useState('');

  // Entry editor.
  const [editing, setEditing] = useState<null | { id?: string; title: string; username: string; password: string; url: string; notes: string; folder: string }>(null);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());

  // Generator.
  const [genOpen, setGenOpen] = useState(false);
  const [genOpts, setGenOpts] = useState<PasswordGeneratorOptions>(DEFAULT_GEN);
  const [genValue, setGenValue] = useState('');

  // Settings.
  const [changeOpen, setChangeOpen] = useState(false);
  const [curPw, setCurPw] = useState('');
  const [nextPw, setNextPw] = useState('');
  const [nextConfirm, setNextConfirm] = useState('');

  // Decrypted payloads held for the Reveal/Edit UI while the vault is unlocked.
  const [decrypted, setDecrypted] = useState<Record<string, VaultEntry>>({});

  const refresh = async () => {
    const st = await fd.vault.status();
    setStatus(st);
    if (st.unlocked) {
      const list = await fd.vault.entries();
      setEntries(list);
    } else {
      setEntries([]);
      // Zero-knowledge hygiene: the vault is locked/relocked, so drop any
      // decrypted records and collapse revealed rows instead of leaving
      // plaintext in React state (and the DOM) across a lock/unlock cycle.
      setDecrypted({});
      setRevealed(new Set());
      setEditing(null);
    }
  };

  useEffect(() => {
    void refresh().catch(() => undefined);
    const offs = [fd.vault.onChanged(() => void refresh().catch(() => undefined)), fd.vault.onLocked(() => void refresh().catch(() => undefined))];
    return () => offs.forEach((o) => o());
  }, []);

  // Reveal entry (decrypt full record).
  useEffect(() => {
    const missing = [...revealed].filter((id) => !decrypted[id]);
    if (!missing.length) return;
    let alive = true;
    Promise.all(missing.map((id) => fd.vault.getEntry(id).then((e) => [id, e] as const)))
      .then((pairs) => {
        if (!alive) return;
        setDecrypted((prev) => {
          const next = { ...prev };
          for (const [id, e] of pairs) if (e) next[id] = e;
          return next;
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [revealed, decrypted]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => `${e.title} ${e.username} ${e.url} ${e.folder ?? ''}`.toLowerCase().includes(q));
  }, [entries, query]);

  const init = async () => {
    if (password.length < 8) return show('Use at least 8 characters for your master password', 'error');
    if (password !== confirmPw) return show('Passwords do not match', 'error');
    setBusy(true);
    try {
      const r = await fd.vault.init(password);
      setRecoveryCodes(r.recoveryCode);
      setPassword('');
      setConfirmPw('');
      show('Vault created — write down your recovery code');
      await refresh();
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const unlock = async () => {
    if (!password) return;
    setBusy(true);
    try {
      await fd.vault.unlock(password);
      setPassword('');
      await refresh();
      show('Vault unlocked');
    } catch (err) {
      show((err as Error).message || 'Wrong master password', 'error');
    } finally {
      setBusy(false);
    }
  };

  const recover = async () => {
    if (recoverPassword.length < 8) return show('New password must be at least 8 characters', 'error');
    if (recoverPassword !== recoverConfirm) return show('Passwords do not match', 'error');
    setBusy(true);
    try {
      await fd.vault.recover(recoverCode, recoverPassword);
      setShowRecover(false);
      setRecoverCode('');
      setRecoverPassword('');
      setRecoverConfirm('');
      await refresh();
      show('Vault recovered and unlocked');
    } catch (err) {
      show((err as Error).message || 'Invalid recovery code', 'error');
    } finally {
      setBusy(false);
    }
  };

  const changePassword = async () => {
    if (nextPw.length < 8) return show('New password must be at least 8 characters', 'error');
    if (nextPw !== nextConfirm) return show('Passwords do not match', 'error');
    setBusy(true);
    try {
      await fd.vault.changePassword(curPw, nextPw);
      setChangeOpen(false);
      setCurPw('');
      setNextPw('');
      setNextConfirm('');
      show('Master password changed');
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const generate = async (opts: PasswordGeneratorOptions = genOpts) => {
    try {
      const value = await fd.vault.generate(opts);
      setGenValue(value);
      return value;
    } catch (err) {
      show((err as Error).message, 'error');
      return '';
    }
  };

  const saveEntry = async () => {
    if (!editing) return;
    if (!editing.title.trim() || !editing.password) return show('Title and password are required', 'error');
    setBusy(true);
    try {
      if (editing.id) {
        await fd.vault.updateEntry(editing.id, {
          title: editing.title.trim(),
          username: editing.username,
          password: editing.password,
          url: editing.url.trim(),
          notes: editing.notes,
          folder: editing.folder.trim(),
        });
        setDecrypted((prev) => {
          const next = { ...prev };
          delete next[editing.id!];
          return next;
        });
        show('Entry updated');
      } else {
        await fd.vault.addEntry({
          title: editing.title.trim(),
          username: editing.username,
          password: editing.password,
          url: editing.url.trim(),
          notes: editing.notes,
          folder: editing.folder.trim() || undefined,
        });
        show('Password saved');
      }
      setEditing(null);
      await refresh();
    } catch (err) {
      show((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const importCsv = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const r = await fd.vault.importCsv(text);
        show(`Imported ${r.passwords} passwords${r.skipped ? ` (skipped ${r.skipped})` : ''}`);
        await refresh();
      } catch (err) {
        show((err as Error).message, 'error');
      }
    };
    input.click();
  };

  const exportCsv = async () => {
    if (!confirm('Export all passwords as a plain-text CSV? Anyone with the file can read them — store it safely.')) return;
    try {
      const p = await fd.vault.exportCsv();
      if (p) show(`CSV exported to ${p}`);
    } catch (err) {
      show((err as Error).message, 'error');
    }
  };

  const exportBackup = async () => {
    try {
      const p = await fd.vault.exportBackup();
      if (p) show(`Encrypted backup exported to ${p}`);
    } catch (err) {
      show((err as Error).message, 'error');
    }
  };

  /* ------------------------- uninitialized / locked ------------------------- */

  if (!status) {
    return (
      <div className="page narrow">
        <BackForward />
        <div className="card empty">Checking vault…</div>
      </div>
    );
  }

  if (!status.initialized) {
    return (
      <div className="page narrow">
        <div className="page-header">
          <div className="row" style={{ gap: 10 }}>
            <BackForward />
            <div>
              <h1 className="page-title">Passwords</h1>
              <div className="page-sub">Zero-knowledge password manager built into FeverDream</div>
            </div>
          </div>
        </div>
        <div className="hero-card">
          <h2>Set up your vault</h2>
          <p className="muted">
            Your passwords are encrypted on this device with Argon2id and AES-256-GCM. FeverDream never sees your master password, and neither does Google when you sync.
          </p>
          <div className="grid two">
            <div className="field">
              <label>Master password</label>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" autoFocus />
            </div>
            <div className="field">
              <label>Confirm master password</label>
              <input className="input" type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} autoComplete="new-password" onKeyDown={(e) => e.key === 'Enter' && void init()} />
            </div>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn primary" disabled={busy || !password || !confirmPw} onClick={() => void init()}>
              <ShieldCheck size={16} strokeWidth={1.5} /> Create encrypted vault
            </button>
            <button className="btn ghost" onClick={() => setShowRecover((v) => !v)}>
              I already have a recovery code
            </button>
          </div>
        </div>
        {showRecover && <RecoverForm code={recoverCode} setCode={setRecoverCode} pw={recoverPassword} setPw={setRecoverPassword} confirm={recoverConfirm} setConfirm={setRecoverConfirm} busy={busy} onRecover={() => void recover()} />}
        <InlineToast toast={toast} />
      </div>
    );
  }

  if (status.locked) {
    return (
      <div className="page narrow">
        <div className="page-header">
          <div className="row" style={{ gap: 10 }}>
            <BackForward />
            <div>
              <h1 className="page-title">Passwords</h1>
              <div className="page-sub">Vault is locked · {status.entryCount} saved {status.entryCount === 1 ? 'entry' : 'entries'}</div>
            </div>
          </div>
        </div>
        <div className="hero-card" style={{ maxWidth: 520 }}>
          <h2 className="row" style={{ gap: 8 }}>
            <Lock size={20} strokeWidth={1.5} /> Unlock your vault
          </h2>
          <p className="muted">Enter your master password to decrypt saved passwords. It is never stored or sent anywhere.</p>
          <div className="field">
            <label>Master password</label>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && void unlock()}
            />
          </div>
          {status.lastUnlockError && <div style={{ color: 'var(--fd-bad)', fontSize: 12, marginBottom: 10 }}>{status.lastUnlockError}</div>}
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn primary" disabled={busy || !password} onClick={() => void unlock()}>
              <Unlock size={16} strokeWidth={1.5} /> Unlock
            </button>
            <button className="btn ghost" onClick={() => setShowRecover((v) => !v)}>
              Forgot password? Use recovery code
            </button>
          </div>
        </div>
        {showRecover && <RecoverForm code={recoverCode} setCode={setRecoverCode} pw={recoverPassword} setPw={setRecoverPassword} confirm={recoverConfirm} setConfirm={setRecoverConfirm} busy={busy} onRecover={() => void recover()} />}
        <InlineToast toast={toast} />
      </div>
    );
  }

  /* ------------------------------ unlocked UI ----------------------------- */

  return (
    <div className="page narrow">
      <div className="page-header">
        <div className="row" style={{ gap: 10 }}>
          <BackForward />
          <div>
            <h1 className="page-title">Passwords</h1>
            <div className="page-sub">
              Vault unlocked · {status.entryCount} saved {status.entryCount === 1 ? 'password' : 'passwords'} · auto-locks after {status.autoLockMinutes ? `${status.autoLockMinutes} min` : 'manual lock'}
            </div>
          </div>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button
            className="btn sm"
            onClick={() => {
              setEditing({ title: '', username: '', password: '', url: '', notes: '', folder: '' });
              setGenValue('');
            }}
          >
            <Plus size={16} strokeWidth={1.5} /> Add password
          </button>
          <button
            className="btn sm"
            onClick={() => {
              setGenOpen((v) => !v);
              if (!genValue) void generate();
            }}
          >
            <Wand2 size={16} strokeWidth={1.5} /> Generator
          </button>
          <button className="btn sm" onClick={() => void fd.vault.lock().then(() => show('Vault locked'))}>
            <Lock size={16} strokeWidth={1.5} /> Lock
          </button>
        </div>
      </div>

      {recoveryCodes && <RecoveryBox code={recoveryCodes} onCopied={() => show('Recovery code copied')} onDismiss={() => setRecoveryCodes(null)} />}

      {genOpen && (
        <div className="card">
          <div className="panel-row" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>
              <Wand2 size={16} style={{ verticalAlign: -2, marginRight: 6 }} />
              Password generator
            </h3>
            <button className="icon-btn" onClick={() => setGenOpen(false)} aria-label="Close generator">
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>
          <div className="row" style={{ gap: 8, marginBottom: 12 }}>
            <input className="input mono" readOnly value={genValue} style={{ flex: 1 }} aria-label="Generated password" />
            <button className="btn" onClick={() => void generate()}>
              <RefreshCw size={16} strokeWidth={1.5} /> Regenerate
            </button>
            <button
              className="btn"
              onClick={() => {
                void navigator.clipboard.writeText(genValue).then(() => show('Password copied'));
              }}
            >
              <Copy size={16} strokeWidth={1.5} /> Copy
            </button>
            {editing && (
              <button
                className="btn primary"
                onClick={() => {
                  setEditing({ ...editing, password: genValue });
                  show('Generated password inserted');
                }}
              >
                <Check size={16} strokeWidth={1.5} /> Use
              </button>
            )}
          </div>
          <div className="row wrap" style={{ gap: 16, marginBottom: 10 }}>
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={genOpts.passphrase} onChange={(e) => { const o = { ...genOpts, passphrase: e.target.checked }; setGenOpts(o); void generate(o); }} />
              Passphrase mode
            </label>
            {genOpts.passphrase ? (
              <>
                <label className="row" style={{ gap: 6 }}>
                  Words
                  <input type="number" min={3} max={10} className="input input-sm" style={{ width: 64 }} value={genOpts.words} onChange={(e) => { const o = { ...genOpts, words: Math.max(3, Math.min(10, Number(e.target.value) || 4)) }; setGenOpts(o); void generate(o); }} />
                </label>
                <label className="row" style={{ gap: 6 }}>
                  Separator
                  <input className="input input-sm" style={{ width: 48 }} value={genOpts.separator} maxLength={2} onChange={(e) => { const o = { ...genOpts, separator: e.target.value }; setGenOpts(o); void generate(o); }} />
                </label>
              </>
            ) : (
              <>
                <label className="row" style={{ gap: 6 }}>
                  Length {genOpts.length}
                  <input type="range" min={8} max={64} value={genOpts.length} onChange={(e) => { const o = { ...genOpts, length: Number(e.target.value) }; setGenOpts(o); void generate(o); }} style={{ width: 140, accentColor: 'var(--fd-accent)' }} />
                </label>
                {(['uppercase', 'lowercase', 'numbers', 'symbols'] as const).map((k) => (
                  <label key={k} className="row" style={{ gap: 6 }}>
                    <input type="checkbox" checked={genOpts[k]} onChange={(e) => { const o = { ...genOpts, [k]: e.target.checked }; setGenOpts(o); void generate(o); }} />
                    {k[0].toUpperCase() + k.slice(1)}
                  </label>
                ))}
              </>
            )}
          </div>
        </div>
      )}

      {editing && (
        <div className="card" style={{ borderColor: 'var(--fd-accent)' }}>
          <h3>{editing.id ? 'Edit password' : 'Add password'}</h3>
          <div className="grid two">
            <div className="field">
              <label>Title *</label>
              <input className="input" autoFocus value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="e.g. GitHub" />
            </div>
            <div className="field">
              <label>Website URL</label>
              <input className="input" value={editing.url} onChange={(e) => setEditing({ ...editing, url: e.target.value })} placeholder="https://github.com" />
            </div>
            <div className="field">
              <label>Username or email</label>
              <input className="input" value={editing.username} onChange={(e) => setEditing({ ...editing, username: e.target.value })} placeholder="you@example.com" autoComplete="off" />
            </div>
            <div className="field">
              <label>Password *</label>
              <div className="row" style={{ gap: 6 }}>
                <input className="input mono" type="text" value={editing.password} onChange={(e) => setEditing({ ...editing, password: e.target.value })} autoComplete="off" style={{ flex: 1 }} />
                <button
                  className="btn sm"
                  title="Generate a strong password"
                  onClick={async () => {
                    const v = await generate();
                    if (v) setEditing({ ...editing, password: v });
                  }}
                >
                  <Wand2 size={16} strokeWidth={1.5} />
                </button>
              </div>
            </div>
            <div className="field">
              <label>Folder</label>
              <input className="input" value={editing.folder} onChange={(e) => setEditing({ ...editing, folder: e.target.value })} placeholder="Optional" list="pw-folders" />
              <datalist id="pw-folders">
                {[...new Set(entries.map((e) => e.folder).filter(Boolean))].map((f) => (
                  <option key={f} value={f!} />
                ))}
              </datalist>
            </div>
          </div>
          <div className="field">
            <label>Notes</label>
            <textarea className="input" rows={2} value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} placeholder="Recovery hints, security questions — stored encrypted" />
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary" disabled={busy || !editing.title.trim() || !editing.password} onClick={() => void saveEntry()}>
              <Check size={16} strokeWidth={1.5} /> {editing.id ? 'Save changes' : 'Save password'}
            </button>
            <button className="btn ghost" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="search-box">
        <Search size={16} className="faint" strokeWidth={1.5} />
        <input placeholder="Search saved passwords" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search saved passwords" />
      </div>

      {filtered.length === 0 ? (
        <div className="card empty">
          <KeyRound size={28} strokeWidth={1.5} />
          <h4>{entries.length === 0 ? 'No saved passwords yet' : 'No entries match your search'}</h4>
          <div>Save passwords here and FeverDream will offer them when you sign in to matching sites.</div>
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {filtered.map((e) => {
            const isRevealed = revealed.has(e.id);
            const full = decrypted[e.id];
            let host = '';
            try {
              host = new URL(e.url).hostname.replace(/^www\./, '');
            } catch {
              host = e.url;
            }
            return (
              <div key={e.id} style={{ padding: '11px 14px', borderBottom: '1px solid var(--fd-border)' }}>
                <div className="row between" style={{ gap: 10 }}>
                  <div className="row" style={{ gap: 10, minWidth: 0, flex: 1 }}>
                    <span
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: 9,
                        background: 'var(--fd-bg-elev2)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: 'var(--fd-accent)',
                        flex: '0 0 32px',
                      }}
                    >
                      <KeyRound size={16} strokeWidth={1.5} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <span style={{ fontWeight: 500 }}>{e.title}</span>
                        {e.folder && (
                          <span className="pill">
                            <Folder size={16} strokeWidth={1.5} /> {e.folder}
                          </span>
                        )}
                      </div>
                      <div className="faint" style={{ fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {e.username || '(no username)'}
                        {host ? ` · ${host}` : ''} · updated {timeAgo(e.updatedAt)}
                      </div>
                      {isRevealed && full && (
                        <div className="row wrap" style={{ gap: 8, marginTop: 6 }}>
                          <span className="mono" style={{ userSelect: 'text', fontSize: 12 }}>
                            {full.username || '—'}
                          </span>
                          <span className="mono" style={{ userSelect: 'text', fontSize: 12, color: 'var(--fd-accent)' }}>
                            {full.password}
                          </span>
                          {full.notes && <span className="faint" style={{ fontSize: 11.5 }}>{full.notes}</span>}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 2, flexShrink: 0 }}>
                    <button
                      className="icon-btn"
                      title={isRevealed ? 'Hide details' : 'Reveal details'}
                      onClick={() => {
                        setRevealed((prev) => {
                          const next = new Set(prev);
                          if (next.has(e.id)) next.delete(e.id);
                          else next.add(e.id);
                          return next;
                        });
                      }}
                    >
                      {isRevealed ? <EyeOff size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
                    </button>
                    <button
                      className="icon-btn"
                      title="Copy username"
                      onClick={() => {
                        void fd.vault.copyUsername(e.id).then(() => show('Username copied'));
                      }}
                    >
                      <span style={{ fontSize: 11, fontWeight: 500 }}>U</span>
                    </button>
                    <button
                      className="icon-btn"
                      title="Copy password (clears clipboard after 30s)"
                      onClick={() => {
                        void fd.vault.copyPassword(e.id).then(() => show('Password copied — clipboard clears in 30s'));
                      }}
                    >
                      <Copy size={16} strokeWidth={1.5} />
                    </button>
                    <button
                      className="icon-btn"
                      title="Edit"
                      onClick={async () => {
                        const entry = full ?? (await fd.vault.getEntry(e.id));
                        if (!entry) return;
                        setEditing({
                          id: entry.id,
                          title: entry.title,
                          username: entry.username,
                          password: entry.password,
                          url: entry.url,
                          notes: entry.notes ?? '',
                          folder: entry.folder ?? '',
                        });
                        setDecrypted((prev) => ({ ...prev, [entry.id]: entry }));
                      }}
                    >
                      <Pencil size={16} strokeWidth={1.5} />
                    </button>
                    <button
                      className="icon-btn"
                      title="Delete"
                      onClick={() => {
                        if (confirm(`Delete the saved password for ${e.title}? This cannot be undone.`)) {
                          void fd.vault.deleteEntry(e.id).then(() => {
                            setEntries((prev) => prev.filter((x) => x.id !== e.id));
                            show('Password deleted');
                          });
                        }
                      }}
                    >
                      <Trash2 size={16} strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="section-title">Vault tools</div>
      <div className="card">
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn sm" onClick={importCsv}>
            <Upload size={16} strokeWidth={1.5} /> Import CSV
          </button>
          <button className="btn sm" onClick={() => void exportCsv()}>
            <Download size={16} strokeWidth={1.5} /> Export CSV
          </button>
          <button className="btn sm" onClick={() => void exportBackup()}>
            <Download size={16} strokeWidth={1.5} /> Export encrypted backup
          </button>
          {status.hasRecovery && (
            <button className="btn sm" onClick={() => setChangeOpen((v) => !v)}>
              <ShieldCheck size={16} strokeWidth={1.5} /> Change master password
            </button>
          )}
        </div>
        {changeOpen && (
          <>
            <div className="divider" />
            <div className="grid two">
              <div className="field">
                <label>Current master password</label>
                <input className="input" type="password" value={curPw} onChange={(e) => setCurPw(e.target.value)} autoComplete="current-password" />
              </div>
              <div className="field">
                <label>New master password</label>
                <input className="input" type="password" value={nextPw} onChange={(e) => setNextPw(e.target.value)} autoComplete="new-password" />
              </div>
              <div className="field">
                <label>Confirm new password</label>
                <input className="input" type="password" value={nextConfirm} onChange={(e) => setNextConfirm(e.target.value)} autoComplete="new-password" />
              </div>
            </div>
            <button className="btn primary" disabled={busy || !curPw || !nextPw} onClick={() => void changePassword()}>
              Change master password
            </button>
          </>
        )}
        <div className="divider" />
        <div className="row between">
          <span className="faint" style={{ fontSize: 11.5 }}>
            Auto-lock after inactivity
          </span>
          <select
            className="input input-sm"
            style={{ width: 'auto' }}
            value={String(status.autoLockMinutes)}
            onChange={(e) => void fd.vault.setAutoLock(Number(e.target.value)).then(() => { show('Auto-lock updated'); void refresh(); })}
          >
            <option value="1">1 minute</option>
            <option value="5">5 minutes</option>
            <option value="10">10 minutes</option>
            <option value="15">15 minutes</option>
            <option value="30">30 minutes</option>
            <option value="0">Never</option>
          </select>
        </div>
      </div>

      <div className="card" style={{ background: 'var(--fd-bg-elev2)' }}>
        <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
          <ShieldCheck size={16} style={{ color: 'var(--fd-good)', flexShrink: 0, marginTop: 1 }} />
          <div className="faint" style={{ fontSize: 12 }}>
            <span style={{ color: 'var(--fd-text-dim)', fontWeight: 500 }}>How your vault is protected:</span> Argon2id (64 MiB, 3 passes) derives your key from your master password; passwords are sealed with AES-256-GCM.
            When Google Drive sync is enabled, only these encrypted records leave your device. FeverDream cannot recover your master password — keep your recovery code safe.
          </div>
        </div>
      </div>
      <InlineToast toast={toast} />
    </div>
  );
}

function RecoverForm({
  code,
  setCode,
  pw,
  setPw,
  confirm,
  setConfirm,
  busy,
  onRecover,
}: {
  code: string;
  setCode: (v: string) => void;
  pw: string;
  setPw: (v: string) => void;
  confirm: string;
  setConfirm: (v: string) => void;
  busy: boolean;
  onRecover: () => void;
}) {
  return (
    <div className="card">
      <h3 className="row" style={{ gap: 8 }}>
        <AlertTriangle size={16} style={{ color: 'var(--fd-warn)' }} /> Recover with your recovery code
      </h3>
      <p className="muted" style={{ marginTop: 0 }}>
        Enter the recovery code you saved when creating the vault. You will set a new master password and keep all saved entries.
      </p>
      <div className="field">
        <label>Recovery code</label>
        <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-XXXX-…" autoComplete="off" />
      </div>
      <div className="grid two">
        <div className="field">
          <label>New master password</label>
          <input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
        </div>
        <div className="field">
          <label>Confirm new master password</label>
          <input className="input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        </div>
      </div>
      <button className="btn primary" disabled={busy || !code.trim() || !pw || !confirm} onClick={onRecover}>
        <Unlock size={16} strokeWidth={1.5} /> Recover vault
      </button>
    </div>
  );
}

function RecoveryBox({ code, onCopied, onDismiss }: { code: string; onCopied: () => void; onDismiss?: () => void }) {
  return (
    <div className="card" style={{ borderColor: 'var(--fd-warn)' }}>
      <h3 className="row" style={{ gap: 8 }}>
        <AlertTriangle size={16} style={{ color: 'var(--fd-warn)' }} /> Save your recovery code now
      </h3>
      <p className="muted" style={{ marginTop: 0 }}>
        This is the only way to recover your vault if you forget your master password. It will not be shown again.
      </p>
      <div
        className="mono"
        style={{
          fontSize: 18,
          letterSpacing: '0.09em',
          wordBreak: 'break-all',
          userSelect: 'all',
          padding: 14,
          borderRadius: 10,
          background: 'var(--fd-bg-elev2)',
          border: '1px solid var(--fd-border)',
        }}
      >
        {code}
      </div>
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button
          className="btn primary"
          onClick={() => {
            void navigator.clipboard.writeText(code).then(onCopied);
          }}
        >
          <Copy size={16} strokeWidth={1.5} /> Copy recovery code
        </button>
        {onDismiss && (
          <button className="btn ghost" onClick={onDismiss}>
            I have saved it
          </button>
        )}
        <span className="faint" style={{ fontSize: 12 }}>
          Store it offline — password manager, printed paper or safe.
        </span>
      </div>
    </div>
  );
}
