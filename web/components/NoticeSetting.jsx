import { useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { IconButton } from '@/components/IconButton';
import { Problem } from '@/components/ui/notice';
import { allowNotices, noticesAllowed, usesBrowserNotices } from '@/lib/notices';
import { setPreference, usePreference } from '@/lib/server-preferences';

export function NoticeSetting() {
  const wanted = usePreference('attention.notify') === 'on', [allowed, setAllowed] = useState(noticesAllowed), [problem, setProblem] = useState('');
  if (!usesBrowserNotices()) return null;
  const on = wanted && allowed;
  const turnOff = () => { setProblem(''); setPreference('attention.notify', 'off'); };
  const turnOn = async () => {
    const refusal = await allowNotices();
    setProblem(refusal);
    setAllowed(noticesAllowed());
    if (!refusal) setPreference('attention.notify', 'on');
  };
  return <>
    <div className="setting-row"><span>Browser notifications</span><div className="segmented" role="group" aria-label="Browser notifications">
      <IconButton label="No browser notifications" icon={BellOff} aria-pressed={!on} onClick={turnOff}/>
      <IconButton label="Notify when something needs you and dispatch is not in front" icon={Bell} aria-pressed={on} onClick={turnOn}/>
    </div></div>
    <Problem className="mb-3">{problem}</Problem>
  </>;
}
