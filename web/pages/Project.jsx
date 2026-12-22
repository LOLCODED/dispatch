import { useEffect } from 'react';
import { openProject } from '@/lib/chat-list';
import { navigate } from '@/lib/workspace';

export function Project({ id }) {
  useEffect(() => { navigate('/'); openProject({ id }); }, [id]);
  return null;
}
