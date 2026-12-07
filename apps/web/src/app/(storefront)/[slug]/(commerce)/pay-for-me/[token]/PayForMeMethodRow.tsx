'use client';

export function ScheduleTile({
  selected,
  onSelect,
  title,
  subtitle,
  icon,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
}) {
  return (
    <label
      className={`flex cursor-pointer flex-col items-start gap-1.5 rounded-2xl border p-4 text-left transition-all ${
        selected
          ? 'border-store-primary bg-store-primary/5 ring-2 ring-store-primary/20'
          : 'border-store-border bg-store-background hover:border-store-primary/40'
      }`}
    >
      <input
        type="radio"
        name="pay-for-me-schedule"
        checked={selected}
        onChange={onSelect}
        className="sr-only"
      />
      <span className="flex items-center gap-2 text-sm font-bold text-store-background-text">
        {icon}
        {title}
      </span>
      <span className="text-xs text-store-background-text/65">{subtitle}</span>
    </label>
  );
}

export function MethodRow({
  selected,
  onSelect,
  title,
  subtitle,
  badge,
  icon,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  subtitle: string;
  badge?: string;
  icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`flex w-full items-center gap-3.5 rounded-2xl border p-3.5 text-left transition-all ${
        selected
          ? 'border-store-primary bg-store-primary/5 ring-2 ring-store-primary/20'
          : 'border-store-border bg-store-background hover:border-store-primary/40'
      }`}
    >
      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-store-secondary">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-store-background-text">
            {title}
          </span>
          {badge && (
            <span className="rounded-full bg-store-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-store-primary">
              {badge}
            </span>
          )}
        </div>
        <p className="text-xs text-store-background-text/65">{subtitle}</p>
      </div>
    </button>
  );
}
