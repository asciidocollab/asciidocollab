import { AlertTriangle, Info } from 'lucide-react';
import { cn } from '@/lib/utilities';

interface NoteProperties {
  /** A warning is about something that does not work as written. */
  tone?: 'info' | 'warning';
  /** Set for the answer to something the member just did. */
  role?: 'alert';
  children: React.ReactNode;
}

/** A sentence about what is above it. */
export function Note({ tone = 'info', role, children }: NoteProperties): React.JSX.Element {
  const Icon = tone === 'info' ? Info : AlertTriangle;
  return (
    <div role={role} className={cn('mt-1 flex items-start gap-1.5 text-xs', tone === 'info' ? 'text-muted-foreground' : 'text-[hsl(var(--warning))]')}>
      <Icon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}
