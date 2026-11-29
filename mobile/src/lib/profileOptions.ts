import type { AgeGroup, Badge } from '@/lib/types';

export const DAYS = [
  { id: 'mon', short: 'Mon', long: 'Monday' },
  { id: 'tue', short: 'Tue', long: 'Tuesday' },
  { id: 'wed', short: 'Wed', long: 'Wednesday' },
  { id: 'thu', short: 'Thu', long: 'Thursday' },
  { id: 'fri', short: 'Fri', long: 'Friday' },
  { id: 'sat', short: 'Sat', long: 'Saturday' },
  { id: 'sun', short: 'Sun', long: 'Sunday' },
] as const;

export const TIME_BLOCKS = [
  { id: 'morning', label: 'Morning', hours: '7am–12pm' },
  { id: 'midday', label: 'Midday', hours: '12–3pm' },
  { id: 'after_school', label: 'After school', hours: '3–6pm' },
  { id: 'evening', label: 'Evening', hours: '6–10pm' },
] as const;

export const AGE_GROUPS: { id: AgeGroup; label: string }[] = [
  { id: 'infant', label: 'Infants (under 1)' },
  { id: 'toddler', label: 'Toddlers (1–2)' },
  { id: 'preschool', label: 'Preschool (3–5)' },
  { id: 'school_age', label: 'School age (6+)' },
];

export const BADGES: Record<Badge, { label: string; icon: string }> = {
  email: { label: 'Email', icon: 'mail' },
  phone: { label: 'Phone', icon: 'call' },
  edu: { label: '.edu email', icon: 'school' },
  work_email: { label: 'Work email', icon: 'briefcase' },
  video_id: { label: 'Video ID', icon: 'videocam' },
  cpr: { label: 'CPR', icon: 'heart' },
  first_aid: { label: 'First aid', icon: 'medkit' },
};

export const slotId = (day: string, block: string) => `${day}:${block}`;

/** "Weekdays · After school", "Mon, Wed, Fri · After school & Evening" */
export function summarizeAvailability(slots: string[]): string {
  if (slots.length === 0) return 'No times set';
  const days = DAYS.filter((d) => slots.some((s) => s.startsWith(`${d.id}:`))).map((d) => d.id as string);
  const blocks = TIME_BLOCKS.filter((b) => slots.some((s) => s.endsWith(`:${b.id}`))).map((b) => b.label);

  const key = days.join(',');
  const dayText =
    key === 'mon,tue,wed,thu,fri,sat,sun'
      ? 'Every day'
      : key === 'mon,tue,wed,thu,fri'
        ? 'Weekdays'
        : key === 'sat,sun'
          ? 'Weekends'
          : days.map((d) => DAYS.find((x) => x.id === d)!.short).join(', ');
  return `${dayText} · ${blocks.join(' & ')}`;
}

/** "2 kids · ages 3 and 6" */
export function summarizeKids(ages: number[]): string {
  if (ages.length === 0) return '';
  const sorted = [...ages].sort((a, b) => a - b).map((a) => (a === 0 ? 'under 1' : String(a)));
  const agesText = sorted.length === 1 ? sorted[0] : `${sorted.slice(0, -1).join(', ')} and ${sorted.at(-1)}`;
  const count = ages.length === 1 ? '1 kid' : `${ages.length} kids`;
  return `${count} · age${ages.length === 1 ? '' : 's'} ${agesText}`;
}

export function initials(name: string): string {
  return name
    .replace(/^the\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}
