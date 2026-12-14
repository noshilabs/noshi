// crash-ui — when something happened, as people say it. Within the hour and a half, the minutes; the same day, the
// hours; the day before, "yesterday"; within the week, the days; and after that its date. Never "about 49 hours ago".

const DAY_MS = 86_400_000;
/** The day a moment falls on, as the person's own calendar has it, counted in days. */
const dayOf = (time: number): number => {
  const d = new Date(time);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
};

/** "about 5 minutes ago", "yesterday", "3 days ago", "12 November"; null for no time. */
export function ago(at: string | null | undefined, now = Date.now()): string | null {
  const then = at ? Date.parse(at) : Number.NaN;
  if (Number.isNaN(then)) return null;
  const seconds = Math.max(0, (now - then) / 1000);
  if (seconds < 50) return 'under a minute ago';
  const minutes = Math.round(seconds / 60);
  if (minutes <= 1) return 'about a minute ago';
  if (minutes < 90) return `about ${minutes} minutes ago`;
  const days = dayOf(now) - dayOf(then);
  if (days <= 0) return `about ${Math.round(minutes / 60)} hours ago`;
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  const date = new Date(then);
  const year = date.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year });
}
