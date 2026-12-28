import { Logo } from '@/components/Logo';

const numbers = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

export function Briefing({ brief, connected, elsewhere = 0, failed = 0 }) {
  const { decisions, counts } = brief;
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
      count ? 'Here’s where your input can help.' : failed ? 'Some work stopped before it was done.' : 'Nothing needs your attention.'}</p>
  </section>;
}
