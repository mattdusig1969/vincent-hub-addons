/**
 * Amazon Echo speakers.
 *
 * Home Assistant's own Alexa sign-in only takes a code from an authenticator app, which most households do not have.
 * The community's Alexa Media Player shows Amazon's real sign-in page instead (a texted code works) and gives each Echo
 * a player. It is not part of Home Assistant, so the hub fetches it once, the first time a household asks for Echo.
 */
import { CustomPart, type Sup } from "./custom.ts";
import type { HA } from "./ha.ts";

/** The release the hub installs. Moved forward by hand, after trying it on the test hub. */
const VERSION = "v5.22.1";
export const ECHO_DRIVER = "alexa_media";

export class Echo extends CustomPart {
  constructor(ha: HA, sup: Sup, dir?: string) {
    super(ha, sup, { domain: ECHO_DRIVER, zip: `https://github.com/alandtse/alexa_media_player/releases/download/${VERSION}/alexa_media.zip`, layout: "flat", what: "Echo speakers", tag: "echo" }, dir);
  }
}
