/** Un jour sans heure, « AAAA-MM-JJ », comme dans la base. */
export type Day = string;

const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];
const SHORT_MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

const two = (n: number) => String(n).padStart(2, '0');
// À midi UTC, ajouter des jours ne tombe jamais sur un changement d'heure.
const parse = (day: Day) => new Date(`${day}T12:00:00Z`);
const format = (d: Date): Day => d.toISOString().slice(0, 10);

export function today(now = new Date()): Day {
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

export function addDays(day: Day, count: number): Day {
  const d = parse(day);
  d.setUTCDate(d.getUTCDate() + count);
  return format(d);
}

const dayNumber = (d: Date) => (d.getUTCDate() === 1 ? '1er' : String(d.getUTCDate()));

/** « sam. 26 déc. » */
export function shortDate(day: Day): string {
  const d = parse(day);
  return `${DAYS[d.getUTCDay()]!.slice(0, 3)}. ${dayNumber(d)} ${SHORT_MONTHS[d.getUTCMonth()]}`;
}

/** « samedi 26 décembre » */
export function longDate(day: Day): string {
  const d = parse(day);
  return `${DAYS[d.getUTCDay()]} ${dayNumber(d)} ${MONTHS[d.getUTCMonth()]}`;
}

export type Month = string; // « AAAA-MM »
export const monthOf = (day: Day): Month => day.slice(0, 7);
export const monthName = (month: Month) => MONTHS[Number(month.slice(5)) - 1]!;

export function monthsBetween(from: Day, to: Day): Month[] {
  const months: Month[] = [];
  for (let day = `${monthOf(from)}-01`; day <= to; day = `${monthOf(addDays(day, 31))}-01`) months.push(monthOf(day));
  return months;
}

/** Les jours à chercher : un mois précis, ou « » pour toute la période ouverte à la réservation. */
export function period(month: Month | '', daysAhead: number, start: Day = today()): { from: Day; to: Day } {
  const end = addDays(start, daysAhead);
  if (!month) return { from: start, to: end };
  const first = `${month}-01`;
  const last = addDays(`${monthOf(addDays(first, 31))}-01`, -1);
  return { from: start > first ? start : first, to: end < last ? end : last };
}

/** Les semaines d'un mois, du lundi au dimanche. Les cases hors du mois valent null. */
export function weeksOf(month: Month): (Day | null)[][] {
  const first = parse(`${month}-01`);
  const cells: (Day | null)[] = Array.from({ length: (first.getUTCDay() + 6) % 7 }, () => null);
  for (let day = `${month}-01`; monthOf(day) === month; day = addDays(day, 1)) cells.push(day);
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

/** Heure si c'est aujourd'hui, sinon la date : « 14:05 » ou « 3 janv. » */
export function moment(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (today(d) === today(now)) return `${two(d.getHours())}:${two(d.getMinutes())}`;
  return shortDate(today(d)).replace(/^\S+ /, '');
}

/** Temps restant avant une échéance : « 14 min 05 s ». */
export function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)} min ${two(seconds % 60)} s`;
}
