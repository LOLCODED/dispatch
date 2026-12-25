import { cn } from '@/lib/utils';
import './skeleton.css';

export const Skeleton = ({ width, className }) => <span className={cn('skeleton', className)} style={width && { width }} aria-hidden="true"/>;

export function SkeletonLines({ label, lines }) {
  return <div className="skeleton-lines" role="status" aria-label={label}>{Array.from({ length: lines }, (_, index) => <Skeleton key={index} width={`${80 - index * 23 % 55}%`}/>)}</div>;
}
