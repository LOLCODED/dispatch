import { useEffect, useRef } from 'react';
import { attentionOf, attentionTitle, attentionIcon, newAskKind, newAskTitle, newNotice } from '@/lib/attention.mjs';
import { showNotice } from '@/lib/notices';
import { playPing } from '@/lib/ping';
import { prefersReducedMotion } from '@/lib/motion';
import { reportAttention } from '@/lib/shell.mjs';
import { usePreferences } from '@/lib/preferences';
import { usePreference } from '@/lib/server-preferences';
import { useWorkspace } from '@/lib/workspace';

const baseTitle = document.title, icon = document.querySelector('link[rel="icon"]'), baseIcon = icon?.href ?? '';
const flashEvery = 1000;

function useTabIcon(decisions) {
  useEffect(() => {
    if (!icon) return;
    let flashed = false, timer = null;
    const draw = next => { flashed = next; icon.href = attentionIcon(baseIcon, decisions, flashed); };
    const follow = () => {
      clearInterval(timer);
      draw(false);
      if (decisions > 0 && document.hidden && !prefersReducedMotion()) timer = setInterval(() => draw(!flashed), flashEvery);
    };
    follow();
    document.addEventListener('visibilitychange', follow);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', follow); };
  }, [decisions]);
}

export function useAttention() {
  const { state, loaded } = useWorkspace(), { attentionSound, attentionVolume } = usePreferences(), notify = usePreference('attention.notify') === 'on', seen = useRef(null);
  const attention = attentionOf(state), { decisions, asks, titles } = attention, title = attentionTitle(baseTitle, attention);
  useEffect(() => { document.title = title; }, [title]);
  useTabIcon(decisions);
  useEffect(() => {
    if (!loaded) return;
    const kind = newAskKind(seen.current, asks), notice = newNotice(seen.current, asks, attention);
    if (attentionSound && kind) playPing(attentionVolume, kind);
    if (notify && notice && !document.hasFocus()) showNotice(notice);
    if (state.desktop) reportAttention({ decisions, alert: newAskTitle(seen.current, asks, titles) });
    seen.current = asks;
  }, [loaded, state]);
}
