import { cn } from '@/lib/utils';
import './skeleton.css';

const across = (index, widest) => `${widest - index * 23 % 40}%`;

export const Skeleton = ({ width, className }) => <span className={cn('skeleton', className)} style={width && { width }} aria-hidden="true"/>;

// One value or badge that is still being looked up.
export const SkeletonValue = ({ label, width = 56 }) => <span className="skeleton-value" role="status" aria-label={label}><Skeleton width={width}/></span>;

export function SkeletonLines({ label, lines = 5, className }) {
  return <div className={cn('skeleton-lines', className)} role="status" aria-label={label}>{Array.from({ length: lines }, (_, index) => <Skeleton key={index} width={across(index, 85)}/>)}</div>;
}

export function SkeletonRows({ label, rows = 4, icons = false }) {
  return <div className="skeleton-rows" role="status" aria-label={label}>{Array.from({ length: rows }, (_, index) => <div key={index} className="skeleton-row">
    {icons && <Skeleton className="skeleton-mark"/>}<div><Skeleton width={across(index, 60)}/><Skeleton width={across(index, 40)}/></div><Skeleton width="48px"/>
  </div>)}</div>;
}

export const SkeletonPage = ({ label, children }) => <main className="skeleton-page" aria-busy="true">{children}<Skeleton className="skeleton-title" width="260px"/><SkeletonLines label={label} lines={7}/></main>;
