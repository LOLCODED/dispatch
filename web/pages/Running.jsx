import { useState } from 'react';
import { Laptop, Server } from 'lucide-react';
import { Pager, SearchInput, usePage } from '@/components/ListControls';
import { JobRows } from '@/components/run/Jobs';
import { Button } from '@/components/ui/button';
import { useDevices } from '@/lib/devices';
import { filters, shownJobs } from '@/lib/jobs.mjs';
import { useRunningJobs } from '@/lib/running-jobs';
import { Link } from '@/lib/workspace';

const pageSize = 50;

function Device({ name, server, jobs }) {
  const Icon = server ? Server : Laptop;
  return <section className="running-device" aria-label={name}><h2><Icon size={16} aria-hidden="true"/><span>{name}</span><small>{jobs.length}</small></h2>
    <JobRows jobs={jobs} first={8} describe={job => job.href && <small><Link href={job.href}>{job.chatTitle}</Link></small>}/></section>;
}

export function Running() {
  const all = useRunningJobs(), { servers } = useDevices(), [filter, setFilter] = useState(null), [query, setQuery] = useState('');
  const found = shownJobs(all, { filter, query }), paged = usePage(found, pageSize, filter + query), devices = [...new Set(paged.items.map(job => job.device))], now = new Date();
  return <main className="page running-page"><h1>Running</h1>
    <SearchInput value={query} onChange={setQuery} label="Find a job" placeholder="Find a job or chat…"/>
    <div className="running-filters" role="group" aria-label="Show">{filters.map(({ id, label, shows }) => <Button key={id} type="button" size="sm" variant={filter === id ? 'secondary' : 'outline'} aria-pressed={filter === id} onClick={() => setFilter(filter === id ? null : id)}>{label} {all.filter(job => shows(job, now)).length}</Button>)}</div>
    {devices.map(device => <Device key={device} name={device} server={servers.some(item => item.name === device && item.staysOn)} jobs={paged.items.filter(job => job.device === device)}/>)}
    {!found.length && <p className="muted">{query || filter ? 'No job matches.' : 'Nothing is running in the background. Ask for something long, such as a backup, and it shows up here.'}</p>}
    <Pager paged={paged}/>
  </main>;
}
