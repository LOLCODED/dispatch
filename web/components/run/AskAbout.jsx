import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Problem } from '@/components/ui/notice';
import { PopoverContent } from '@/components/ui/popover';
import { useAction } from '@/lib/use-action';
import './ask-about.css';

export function AskAbout({ name, ideas, onSay, onDone }) {
  const [words, setWords] = useState(''), { busy, error, perform } = useAction();
  const say = text => text.trim() && perform(async () => { await onSay(text.trim()); onDone(); });
  return <PopoverContent className="app-ask" aria-label={`Change ${name}`}>
    <strong>{name}</strong>
    <form onSubmit={event => { event.preventDefault(); say(words); }}>
      <Input autoFocus aria-label="What should change?" placeholder="What should change?" value={words} maxLength={2000} onChange={event => setWords(event.target.value)}/>
      <IconButton type="submit" variant="default" label="Send" icon={ArrowUpRight} disabled={busy || !words.trim()}/>
    </form>
    <div className="app-ideas">{ideas.map(idea => <Button key={idea} type="button" size="sm" variant="outline" disabled={busy} onClick={() => say(idea)}>{idea}</Button>)}</div>
    <Problem>{error}</Problem>
  </PopoverContent>;
}
