import { useEffect, useState } from 'react';
import { Notice, NoticeAction } from '@/components/ui/notice';
import { api, navigate, preference, savePreference } from '@/lib/workspace';
import { formatBytes } from '../../../src/storage-plan.mjs';

const dismissalKey = 'dispatch-disk-alert-dismissed-until', checkMs = 10 * 60_000, quietMs = 24 * 3_600_000;

export function useLowDisk(enabled) {
  const [disk, setDisk] = useState(null);
  useEffect(() => {
    if (!enabled) { setDisk(null); return; }
    const check = () => api('/api/storage/disk').then(setDisk, () => {});
    check();
    const timer = setInterval(check, checkMs);
    return () => clearInterval(timer);
  }, [enabled]);
  return disk?.low ? disk : null;
}

export function DiskAlert({ disk }) {
  const [until, setUntil] = useState(() => Number(preference(dismissalKey, '0')));
  if (!disk || until > Date.now()) return null;
  const dismiss = () => { const next = Date.now() + quietMs; savePreference(dismissalKey, String(next)); setUntil(next); };
  return <Notice kind="caution" className="disk-alert" title={`Only ${formatBytes(disk.freeBytes)} free on this device`} dismissLabel="Remind me tomorrow" onDismiss={dismiss}
    actions={<NoticeAction kind="caution" onClick={() => navigate('/setup#storage')}>Free up space</NoticeAction>}>Chats and tools stop working when the disk is full.</Notice>;
}
