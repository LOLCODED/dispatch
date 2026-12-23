import { ArrowRight } from 'lucide-react';
import { Link } from '@/lib/workspace';
import { Logo } from '@/components/Logo';

const numbers = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export const AllWork = () => <Link className="all-work" href="/#tasks">View all work <ArrowRight size={15}/></Link>;

export function Briefing({ brief, connected, listed, elsewhere = 0 }) {
  const { decisions, counts, background } = brief;
  const count = decisions.length + elsewhere;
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
    {decisions.length > 0 && !listed && <Link className="all-work" href="/#attention">See what needs you <ArrowRight size={15}/></Link>}
    {background > 0 && !listed && <Link className="background-work" href="/#tasks">{background} in progress</Link>}
  </section>;
}
