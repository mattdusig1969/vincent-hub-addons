/**
 * MUSIC ASSISTANT: extra music services (Tidal, Qobuz, YouTube Music, Apple Music, a music folder, podcasts and more)
 * for any speaker it can reach, Sonos included, and the only way to choose music for speakers Home Assistant can just
 * switch on and off (AirPlay, Google Cast, DLNA). It is a free add-on beside Home Assistant; this hub talks to it only
 * through Home Assistant's own connection to it (its own interface wants a login).
 *
 * Each speaker it reaches gets a second entity of its own in Home Assistant. devices.ts pairs that entity with the
 * speaker Vincent already shows (the same speaker id for a Sonos, the same network address for AirPlay), so the home
 * sees each speaker once. The music services are added by the owner, in Music Assistant's own page (they each need
 * the owner's sign-in): `status().setup` is where that page is.
 *
 * Item ids handed to the app: "b:<type>:<id>" = a place in its browse menu, "u:<uri>" = something it found.
 */
import type { HA } from "./ha.ts";
import type { MediaGroup, MediaItem } from "../../../packages/core/src/index.ts";

export const MUSIC = "music_assistant";
/** Music Assistant's own address from inside the hub service (it runs on the host's network), then from a computer. */
const PORT = 8095;
const TYPES: [string, string][] = [["playlists", "Playlists"], ["albums", "Albums"], ["artists", "Artists"], ["tracks", "Songs"], ["radio", "Radio stations"], ["podcasts", "Podcasts"], ["audiobooks", "Audiobooks"]];

export class Music {
  private ha: HA;
  private picture: (url: string | undefined) => string | undefined;
  private entry?: { at: number; id: string };
  private info?: { at: number; setup: string; empty: boolean };

  constructor(ha: HA, picture: (url: string | undefined) => string | undefined) { this.ha = ha; this.picture = picture; }

  /** Home Assistant's connection to Music Assistant, when there is one that works. */
  async entryId(): Promise<string> {
    if (this.entry && Date.now() - this.entry.at < 60_000) return this.entry.id;
    const entries = (await this.ha.call({ type: "config_entries/get", domain: MUSIC }).catch(() => [])) as { entry_id: string; state: string }[];
    const id = entries.find((e) => e.state === "loaded")?.entry_id ?? "";
    this.entry = { at: Date.now(), id };
    return id;
  }

  /** Whether any music is there yet, and the page where the owner adds services. */
  async status(): Promise<{ ready: boolean; empty: boolean; setup: string }> {
    const entry = await this.entryId();
    if (!entry) return { ready: false, empty: true, setup: "" };
    if (this.info && Date.now() - this.info.at < 30_000) return { ready: true, ...this.info };
    let setup = "";
    const haHost = (() => { try { return new URL(this.ha.url).hostname; } catch { return ""; } })();
    for (const host of ["172.30.32.1", haHost].filter(Boolean)) {
      const j = await fetch(`http://${host}:${PORT}/info`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => null) as { base_url?: string } | null;
      if (j) { setup = j.base_url || `http://${host}:${PORT}`; break; }
    }
    // Something to play beyond its own generated mixes: a song, a station or a podcast in its library.
    const counts = await Promise.all(["track", "radio", "podcast"].map((t) => this.library(t, 1).then((r) => r.length).catch(() => 0)));
    this.info = { at: Date.now(), setup, empty: counts.every((n) => n === 0) };
    return { ready: true, ...this.info };
  }

  private async respond(service: string, data: Record<string, unknown>): Promise<any> {
    const r = await this.ha.call({ type: "call_service", domain: MUSIC, service, service_data: data, return_response: true });
    return r?.response ?? r;
  }
  private async library(type: string, limit: number): Promise<any[]> {
    return (await this.respond("get_library", { config_entry_id: await this.entryId(), media_type: type, limit }))?.items ?? [];
  }

  /** One place in its menu for a speaker. "" = the top: its library, by kind. */
  async browse(entity: string, id: string): Promise<MediaItem[]> {
    const m = /^b:([^:]+):(.*)$/s.exec(id);
    const r = await this.ha.call({ type: "media_player/browse_media", entity_id: entity, ...(m ? { media_content_type: m[1], media_content_id: m[2] } : {}) });
    const kids: any[] = r?.children ?? [];
    return kids
      .filter((k) => m || k.media_content_type === MUSIC) // the top also lists Home Assistant's own cameras and pictures
      .map((k): MediaItem => ({
        kind: "music", id: `b:${k.media_content_type}:${k.media_content_id}`, title: String(k.title ?? ""),
        ...(m ? {} : { title: TYPES.find(([t]) => t === k.media_content_id)?.[1] ?? String(k.title ?? "") }),
        art: this.picture(k.thumbnail ?? undefined), opens: !!k.can_expand, plays: !!k.can_play,
      }))
      .filter((it) => it.title);
  }

  /** Everything its services find for a name. `skip`: services the speaker already plays itself (a Sonos's own Spotify). */
  async search(q: string, skip: string[] = []): Promise<MediaGroup[]> {
    const r = await this.respond("search", { config_entry_id: await this.entryId(), name: q, limit: 8 });
    const label: Record<string, string> = { playlists: "Playlists", artists: "Artists", albums: "Albums", tracks: "Songs", radio: "Radio stations", podcasts: "Podcasts", audiobooks: "Audiobooks" };
    const by = (x: any) => (Array.isArray(x?.artists) ? x.artists.map((a: any) => a?.name).filter(Boolean).join(", ") : "");
    const kept = (x: any) => x?.uri && !skip.some((s) => String(x.uri).startsWith(`${s}://`));
    return Object.entries(label)
      .map(([k, name]): MediaGroup => ({
        label: name,
        items: ((r?.[k] ?? []) as any[]).filter(kept).map((x): MediaItem => ({
          kind: "music", id: `u:${x.uri}`, title: String(x.name ?? ""),
          subtitle: [by(x), x.album?.name].filter(Boolean).join(" · ") || undefined, art: this.picture(x.image ?? undefined), plays: true,
        })).filter((it) => it.title),
      }))
      .filter((g) => g.items.length);
  }

  /** Plays something it found or browsed to on one of its speakers. */
  async play(entity: string, id: string): Promise<void> {
    const b = /^b:([^:]+):(.*)$/s.exec(id);
    if (b) { await this.ha.service("media_player", "play_media", entity, { media_content_type: b[1], media_content_id: b[2] }); return; }
    const u = /^u:(.+)$/s.exec(id);
    if (!u) throw new Error("Vincent does not know how to play that.");
    await this.ha.service(MUSIC, "play_media", entity, { media_id: u[1] });
  }
}
