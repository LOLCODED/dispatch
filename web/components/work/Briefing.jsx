import { ArrowRight, ChevronRight, CircleAlert, GitPullRequest, MessageCircleQuestion } from 'lucide-react';
import { Link } from '@/lib/workspace';
import { askOf } from '@/lib/board.mjs';
import { Logo } from '@/components/Logo';

const numbers = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export const AllWork = () => <Link className="all-work" href="/#tasks">View all work <ArrowRight size={15}/></Link>;

export function Briefing({ brief, connected }) {
  const { decisions, counts, background } = brief;
  const count = decisions.length;
  const report = [
    counts.findings && `${counts.findings} with findings`,
    counts.incomplete && `${counts.incomplete} incomplete`,
    counts.clear && `${counts.clear} reported no findings`,
    counts.unknown && `${counts.unknown} unclassified`,
  ].filter(Boolean);
  return <section className="home-brief" aria-label="Briefing">
    <Logo className="home-mark"/>
    <h1>{count ? count === 1 ? 'One item needs you.' : `${numbers[count] ?? count} items need you.` : 'What’s next?'}</h1>
    <p>{!connected ? 'Offline · Showing the last update.' : report.length ? 'Reviews · ' + report.join(' · ') :
      count ? 'Here’s where your input can help.' : 'Nothing needs your attention.'}</p>
    {count > 0 && <div className="home-decisions">
      {decisions.slice(0, 3).map(({ key, title, latest, linked, outcome }) => {
        const ask = askOf(latest);
        const Icon = latest.pendingRequest ? MessageCircleQuestion : linked.length || latest.delivery?.pr || outcome ? GitPullRequest : CircleAlert;
        const reason = latest.pendingRequest || latest.question ? ask.text : linked[0] ||
          (outcome === 'incomplete' ? 'Review incomplete' : outcome === 'findings' ? latest.excerpt : ask.text);
        return <Link key={key} href={'/runs/' + latest.id}>
          <Icon size={21}/><span><strong>{reason || title}</strong>
            <small>{[latest.project?.name, reason && reason !== latest.title && latest.title, linked.length > 1 && '+' + (linked.length - 1) + ' more'].filter(Boolean).join(' · ')}</small>
          </span><ChevronRight size={17}/>
        </Link>;
      })}
      {count > 3 && <Link href="/#attention">{count - 3} more items need attention <ArrowRight size={14}/></Link>}
    </div>}
    {background > 0 && <Link className="background-work" href="/sessions?live=1">{background} in progress</Link>}
    {count > 0 && <AllWork/>}
  </section>;
}
