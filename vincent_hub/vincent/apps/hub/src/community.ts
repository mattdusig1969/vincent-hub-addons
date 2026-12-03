/**
 * Brands that Home Assistant itself does not carry but its community does. Each is fetched the first time a household
 * asks for it (custom.ts), at the release named here. Chosen by how widely used and how recently kept up each is.
 *
 * A release is moved forward by hand. Checked December 2026: each archive unpacks to the expected folder and offers a
 * sign-in; none has been tried with a real account yet, so each brand says so.
 */
// This file is only a list (the app's demo and the website read the brand list too): the fetching is custom.ts.
export interface CommunityPart { domain: string; repo: string; zip: string; layout: "repo"; what: string; tag: string }
const P = (domain: string, repo: string, tag: string, what: string): CommunityPart =>
  ({ domain, repo, zip: `https://github.com/${repo}/archive/refs/tags/${tag}.zip`, layout: "repo", what, tag: domain });

export const COMMUNITY_PARTS = [
  P("kwikset", "explosivo22/kwikset-ha", "0.7.1", "Kwikset locks"),
  P("ge_home", "simbaja/ha_gehome", "v2026.8.0", "GE appliances"),
  P("ha_carrier", "dahlb/ha_carrier", "v3.2.2", "Carrier and Bryant systems"),
  P("hubspace", "jdeath/Hubspace-Homeassistant", "v8.4.0", "Hubspace devices"),
  P("vivint", "natekspencer/hacs-vivint", "2025.11.5", "a Vivint alarm"),
  P("bhyve", "sebr/bhyve-home-assistant", "4.1.3", "Orbit B-hyve sprinklers"),
  P("generac", "binarydev/ha-generac", "v0.6.0", "a Generac generator"),
  P("winix", "iprak/winix", "v2.0.3", "Winix purifiers"),
  P("ha_hatch", "dahlb/ha_hatch", "v2.0.1", "Hatch Rest"),
  P("chargepoint", "mbillow/ha-chargepoint", "v1.4.1", "a ChargePoint charger"),
  P("coway", "RobertD502/home-assistant-iocare", "0.6.5", "Coway purifiers"),
  P("wyzeapi", "SecKatie/ha-wyzeapi", "v0.1.44", "Wyze devices"),
  P("lennoxs30", "PeteRager/lennoxs30", "2026.11.0", "a Lennox thermostat"),
  P("emporia_vue", "magico13/ha-emporia-vue", "v0.13.1", "Emporia energy monitors"),
  P("dyson_local", "libdyson-wg/ha-dyson", "v1.5.7", "Dyson machines"),
  P("rinnai", "explosivo22/rinnaicontrolr-ha", "2.4.0", "a Rinnai water heater"),
  P("savanthost", "ep-ipc/savanthost", "v0.6.3", "a Savant system"),
  P("savantaudio", "akropp/savantaudio-homeassistant", "v1.0.5", "a Savant audio switch"),
];

