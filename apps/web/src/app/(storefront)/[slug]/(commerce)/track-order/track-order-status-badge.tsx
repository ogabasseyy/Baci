import { ThemedBadge } from '@/components/themed';

export function TrackOrderStatusBadge({ status }: { status: string }) {
  const label =
    status.charAt(0).toUpperCase() + status.slice(1).replaceAll('_', ' ');
  const destructive = ['cancelled', 'failed', 'payment_failed'].includes(
    status
  );
  return (
    <ThemedBadge
      variant={destructive ? 'destructive' : 'default'}
      colorRole={status === 'delivered' ? 'primary' : 'accent'}
      className="px-4 py-1.5 rounded-full text-base font-medium"
      style={
        destructive
          ? undefined
          : {
              backgroundColor:
                'color-mix(in srgb, var(--store-accent) 10%, transparent)',
              border: 'none',
            }
      }
    >
      <span style={destructive ? undefined : { color: 'var(--store-accent)' }}>
        {label}
      </span>
    </ThemedBadge>
  );
}
