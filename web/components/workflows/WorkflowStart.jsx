import { AlarmClock, Globe, Hourglass, Inbox, MessageSquare, Settings2, Sunrise } from 'lucide-react';
import { WorkspacePicker } from '@/components/DesktopWorkspace';
import { Button } from '@/components/ui/button';
import { StartLine, StartScreen, StartTile, StartTiles } from '@/components/ui/start-screen';
import { newChat } from '@/lib/chat-list';
import { draftChat } from '@/lib/starters';

const examples = [
  { label: 'When a job ends', icon: Hourglass, prompt: 'Run the tests in the background. When they are done, go through what failed.' },
  { label: 'At a set time', icon: AlarmClock, prompt: 'Tomorrow at 9:00, go through my open chats and tell me what to do first.' },
  { label: 'Every morning', icon: Sunrise, prompt: 'Every weekday at 8:30, tell me what is still open and what needs me today.' },
  { label: 'New review or ticket', icon: Inbox, prompt: 'Every weekday at 9:00, 12:00 and 16:00, look for new reviews on my pull requests and new tickets for me. Only tell me when there is something new.' },
  { label: 'When a site is down', icon: Globe, prompt: 'Every 2 hours, check whether https://example.com is up. Only tell me when it is down.' },
];
const prompts = examples.map(({ prompt }) => prompt);

export function WorkflowStart({ workspace, onSetUp }) {
  const { scope = null, groups } = workspace;
  return <StartScreen title="Start a workflow" level="h1">
    <StartLine><Button type="button" variant="outline" className="start-chat" onClick={() => newChat(scope)}><MessageSquare aria-hidden="true"/>Say it in a chat</Button><span>or begin with an example</span></StartLine>
    {groups.length > 0 && <StartLine><span>in</span><WorkspacePicker workspace={workspace}/></StartLine>}
    <StartTiles label="Examples" columns={3}>
      {examples.map(({ label, icon, prompt }) => <StartTile key={label} icon={icon} label={label} hint={`“${prompt}”`} onPress={() => draftChat({ scope, prompt, instead: prompts })}/>)}
      <StartTile more icon={Settings2} label="Set it up yourself" hint="Choose the times, the type and what it may do" onPress={onSetUp}/>
    </StartTiles>
  </StartScreen>;
}
