/**
 * Alarms on Alarm.com: most alarms put in by a security company (ADT Control, Brinks Home, Frontpoint and many local
 * companies) are run through Alarm.com, whatever the panel's make. Home Assistant has no Alarm.com part of its own; the
 * community's (github.com/pyalarmdotcom/alarmdotcom) signs in with the household's Alarm.com account and the code Alarm.com
 * texts or emails. The hub fetches it once, the first time a household asks for one of those brands.
 */
import { CustomPart, type Sup } from "./custom.ts";
import type { HA } from "./ha.ts";

/** The release the hub installs. Moved forward by hand, after trying it on the test hub. */
const VERSION = "v2026.11.17";
export const ALARMCOM_DRIVER = "alarmdotcom";

export class AlarmCom extends CustomPart {
  constructor(ha: HA, sup: Sup, dir?: string) {
    super(ha, sup, { domain: ALARMCOM_DRIVER, zip: `https://github.com/pyalarmdotcom/alarmdotcom/releases/download/${VERSION}/alarmdotcom.zip`, layout: "nested", what: "an Alarm.com alarm", tag: "alarm.com" }, dir);
  }
}
