import { useMemo } from 'react';
import { Markdown } from '@/components/Markdown';
import { SavedForLater } from '@/components/run/SavedForLater';
import { StillToCheck, TestedList, YourTurn } from '@/components/ui/results';
import { readMessage } from '../../src/agent-message.mjs';

export const MessageResults = ({ message, saved }) => <><TestedList proofs={message.proofs}/><YourTurn items={message.yours}/>{saved && message.remaining.length > 0 ? <SavedForLater task={saved} items={message.remaining}/> : <StillToCheck items={message.remaining}/>}</>;

// The only way an agent's words reach the screen: its prose as Markdown, and what it tested as a list.
export function AgentText({ children, streaming = false, results = true, saved, className }) {
  const message = useMemo(() => readMessage(children, { streaming }), [children, streaming]);
  return <>{message.prose && <Markdown className={className} streaming={streaming}>{message.prose}</Markdown>}{results && <MessageResults message={message} saved={saved}/>}</>;
}
