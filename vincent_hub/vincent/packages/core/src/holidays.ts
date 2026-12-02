/**
 * The household's calendar of occasions: what the app decorates for, and what the hosts remark on.
 * Pure dates, no clock: the app passes the phone's day, the hub the home's own (its time zone).
 */
export type HolidayId = "christmas" | "newyear" | "valentine" | "stpatrick" | "easter" | "cinco" | "july4" | "halloween" | "thanksgiving";
/** A finer cut than the decoration: Christmas Eve and Day, New Year's Eve and Day, Halloween night, Thanksgiving Day. */
export type HolidayMoment =
  | "christmas" | "christmasEve" | "christmasDay" | "newyearsEve" | "newyearsDay" | "valentine" | "stpatrick" | "easter" | "cinco"
  | "july4" | "halloweenWeek" | "halloween" | "thanksgivingWeek" | "thanksgiving";

export const HOLIDAYS: { id: HolidayId; name: string; when: string }[] = [
  { id: "newyear", name: "New Year", when: "Dec 31 – Jan 1" },
  { id: "valentine", name: "Valentine's Day", when: "Feb 13 – 14" },
  { id: "stpatrick", name: "St Patrick's Day", when: "Mar 17" },
  { id: "easter", name: "Easter", when: "Easter Sunday" },
  { id: "cinco", name: "Cinco de Mayo", when: "May 5" },
  { id: "july4", name: "Independence Day", when: "Jul 4" },
  { id: "halloween", name: "Halloween", when: "Oct 25 – 31" },
  { id: "thanksgiving", name: "Thanksgiving", when: "The week up to the 4th Thursday of November" },
  { id: "christmas", name: "The holidays", when: "Dec 20 – 25" },
];
/** How a host would put the day, for their conversation. */
export const MOMENT_WORDS: Record<HolidayMoment, string> = {
  christmas: "the days before Christmas", christmasEve: "Christmas Eve", christmasDay: "Christmas Day",
  newyearsEve: "New Year's Eve", newyearsDay: "New Year's Day", valentine: "Valentine's Day", stpatrick: "St Patrick's Day",
  easter: "Easter Sunday", cinco: "Cinco de Mayo", july4: "the Fourth of July", halloweenWeek: "the week of Halloween",
  halloween: "Halloween", thanksgivingWeek: "Thanksgiving week", thanksgiving: "Thanksgiving Day",
};
/** The moment a decoration's id belongs to, for a preview (no real date behind it). */
export const MOMENT_OF: Record<HolidayId, HolidayMoment> = {
  christmas: "christmas", newyear: "newyearsEve", valentine: "valentine", stpatrick: "stpatrick", easter: "easter",
  cinco: "cinco", july4: "july4", halloween: "halloween", thanksgiving: "thanksgivingWeek",
};

/** Easter Sunday [month, day] (the Gregorian computus). */
export function easterOf(y: number): [number, number] {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return [Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1];
}

/** The occasion on a day (year, month 1-12, day), if any. */
export function occasionOn(y: number, mo: number, d: number): { id: HolidayId; moment: HolidayMoment } | null {
  if (mo === 12 && d === 31) return { id: "newyear", moment: "newyearsEve" };
  if (mo === 1 && d === 1) return { id: "newyear", moment: "newyearsDay" };
  if (mo === 12 && d >= 20 && d <= 25) return { id: "christmas", moment: d === 24 ? "christmasEve" : d === 25 ? "christmasDay" : "christmas" };
  if (mo === 2 && (d === 13 || d === 14)) return { id: "valentine", moment: "valentine" };
  if (mo === 3 && d === 17) return { id: "stpatrick", moment: "stpatrick" };
  const [em, ed] = easterOf(y);
  if (mo === em && d === ed) return { id: "easter", moment: "easter" };
  if (mo === 5 && d === 5) return { id: "cinco", moment: "cinco" };
  if (mo === 7 && d === 4) return { id: "july4", moment: "july4" };
  if (mo === 10 && d >= 25) return { id: "halloween", moment: d === 31 ? "halloween" : "halloweenWeek" };
  if (mo === 11) {
    const first = new Date(y, 10, 1).getDay(); // 0 = Sunday
    const thanks = 1 + ((4 - first + 7) % 7) + 21; // the fourth Thursday
    if (d >= thanks - 6 && d <= thanks) return { id: "thanksgiving", moment: d === thanks ? "thanksgiving" : "thanksgivingWeek" };
  }
  return null;
}

/** The same, for a moment in time as it falls in a time zone ("" = this machine's own). */
export function occasionAt(when: Date, timeZone = ""): { id: HolidayId; moment: HolidayMoment } | null {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: timeZone || undefined, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(when).map((x) => [x.type, x.value]));
  return occasionOn(Number(p.year), Number(p.month), Number(p.day));
}
