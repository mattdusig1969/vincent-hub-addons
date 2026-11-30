/**
 * Guest passes: a stay with a start and an end (an Airbnb guest, visiting family). Each pass has its own six-digit code;
 * its QR code is only a link carrying that code. Before the stay the guest sees a welcome and the Wi-Fi; during it, the
 * lights, music, TV, thermostat and shades of the rooms the owner chose; after it, nothing. Never locks, cameras,
 * Settings or the household's lists.
 */
export type GuestUse = "lights" | "media" | "climate" | "shades";
export const GUEST_USES: { id: GuestUse; name: string }[] = [
  { id: "lights", name: "Lights" }, { id: "media", name: "Music and TV" }, { id: "climate", name: "Thermostat" }, { id: "shades", name: "Shades" },
];
export interface GuestPass {
  id: string;
  /** The guest's name, as the owner wrote it: "The Parkers". */
  name: string;
  /** Six digits. Shown to the owner; the hub checks it when a guest joins. */
  code: string;
  /** ISO times: check-in and check-out. */
  from: string; to: string;
  /** Room ids the guest may control. */
  rooms: string[];
  use: GuestUse[];
  /** Ended early by the owner. */
  ended?: boolean;
  /** How many phones have joined with it. */
  joined?: number;
}
/** What a guest sees besides the controls: the Wi-Fi, and a few lines from the owner. Shared by every pass. */
export interface GuestInfo { wifi?: { name: string; password: string }; notes?: string }
export type StayState = "upcoming" | "active" | "ended";
export const stayState = (p: Pick<GuestPass, "from" | "to" | "ended">, now = Date.now()): StayState =>
  p.ended || now >= Date.parse(p.to) ? "ended" : now < Date.parse(p.from) ? "upcoming" : "active";
/** "Fri, Dec 5, 3:00 PM": a stay's moment, in the home's own time zone. */
export const stayWhen = (iso: string, zone?: string): string =>
  new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: zone || undefined });
/** What a guest may control, by the kind of thing: a shade yes, a garage door or a gate never. */
export function guestMay(use: GuestUse[], c: { kind: string; door?: boolean }): boolean {
  if (c.kind === "light" || c.kind === "switch") return use.includes("lights");
  if (c.kind === "media") return use.includes("media");
  if (c.kind === "climate") return use.includes("climate");
  if (c.kind === "cover") return use.includes("shades") && !c.door;
  return false;
}
/** The Wi-Fi as a QR code's text: a phone's camera offers to join it. */
export const wifiQr = (w: { name: string; password: string }): string => {
  const esc = (s: string) => s.replace(/([\;,:"])/g, "\\$1");
  return `WIFI:T:${w.password ? "WPA" : "nopass"};S:${esc(w.name)};${w.password ? `P:${esc(w.password)};` : ""};`;
};
