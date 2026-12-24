import { pathNow, there } from '@/lib/there.mjs';
import { useChatTerminal } from '@/components/run/ChatTerminal';
import { IconButton } from '@/components/IconButton';
import { FilesTile } from '@/components/run/FilesTile';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Folder, X, FileText, BookOpen, FlaskConical, Gamepad2, Globe, Images, ListTree, MessageSquare, Puzzle, Server, LayoutGrid } from 'lucide-react';
import { connectorIcon } from '@/components/ConnectorIcon';
import { ExtensionFrame } from '@/components/ExtensionFrame';
import { WidgetTile, chatWidgets } from '@/components/widgets/WidgetTile';
import { GroupOffer } from '@/components/chats/GroupOffer';
import { RunHeader } from '@/components/run/RunHeader';
import { UsageRecovery } from '@/components/run/UsageRecovery';
import { TileLayout } from '@/components/run/TileLayout';
import { ChatTile, hasPendingDecision } from '@/components/run/ChatTile';
import { QuestionBar } from '@/components/run/QuestionBar';
import { GamesTile } from '@/components/run/games/GamesTile';
import { DiffTile } from '@/components/run/DiffTile';
import { ChecksTile } from '@/components/run/ChecksTile';
import { useSubChats } from '@/components/run/SubChats';
import { TimelineTile } from '@/components/run/TimelineTile';
import { BrowserTile } from '@/components/run/LiveBrowser';
import { BackendTile } from '@/components/run/BackendTile';
import { GuideTile, useChatGuides } from '@/components/run/Guide';
import { RunDrawer } from '@/components/run/RunDrawer';
import { RunReview } from '@/components/run/RunReview';
import { Lightbox } from '@/components/run/Artifacts';
import { attachImage } from '@/components/work/Attachments';
import { appendReference } from '@/components/run/RunComposer';
import { useRunStream, useNow, useRunHistory, useLiveDiff, useDraft } from '@/lib/run-hooks';
import { conversationElapsed, runDurations, runElapsed } from '@/lib/run-time.mjs';
import { useTiles, useMediaQuery } from '@/lib/tiles';
import { usePreference } from '@/lib/server-preferences';
import { matches, tileIndex, usesCommandModifier } from '@/lib/keybinds.mjs';
import { shortcutLabel, usePreferences } from '@/lib/preferences';
import { api, Link, navigate, useWorkspace, terminal } from '@/lib/workspace';
import { latestRun } from '../../src/conversations.mjs';
import { plainMessage, readMessage } from '../../src/agent-message.mjs';
import { blockedQuestionOf } from '@/lib/question.mjs';
import { openNetworkAsk, networkQuestion } from '../../src/network-ask.mjs';
import { reviewableChange } from '../../src/run-review.mjs';
import { lineReference } from '@/lib/diff.mjs';
import { diffWanted, layoutPolicy, relevantTiles } from '@/lib/run-layouts.mjs';
import { useBrowserFocus, useDecisionFocus, useDiffFocus } from '@/lib/run-layout-hooks';
import { hashStep } from '@/lib/timeline.mjs';

export function blockedQuestion(run) {
  if (openNetworkAsk(run)) return networkQuestion(run.networkAsk);
  if (run.status !== 'blocked') return null;
  const text = plainMessage(run.question) || readMessage(run.summary).question;
  return text ? blockedQuestionOf(text, run.plan) : null;
}

const editable = target => target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable]'));

function useTileShortcuts(available, layout, compact, keybinds, shells) {
  const press = useEffectEvent(event => {
    if (event.defaultPrevented || event.target.closest?.('[role=dialog], [role=alertdialog]')) return;
    if (event.key === 'Escape' && layout.full && !editable(event.target)) { layout.exitFull(); return; }
    const typing = editable(event.target);
    if (!compact && matches(event, keybinds.fullScreen) && (usesCommandModifier(keybinds.fullScreen) || !typing)) { event.preventDefault(); layout.toggleFull(); return; }
    const tile = available[tileIndex(event, keybinds.tileFocus)];
    if (!tile) return;
    event.preventDefault();
    if (tile === 'terminal') return shells.focus();
    compact && !layout.full && tile !== 'walkthrough' ? layout.focus(tile) : layout.show(tile);
  });
  useEffect(() => {
    const key = event => press(event);
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, []);
}

// The result lives in the drawer, so a run that finishes while watched opens it once; closing it sticks. On a phone the drawer covers the chat, so it only opens on request.
function useOpenOnFinish(done, compact, reviewing, setDrawer) {
  const wasDone = useRef(done);
  useEffect(() => { if (done && !wasDone.current && !compact && !reviewing) setDrawer(current => current ?? 'auto'); wasDone.current = done; }, [done, compact, reviewing, setDrawer]);
  useEffect(() => { if ((compact || reviewing) && hashStep(location.hash, '') === null) setDrawer(current => current === 'auto' ? null : current); }, [compact, reviewing, setDrawer]);
}

// A reply is stored as a new run, but a chat is one page: it always shows the latest turn unless an earlier one was opened on purpose.
function useLatestTurn(run, runs) {
  const latest = latestRun(runs, run).id;
  useEffect(() => {
    if (latest !== run.id && !new URLSearchParams(location.search).has('turn') && hashStep(location.hash, run.id) === null) navigate(`/runs/${latest}`, { replace: true });
  }, [run.id, latest]);
}

// A guide made while the chat is open appears beside it once. One made earlier waits behind its card.
function useGuideArrival(version, arrive) {
  const known = useRef(version), opened = useRef(false), show = useEffectEvent(arrive);
  useEffect(() => {
    if (version && version !== known.current && opened.current) show();
    known.current = version;
    const settle = setTimeout(() => { opened.current = true; }, 1500);
    return () => clearTimeout(settle);
  }, [version]);
}

function RunWorkspace({ run, setRun, mode }) {
  const { state } = useWorkspace(), { history } = useRunHistory(run.id), policy = layoutPolicy(mode);
  useLatestTurn(run, state.runs);
  const done = terminal.has(run.status), reviewing = reviewableChange(run), now = useNow(!done), compact = useMediaQuery('(max-width: 899px)');
  const browsed = (run.stepSummary?.browser ?? 0) > 0, driving = ['implementing', 'repairing'].includes(run.status) && browsed;
  const [hasChanges, setHasChanges] = useState(false), [playing, setPlaying] = useState(false);
  const workspaceTiles = relevantTiles(policy, { canDiff: Boolean(run.baseSha), hasChanges, checks: Boolean(run.checks.length || run.artifacts.length || run.reviews?.length || state.desktop && run.delivery?.pr), driving, browsed, backend: (run.stepSummary?.backend ?? 0) > 0 });
  const contributed = (state.extensions ?? []).filter(view => view.kind === 'run' && view.projects.some(project => project.id === run.projectId)).map(view => ({ view, tile: `extension/${view.connector}/${view.id}` }));
  const widgets = chatWidgets(state, [run.id, ...history.map(item => item.id)]), widgetVersion = widgets[0]?.updatedAt;
  const guides = useChatGuides([run, ...history]), guideVersion = guides[0]?.artifact.id, [guideKey, setGuideKey] = useState(null);
  const extra = state.desktop ? [
    ...(run.baseSha ? ['files'] : []),
    ...(browsed && !workspaceTiles.includes('browser') ? ['browser'] : []),
    ...(!run.supersededBy && run.kind !== 'landing' ? ['terminal'] : []),
    ...(run.stepCount ? ['activity'] : []),
    ...([run, ...history].some(item => item.subagents?.length) ? ['subchats'] : []),
    ...(widgets.length ? ['widget'] : []),
  ] : [];
  const available = [...workspaceTiles, ...extra, ...(guides.length ? ['guide'] : []), ...(reviewing ? ['walkthrough'] : []), ...contributed.map(({ tile }) => tile)];
  const layout = useTiles(available, mode, reviewing && !state.desktop ? run.id : null, guides[0]?.runId === run.id ? 'guide' : 'walkthrough'), watchDiff = policy.diff !== 'manual' && !hasChanges;
  useEffect(() => {
    if (state.desktop && !layout.isOpen('chat')) layout.open('chat');
  }, [run.id, state.desktop]);
  useEffect(() => { if (widgetVersion && !compact) layout.open('widget'); }, [widgetVersion]);
  const openGuide = key => { setGuideKey(key); layout.show('guide'); if (compact) layout.enterFull('guide'); };
  useGuideArrival(guideVersion, () => { setGuideKey(null); if (!compact) layout.open('guide'); });
  const live = useLiveDiff(run.id, run, Boolean(run.baseSha) && (watchDiff || layout.isOpen('diff') || layout.isOpen('files')));
  useEffect(() => setHasChanges(Boolean(live.diff?.diff?.trim())), [live.diff]);
  const [timelineOpen, setTimelineOpen] = useState(() => hashStep(location.hash, run.id) !== null), hasTimeline = done && Boolean(run.stepCount);
  const [drawer, setDrawer] = useState(() => done && (hashStep(location.hash, run.id) !== null || !state.desktop && !compact && !reviewing) ? 'auto' : null), [preview, setPreview] = useState(null), [draft, setDraft] = useDraft(`dispatch-followup-${run.id}`), composerRef = useRef(null);
  const [error, setError] = useState('');
  const answerRef = useRef(null);
  const focusMode = usePreference('runs.tileFocus'), strokeMode = usePreference('runs.tileStroke'), { keybinds } = usePreferences(), fullKey = shortcutLabel(keybinds.fullScreen);
  const shells = useChatTerminal(run, layout, compact, compact && drawer);
  const subChats = useSubChats(run, history, layout, compact);
  useTileShortcuts(available, layout, compact, keybinds, shells);
  useOpenOnFinish(done, compact, reviewing || state.desktop, setDrawer);
  const request = run.interactions?.find(item => item.status === 'pending'), question = blockedQuestion(run), decision = request?.id ?? question?.question ?? null;
  const barred = policy.question === 'bar' && hasPendingDecision(run, request, question);
  useBrowserFocus({ runId: run.id, driving, said: run.events.findLast(event => event.kind === 'message')?.id ?? null, decision, layout, compact, policy, busy: playing });
  useDecisionFocus({ decision, layout, compact, policy });
  useDiffFocus({ wanted: diffWanted(policy, run.status, hasChanges), layout, compact, policy });
  useEffect(() => { const key = event => { if (event.key === 'Escape') setDrawer(null); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, []);
  const reference = useCallback((text, image) => {
    const problem = image && attachImage(answerRef.current?.attachments ?? `run:${run.id}`, image);
    if (problem) return problem;
    if (answerRef.current) answerRef.current(text); else setDraft(current => appendReference(current, text));
    if (layout.full) layout.show('chat'); else if (!layout.isOpen('chat')) layout.focus('chat');
    requestAnimationFrame(() => composerRef.current?.focus());
  }, [layout, setDraft, run.id]);
  const referenceLine = useCallback(line => reference(lineReference(line)), [reference]);
  const elapsed = runElapsed(run, done, now), totalElapsed = conversationElapsed(run, history, done, now), durations = history.length ? runDurations(run, history, done, now) : null;
  const cancel = async () => { try { setRun(await api(`/api/runs/${run.id}/cancel`, {})); } catch (failure) { setError(failure.message); } };
  const fromDrawer = action => (...args) => { action(...args); if (compact) setDrawer(null); };
  const selectTile = tile => layout.full ? layout.show(tile) : layout.focus(tile);
  const continueTask = () => {
    setDrawer(null); selectTile('chat');
    requestAnimationFrame(() => (question ? document.querySelector('.run-page [aria-label="Answer choices"] button') : composerRef.current)?.focus());
  };
  const showChecks = () => { setDrawer(null); selectTile('checks'); };
  const openTimeline = () => { setTimelineOpen(true); setDrawer('manual'); };
  const timeline = () => <TimelineTile run={run} live={false} earlierRuns={history} labels={state.labels} traceViewer={state.traceViewer === true} onOpenArtifact={setPreview} onReference={fromDrawer(reference)} onDiff={fromDrawer(() => selectTile('diff'))}/>;
  const tiles = {
    ...Object.fromEntries(contributed.map(({ view, tile }) => [tile, {
      title: view.title, icon: connectorIcon(view.icon, Puzzle), labelled: true, className: 'is-framed', render: () => <ExtensionFrame view={view} scope={{ runId: run.id }} onReference={run.supersededBy ? undefined : reference}/>,
    }])),
    files: { title: 'Files', icon: Folder, render: () => <FilesTile live={live} onReference={referenceLine}/> },
    terminal: shells,
    subchats: subChats.tile,
    widget: { title: 'Widget', icon: LayoutGrid, render: () => <WidgetTile widgets={widgets}/> },
    guide: { title: 'Guide', icon: BookOpen, className: 'is-framed', render: () => <GuideTile guides={guides} chosen={guideKey} onChoose={setGuideKey} onBack={() => { layout.exitFull(); layout.focus('chat'); layout.close('guide'); }} full={layout.full === 'guide' || compact}/> },
    activity: { title: 'Activity', icon: ListTree, live: !done, render: () => <TimelineTile run={run} live={!done} earlierRuns={history} labels={state.labels} traceViewer={state.traceViewer === true} onOpenArtifact={setPreview} onReference={reference} onDiff={() => selectTile('diff')}/> },
    walkthrough: { title: 'Walkthrough', icon: Images, bare: true, render: () => <iframe className="walkthrough-frame" title="Walkthrough report" sandbox="allow-downloads" src={there(`/api/runs/${run.id}/walkthrough?embed=1`)}/> },
    chat: { title: 'Chat', icon: MessageSquare, render: () => <ChatTile onSubChat={state.desktop ? subChats.open : undefined} onGuide={openGuide} run={run} history={history} labels={state.labels} request={request} question={question} draft={draft} setDraft={setDraft} composerRef={composerRef} answerRef={answerRef} onUpdate={setRun} onOpenArtifact={setPreview} activity={policy.activity} decisionElsewhere={barred}/> },
    diff: { title: 'Diff', icon: FileText, live: !done, render: () => <DiffTile run={run} live={live} onReference={referenceLine}/> },
    checks: { title: 'Checks', icon: FlaskConical, render: () => <ChecksTile run={run} onOpenArtifact={setPreview} onTimeline={hasTimeline ? openTimeline : undefined}/> },
    browser: { title: state.desktop ? 'Preview' : 'Browser', icon: Globe, live: true, bare: layout.full === 'browser', render: () => <BrowserTile run={run} full={layout.full === 'browser'} onFull={() => layout.toggleFull('browser')} onOpenArtifact={setPreview}/> },
    backend: { title: 'Backend', icon: Server, live: !done, render: () => <BackendTile run={run}/> },
    games: { title: 'Games', icon: Gamepad2, render: () => <GamesTile paused={Boolean(decision)} onPlaying={setPlaying}/> },
  };
  if (state.desktop) for (const tile of ['chat', 'diff', 'checks', 'files', 'browser']) {
    tiles[tile].detach = '/chat/' + run.id + '?panel=' + tile;
  }
  return <main className={`run-page ${drawer ? 'has-drawer' : ''}`} data-run-id={run.id}>
    <RunHeader run={run} labels={state.labels} elapsed={totalElapsed} done={done} tiles={tiles} available={available} layout={layout} compact={compact} drawer={drawer} onDrawer={setDrawer} onCancel={cancel}/>
    {state.desktop && <GroupOffer key={run.id} runId={run.id}/>}
    <UsageRecovery run={run} onUpdate={setRun}/>
    {reviewing && <RunReview run={run} onChecks={available.includes('checks') ? showChecks : null} decision={Boolean(question)} onContinue={!run.supersededBy && !run.handingOff && !run.worktreeRemovedAt && run.sessionId ? continueTask : null}/>}
    {error && <p className="error run-error" role="alert">{error}</p>}
    {shells.error && <div className="error run-error shell-error" role="alert">{shells.error}<IconButton label="Dismiss terminal error" icon={X} onClick={shells.clear}/></div>}
    {barred && <QuestionBar run={run} request={request} question={question} onUpdate={setRun} onOpenArtifact={setPreview} answerRef={answerRef}/>}
    <div className="run-body"><TileLayout tiles={tiles} layout={layout} compact={compact} focusMode={focusMode} stroke={strokeMode === 'on'} fullKey={fullKey}/><RunDrawer open={Boolean(drawer)} focus={drawer === 'manual'} onClose={() => setDrawer(null)} run={run} elapsed={elapsed} totalElapsed={totalElapsed} durations={durations} done={done} onUpdate={setRun} timeline={hasTimeline ? timeline : null} timelineOpen={timelineOpen} onTimelineOpen={setTimelineOpen}/></div>
    <Lightbox preview={preview} onClose={() => setPreview(null)} onReference={reference} onNavigate={setPreview}/>
  </main>;
}

export function Run({ id }) {
  const { state, loaded } = useWorkspace(), { run, setRun, error } = useRunStream(id), { layout } = usePreferences();
  if (!run || !loaded) return <main className="page"><Link href="/">← All work</Link><h1>{loaded && !state.runs.some(item => item.id === id) ? 'Run not found' : 'Loading your run…'}</h1>{error && <p className="error">{error}</p>}</main>;
  return <RunWorkspace key={layout} run={run} setRun={setRun} mode={layout}/>;
}
