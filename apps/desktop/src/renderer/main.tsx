import { createRoot } from 'react-dom/client';
import './styles/base.css';
import { ChromeApp } from './chrome/ChromeApp';
import { RailApp } from './rail/RailApp';
import { MiniPlayerApp } from './miniplayer/MiniPlayerApp';
import { ModalHost } from './chrome/ModalHost';
import { isRailWindow, useThemeSync } from './lib/fd';

function Themed({ children }: { children: React.ReactNode }) {
  useThemeSync();
  return <>{children}</>;
}

function detectMode(): 'rail' | 'miniplayer' | 'chrome' {
  if (isRailWindow()) return 'rail';
  const q = new URLSearchParams(location.search);
  if (q.get('miniplayer') === '1') return 'miniplayer';
  return 'chrome';
}

const mode = detectMode();
const root = createRoot(document.getElementById('root')!);

if (mode === 'rail')
  root.render(
    <Themed>
      <RailApp />
    </Themed>,
  );
else if (mode === 'miniplayer')
  root.render(
    <Themed>
      <MiniPlayerApp />
    </Themed>,
  );
else {
  document.documentElement.classList.add('fd-chrome-doc');
  root.render(
    <Themed>
      <ChromeApp />
      <ModalHost />
    </Themed>,
  );
}
