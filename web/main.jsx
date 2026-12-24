import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DesktopNav } from '@/components/DesktopNav';
import { AppHeader } from '@/components/AppHeader';
import { WhatsNew } from '@/components/ChangelogDialog';
import { Setup } from '@/pages/Setup';
import { Extension } from '@/pages/Extension';
import { Work } from '@/pages/Work';
import { Run } from '@/pages/Run';
import { Admin } from '@/pages/Admin';
import { Brain } from '@/pages/Brain';
import { Keyboard } from '@/pages/Keyboard';
import { Integrations } from '@/pages/Integrations';
import { Projects, ProjectForm } from '@/pages/Projects';
import { Welcome } from '@/pages/Welcome';
import { OpeningReveal, SetupReveal } from '@/components/LogoReveal';
import { WorkspaceProvider, Link, navigate, usePath, useWorkspace } from '@/lib/workspace';
import { ThemeProvider } from '@/lib/theme';
import { PreferencesProvider } from '@/lib/preferences';
import { useAttention } from '@/lib/use-attention';
import { Home } from '@/pages/Home';
import { Project } from '@/pages/Project';
import { SharedChat } from '@/pages/SharedChat';
import { ChatList, useCurrentChat } from '@/components/chats/ChatList';
import { useBoardAction } from '@/lib/board-actions';
import { useChats } from '@/lib/chat-list';
import { Profiles } from '@/pages/Profiles';
import { Start } from '@/pages/Start';
import { Devices } from '@/pages/Devices';
import { JoinRequests } from '@/components/devices/JoinRequests';
import { Library } from '@/pages/Library';
import { TooltipLayer } from '@/components/TooltipLayer';
import { Workflows } from '@/pages/Workflows';
import { Sessions, DetachedPanel } from '@/pages/Sessions';
import { framed, passShortcuts } from '@/lib/there.mjs';
import './styles.css';
import './desktop.css';
import './chats.css';
import './shared.css';

function route(path, finishSetup, desktop) {
  const run = path.match(/^\/(?:runs|chat)\/([a-f0-9-]+)$/), project = path.match(/^\/admin\/projects\/([a-f0-9-]+)$/);
  const extension = path.match(/^\/extensions\/([a-z][a-z0-9]{1,30})\/([a-zA-Z][a-zA-Z0-9]{0,39})$/);
  if (extension) return <Extension key={path} connector={extension[1]} id={extension[2]}/>;
  const group = desktop && path.match(/^\/projects\/([a-f0-9-]+)$/);
  if (group) return <Project key={group[1]} id={group[1]}/>;
  const shared = desktop && path.match(/^\/shared\/([a-f0-9-]+)$/);
  if (shared) return <SharedChat key={shared[1]} id={shared[1]}/>;
  if (desktop && path === '/chats') return <main className="chats-page"><ChatList path={path} roomy/></main>;
  if (path === '/director' || (desktop && path === '/')) return <Home/>;
  if (path === '/sessions') return <Sessions/>;
  if (desktop && path === '/library') return <Library/>;
  if (path === '/workflows' || path === '/activity') return <Workflows/>;
  if (path === '/') return <Work/>;
  if (desktop && path === '/welcome') return <Start onFinish={finishSetup}/>;
  if (path === '/welcome') return <Welcome onFinish={finishSetup}/>;
  if (path === '/setup') return <Setup/>;
  if (path === '/setup/keyboard') return <Keyboard/>;
  if (path === '/setup/integrations') return <Integrations/>;
  if (desktop && path === '/setup/profiles') return <Profiles/>;
  if (desktop && path === '/setup/devices') return <Devices/>;
  if (path === '/brain') return <Brain/>;
  if (run) {
    const panel = desktop && path.startsWith('/chat/') && new URLSearchParams(location.search).get('panel');
    if (['chat', 'diff', 'browser', 'files', 'checks'].includes(panel)) return <DetachedPanel key={path} id={run[1]} panel={panel}/>;
    return <Run id={run[1]}/>;
  }
  if (path === '/admin') return <Admin/>;
  if (path === '/admin/projects') return <Projects/>;
  if (path === '/admin/projects/new') return <ProjectForm key="new"/>;
  if (project) return <ProjectForm key={project[1]} id={project[1]}/>;
  return <main className="page"><h1>Page not found</h1><Link href="/">Return to your work</Link></main>;
}

function useFirstRun(path) {
  const { state, loaded } = useWorkspace(), [finished, setFinished] = useState(false), [revealing, setRevealing] = useState(false);
  useEffect(() => { if (loaded && state.setupNeeded && !finished && path === '/') navigate('/welcome', { replace: true }); }, [loaded, state.setupNeeded, finished, path]);
  return { revealing, finish: () => { setFinished(true); setRevealing(true); }, revealed: () => setRevealing(false) };
}

const movedSettingsTabs = { providers: 'providers', connectors: 'connectors', models: 'models', 'local-models': 'models' };

function redirectMovedSettings() {
  if (location.pathname === '/setup' && location.hash === '#sharing') return history.replaceState(history.state, '', '/setup/profiles');
  const moved = location.pathname === '/setup' && movedSettingsTabs[location.hash.slice(1)];
  if (moved) history.replaceState(history.state, '', `/setup/integrations#${moved}`);
}

// The page of one chat on another device, without the rest of the app around it.
function FramedApp() {
  const { state, loaded } = useWorkspace(), path = usePath(), { rows } = useChats(), { send } = useBoardAction();
  useCurrentChat(rows, path, send);
  if (!loaded) return <main className="desk-empty" role="status">Connecting to dispatch…</main>;
  return <div className="desktop-shell">{route(path, null, state.desktop)}</div>;
}

function App() {
  const { state, loaded } = useWorkspace();
  const path = usePath(), firstRun = useFirstRun(path);
  useAttention();
  if (!loaded && (path.startsWith('/chat/') || ['/', '/sessions', '/director', '/workflows', '/activity'].includes(path))) return <main className="desk-empty" role="status">Connecting to dispatch…</main>;
  if (state.desktop && path === '/welcome' && !loaded) return <main className="desk-empty" role="status">Connecting to dispatch…</main>;
  const page = route(path, firstRun.finish, state.desktop), welcoming = path === '/welcome';
  if (state.desktop && path === '/sessions' && new URLSearchParams(location.search).has('id')) return <div className="desktop-shell">{page}</div>;
  return <>
    {state.desktop && !welcoming ? <div className="desktop-shell"><DesktopNav path={path}/>{page}<JoinRequests/><WhatsNew/></div>
      : <>{!welcoming && <AppHeader path={path}/>}{page}{state.desktop && <JoinRequests/>}<WhatsNew/></>}
    {firstRun.revealing && <SetupReveal onDone={firstRun.revealed}/>}
  </>;
}

redirectMovedSettings();
passShortcuts();
createRoot(document.getElementById('root')).render(<ThemeProvider><PreferencesProvider><WorkspaceProvider>{framed ? <FramedApp/> : <App/>}<OpeningReveal/><TooltipLayer/></WorkspaceProvider></PreferencesProvider></ThemeProvider>);
