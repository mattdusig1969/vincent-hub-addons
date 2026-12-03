/**
 * The brands the household can add by name, for devices the hub cannot find by listening.
 *
 * `how` says what happens when one is chosen:
 *   search   the hub goes looking on the network; nothing to type
 *   steps    the maker asks for something: an address, a sign-in, a code, a button press
 *   matter   added with the device's Matter code
 *   link     needs an account link on the maker's website (not possible in the app yet)
 *   none     the maker gives no way in; said plainly instead of leaving the household guessing
 *
 * `driver` is Home Assistant's name for the integration that talks to the brand.
 * `tips` is what to check first, shown before the search and again if nothing is found.
 */
import type { Brand } from "../../../packages/core/src/index.ts";
import { COMMUNITY_PARTS } from "./community.ts";

type Told = Omit<Brand, "fit" | "needs" | "models">;
interface Entry extends Told { driver?: string }

const B = (id: string, name: string, category: Told["category"], how: Told["how"], driver: string | undefined, tips: string, also?: string): Entry => ({ id, name, category, how, driver, tips, also });
/** Other names a brand is looked for by: the companies that sell it, the service behind it. */
const K = (b: Entry, aka: string): Entry => ({ ...b, aka });
const ALARM_SIGNIN = "Have your Alarm.com username and password ready (the ones for the Alarm.com app, or your security company's app if it says powered by Alarm.com), and your phone: Alarm.com sends a code by text or email. Not sure? Sign in at alarm.com first: if that works, this will. Limited by manufacturer: Alarm.com works through its own service, so it needs the internet.";
/** A brand added with a Matter code: which of its devices that works for, and where the maker keeps the code. */
const M = (b: Entry, works: string, guide: string[]): Entry => ({ ...b, works, guide });

// Where each smart-home app keeps "share this device with another app". The code it gives is new each time.
const FROM_APPLE = ["Open the Home app on your iPhone and press and hold the device's tile, then tap Accessory Settings.", "Scroll to the bottom and tap Turn On Pairing Mode.", "A code appears. Tap Copy Code, or read it off, and enter it here."];
const FROM_GOOGLE = ["Open the Google Home app, tap Devices, then press and hold the device's tile.", "Tap the gear, then Linked Matter apps & services.", "Tap Link apps & services, then Use pairing code.", "Enter the code here straight away: Google's code lasts about three minutes."];
const FROM_ALEXA = ["Open the Alexa app, tap Devices and choose the device.", "Tap the gear, then Other Assistants and Apps.", "Tap Add Another. An 11-digit code appears; enter it here."];
const FROM_SMARTTHINGS = ["Open the SmartThings app and tap the device.", "Tap the three dots at the top right, then Share with other services.", "Choose Share (or Share device) and use the number under the square code."];
const FIRST_APP = "If it is already in Apple Home, Google Home or Alexa, its own code stops working and that app makes a new one: choose \"Already in Apple Home\", \"Already in Google Home\" or \"Already in Alexa\" from the brand list for the steps.";

export const BRANDS: Entry[] = [
  // Lights
  B("hue", "Philips Hue", "lights", "steps", "hue", "The Hue Bridge must be on your home network: the standard bridge plugs into your router, and the Bridge Pro can also use Wi-Fi. You will be asked to press the button on the bridge. Hue bulbs used without a bridge (Bluetooth only) cannot be added."),
  M(B("govee", "Govee", "lights", "search", "govee_light_local", "In the Govee app, open the light, tap the gear and turn on LAN Control, then search. If the switch is missing, unplug the light, plug it back in and wait up to 30 minutes. If it never appears, that light cannot be added this way. Lights with the Matter badge can be added with their code instead.", "matter"),
    "For Govee lights with the Matter badge on the box.",
    ["Open the Govee Home app and tap the light.", "Tap the gear at the top right.", "Scroll down to Other and tap Matter. The light's code appears.", "Enter that code here. If nothing is found, switch the light off and on at the wall and try again within 15 minutes.", FIRST_APP]),
  B("lifx", "LIFX", "lights", "search", "lifx", "Switch the light on at the wall. It must already be set up in the LIFX app and on the same Wi-Fi network as the hub. The LIFX Switch (the wall switch) is not found by the search: add it with its Matter code instead."),
  M(B("kasa", "TP-Link Kasa and Tapo", "lights", "steps", "tplink", "Leave the address empty to search. Tapo devices and newer Kasa devices ask for your TP-Link account so the hub can talk to them directly; type the email exactly as you registered it. If the hub cannot connect, switch on Third-Party Compatibility first: in the Tapo app under Me, Tapo Lab; in the Kasa app under Settings. Models with the Matter badge can be added with a code instead.", "matter"),
    "For Tapo and Kasa models with the Matter badge on the box.",
    ["Tapo app: tap the device, then the gear at the top right, then Matter Setup Code.", "Kasa app: tap the device, then the gear, then Device Info, then Matter Setup Code.", "Enter the code here. It lasts 15 minutes; keep that page open while you do."]),
  B("wled", "WLED", "lights", "steps", "wled", "The hub usually finds the strip by itself. If not, enter the strip's address, shown in the WLED app. The strip needs WLED version 0.14 or newer."),
  B("nanoleaf", "Nanoleaf", "lights", "steps", "nanoleaf", "Hold the power button on the panel controller for 5 to 7 seconds until its lights start flashing, then continue within 30 seconds."),
  B("yeelight", "Yeelight", "lights", "steps", "yeelight", "Set the light up in the Yeelight app and update it, then turn on LAN Control for that light (older versions of the app call it Developer mode)."),
  B("lutron", "Lutron Caséta", "lights", "steps", "lutron_caseta", "The Smart Hub must be plugged into your router. You will be asked to press the small button on its back. Also works with RA2 Select, RadioRA 3 and HomeWorks QSX. Older RadioRA 2 and HomeWorks QS are not supported."),
  B("shelly", "Shelly", "other", "steps", "shelly", "The device must be on your Wi-Fi, set up in the Shelly app first. For battery models, press the device's button to wake it just before adding. If the hub does not find it, enter its address, shown in the Shelly app. Shelly BLU Bluetooth sensors and buttons are not added this way."),
  B("wiz", "WiZ", "lights", "steps", "wiz", "Switch the light on. If it is not found, open the WiZ app, go to Settings, then Security, and check that Allow Local Communication is on (it normally is)."),
  B("elgato", "Elgato Key Light", "lights", "steps", "elgato", "The hub usually finds the light by itself. The light must be switched on and on your Wi-Fi. If it is not found, enter the light's address."),
  // Plugs and switches
  B("wemo", "Belkin Wemo", "other", "search", "wemo", "The plug must already be on your Wi-Fi. Belkin closed the Wemo app on January 31, 2026, so a new or reset Wemo device can no longer be set up."),
  M(B("meross", "Meross", "other", "matter", undefined, "Meross devices with the Matter badge can be added with the code on the device's sticker. Meross devices whose sticker shows a small house beside an eight-digit code are Apple Home devices: set the device up in the Meross app first so it is on your Wi-Fi, then scan that code here. If it is also in Apple Home, remove it there first. Do not delete the device from the Meross app afterwards: that resets it. Devices without the badge cannot be added.", "matter"),
    "For Meross devices with the Matter badge.",
    ["Find the Matter code: it is on a sticker on the device itself, or in its box.", "Scan or type it here.", "Already in Apple Home, Google Home or Alexa? Then the sticker code no longer works and that app makes a new one.", ...FROM_APPLE.map((x) => `iPhone: ${x}`), "Android: in Google Home, press and hold the device, tap the gear, Linked Matter apps & services, Link apps & services, Use pairing code."]),
  M(B("aqara", "Aqara", "other", "matter", undefined, "Aqara sensors, buttons and switches come in through an Aqara hub (M3, M200, M100, M2, M1S, E1, or the G3, G5 Pro or G410 camera hubs). Update the hub and the Aqara Home app first.", "matter"),
    "For homes with an Aqara hub. Everything paired to the hub comes with it.",
    ["Open the Aqara Home app and tap Accessories, then your hub.", "Tap the three dots at the top right.", "Tap Matter (on some versions: Third-Party Matter Ecosystems).", "Tap Matter Pairing Code and enter the number here. It lasts 15 minutes."]),
  M(B("switchbot", "SwitchBot", "other", "matter", undefined, "SwitchBot curtains, locks, sensors and buttons come in through a SwitchBot hub (Hub 2, Hub 3, AI Hub, or the Hub Mini marked Matter Enabled). Each hub passes on a limited number of devices: Hub Mini 4, Hub 2 8, Hub 3 and AI Hub 30.", "matter"),
    "For homes with a SwitchBot hub, or with SwitchBot Wi-Fi products that have Matter built in.",
    ["Open the SwitchBot app and tap your hub.", "Tap the gear, then Matter Setup.", "Enter the code shown there here.", "Afterwards, go back to Matter Setup, tap Secondary Devices, and add each curtain, lock or button you want Vincent to see.", FIRST_APP]),
  M(B("leviton", "Leviton Decora Smart", "lights", "matter", undefined, "Leviton's second-generation Decora Smart Wi-Fi switches, dimmers, plugs, outlets and fan controllers can be added with a code, and the newer D3 models come ready for it. Note: Leviton's Matter update removes the device from Apple Home; it has to be added there again with the Matter code.", "matter"),
    "For Decora Smart Wi-Fi 2nd Gen (models starting D2) and the newer D3 models. First-generation models cannot be added.",
    ["Older D2 models: in the My Leviton app, join the Matter Early Access Program and run System Updates (once). D3 models skip this.", "Tap the switch or dimmer, then Device Settings.", "Tap Matter Pairing Code and enter the number under the square code here."]),
  B("amazon_echo", "Amazon Echo (Alexa)", "media", "steps", "alexa_media", "Sign in with the Amazon account your Echo speakers are on. Amazon's own sign-in page opens for it: you type your email and password there."),
  B("amazon_plug", "Amazon Smart Plug", "other", "matter", undefined, "Check the plug for the Matter badge. The Amazon Basics Smart Plug has it and can be added with the code in its box. The older Amazon Smart Plug has no badge and works only through Alexa.", "matter"),
  K(B("wyze", "Wyze", "other", "steps", "wyzeapi", "You will be asked for your Wyze email and password, and a Key ID and API Key. Wyze makes those for you: sign in at developer-api-console.wyze.com and choose Create an API key. Covers bulbs, plugs, switches, locks and thermostats; Wyze gives other apps no camera video."), "wyze cam bulb plug lock"),
  B("smartthings", "SmartThings", "other", "steps", "smartthings", "Samsung's own sign-in opens: use your Samsung account. From December 15, 2026 Samsung asks for a paid SmartThings plan to link other apps. Without one, devices in SmartThings that speak Matter can be shared to Vincent with a code: choose Already in SmartThings."),
  // Music and TV
  B("sonos", "Sonos", "media", "search", "sonos", "Speakers must be set up in the Sonos app and on the same network as the hub. If they are not found, check that UPnP is switched on in the Sonos app (Account, Privacy and Security). Portable speakers must be awake and on Wi-Fi, not Bluetooth."),
  B("apple_tv", "Apple TV", "media", "steps", "apple_tv", "Have the TV on. The hub usually finds it by itself; otherwise enter its name or address. A code shows on the TV to type here, sometimes more than once. If no code appears, on the Apple TV go to Settings, AirPlay and HomeKit, and set Allow Access to Everyone on the Same Network."),
  B("roku", "Roku", "media", "steps", "roku", "The hub usually finds the Roku by itself. If not, enter its address, shown in its Settings under Network, About. If it still will not connect, on the Roku go to Settings, System, Advanced system settings, Control by mobile apps, and allow network access. Roku sticks, boxes and Roku TVs work; Roku's cameras, bulbs and plugs do not."),
  B("samsung_tv", "Samsung TV", "media", "steps", "samsungtv", "Have the TV on and on the same network as the hub. The TV will ask you to allow the connection. If it is not found, enter its address. Works with Samsung smart TVs from 2016 on. If the TV keeps asking, open its Device connection manager and set Access notification to First time only."),
  B("lg_tv", "LG TV", "media", "steps", "webostv", "Have the TV on and accept the request on its screen. If it is not found, enter the TV's address. If pairing fails, turn on LG Connect Apps in the TV's Network settings."),
  B("cast", "Chromecast and Google speakers", "media", "search", "cast", "They must be set up in the Google Home app and on the same home network as the hub. Devices on a separate guest network will not be found. Covers Chromecast, Google TV Streamer, Nest and Google Home speakers and displays, and TVs with Chromecast built in."),
  B("android_tv", "Android TV and Google TV", "media", "steps", "androidtv_remote", "Have the TV on and on the same network as the hub. A code will show on the TV to type here. Works with TVs and boxes running Android TV or Google TV (Sony, TCL, Hisense, Philips, Nvidia Shield, Google TV Streamer). Amazon Fire TV does not work this way."),
  B("denon", "Denon and Marantz", "media", "steps", "denonavr", "Have the receiver on and connected to your network. Leave the address empty to search, or enter the receiver's address. On Marantz, turn on Auto-Standby in the receiver's settings so the hub can switch it on."),
  B("yamaha", "Yamaha MusicCast", "media", "steps", "yamaha_musiccast", "The hub usually finds it by itself. If not, enter the receiver's or speaker's address. Only Yamaha models with MusicCast work."),
  B("heos", "HEOS", "media", "steps", "heos", "The hub usually finds HEOS by itself. If asked for an address, pick a HEOS device that is wired to your network and always on; one device brings in all the others."),
  B("bluesound", "Bluesound", "media", "steps", "bluesound", "The player is usually found by itself. If not, enter its address."),
  B("sony_tv", "Sony TV", "media", "steps", "braviatv", "Have the TV on. A code shows on the TV to type here. If asked for an address, it is under the TV's Settings, Network. Sony TVs with Google TV can also be added as Android TV and Google TV."),
  B("vizio", "Vizio TV and soundbars", "media", "steps", "vizio", "Have it on and on the same network as the hub. A TV shows a code to type here; a soundbar needs nothing more. Its address is shown in its own network settings: four numbers with dots."),
  B("philips_tv", "Philips TV", "media", "steps", "philips_js", "Have the TV on. Newer sets show a code to type here. Its address is shown in its own network settings: four numbers with dots. Philips TVs with Google TV can also be added as Android TV and Google TV."),
  B("panasonic_tv", "Panasonic TV", "media", "steps", "panasonic_viera", "Have the TV on. On the TV, turn on TV Remote under Network settings first. A code shows on the TV to type here. Its address is shown in its own network settings: four numbers with dots."),
  B("lg_old", "LG TV (before 2014)", "media", "steps", "lg_netcast", "For older LG smart TVs that do not run webOS. A code shows on the TV to type here. Its address is shown in its own network settings: four numbers with dots."),
  B("fire_tv", "Amazon Fire TV", "media", "steps", "androidtv", "On the Fire TV, open Settings, My Fire TV, Developer Options and turn on ADB Debugging. (No Developer Options? Open About and press select on the device's name seven times.) Enter the Fire TV's address, found under Settings, My Fire TV, About, Network. Then say Allow on the TV, ticking Always allow."),
  B("directv", "DirecTV", "media", "steps", "directv", "The receiver is usually found by itself. On the receiver, allow External Access under Settings, Whole-Home. Its address is shown in its own network settings: four numbers with dots."),
  B("ps4", "PlayStation 4", "media", "steps", "ps4", "Needs the PS4 Second Screen app on your phone and a code from the console: Settings, Mobile App Connection Settings, Add Device. For a PlayStation 5, choose PlayStation 5 from this list."),
  B("ps5", "PlayStation 5", "media", "steps", "playstation_network", "Sony gives no way to switch a PlayStation 5 on or steer it over the network, so this adds what it can: whether the console is on and which game is being played, through your PlayStation account. You will be asked for a sign-in code. In a browser, sign in at playstation.com, then open ca.account.sony.com/api/v1/ssocookie and copy the long code shown after npsso. A scene can still bring it up: make one that switches the TV to its input. With the console\'s HDMI link switched on, choosing its input wakes it, and switching the TV off puts it to rest. On the console that is Settings, System, HDMI, Enable HDMI Device Link."),
  B("xbox", "Xbox", "media", "steps", "xbox", "Microsoft's own sign-in opens: use the Microsoft account the Xbox is signed in to. A scene can still bring it up: make one that switches the TV to its input. With the console\'s HDMI link switched on, choosing its input wakes it, and switching the TV off puts it to rest. On the console that is Settings, General, TV & display options, Device control (HDMI-CEC)."),
  B("switch", "Nintendo Switch", "media", "none", undefined, "Nintendo gives no way to control a Switch from another app. Limited by manufacturer. A scene can still bring it up: make one that switches the TV to its input. A Switch in its dock wakes when it is chosen if Match TV Power State is on (System Settings, TV Settings)."),
  B("epson", "Epson projectors", "media", "steps", "epson", "The projector must be on your home network (wired, or with its Wi-Fi module) and switched on. Its address is shown in its own network settings: four numbers with dots."),
  B("jvc", "JVC projectors", "media", "steps", "jvc_projector", "The projector must be wired to your home network. If its network settings show a password, you are asked for it. Its address is shown in its own network settings: four numbers with dots."),
  B("pjlink", "Other projectors (Sony, BenQ, Optoma, Panasonic, NEC, ViewSonic)", "media", "steps", "pjlink", "Most network projectors speak a shared language called PJLink. Turn on PJLink (or Network Control) in the projector's network settings, and note the password if it shows one. Its address is shown in its own network settings: four numbers with dots."),
  B("madvr", "madVR Envy", "media", "steps", "madvr", "The Envy must be on and wired to your home network. Its address is shown in its own network settings: four numbers with dots."),
  B("onkyo", "Onkyo, Pioneer and Integra", "media", "steps", "onkyo", "Have the receiver on and on your home network. It is usually found by itself. In the receiver's settings, turn on Network Standby so the hub can switch it on."),
  B("sony_audio", "Sony receivers and soundbars", "media", "steps", "songpal", "For Sony receivers, soundbars and speakers that work with the Sony Music Center app. Usually found by itself. Its address is shown in its own network settings: four numbers with dots."),
  B("anthem", "Anthem", "media", "steps", "anthemav", "Have the receiver on and wired or joined to your home network. Its address is shown in its own network settings: four numbers with dots."),
  B("arcam", "Arcam", "media", "steps", "arcam_fmj", "Have the receiver on. In its settings, turn on IP Control (Net Control). It is often found by itself. Its address is shown in its own network settings: four numbers with dots."),
  B("cambridge", "Cambridge Audio", "media", "steps", "cambridge_audio", "For Cambridge Audio network players and amplifiers that work with the StreamMagic app. Usually found by itself. Its address is shown in its own network settings: four numbers with dots."),
  B("lyngdorf", "Lyngdorf", "media", "steps", "lyngdorf", "Have the amplifier or processor on and on your home network. Usually found by itself. Its address is shown in its own network settings: four numbers with dots."),
  B("bose", "Bose SoundTouch", "media", "steps", "soundtouch", "For Bose SoundTouch speakers and soundbars. Usually found by itself. Its address is shown in its own network settings: four numbers with dots. Newer Bose speakers set up in the Bose Music app can be added as AirPlay or Chromecast speakers instead."),
  B("bang", "Bang & Olufsen", "media", "steps", "bang_olufsen", "For Beolab, Beosound and Beoconnect products set up in the Bang & Olufsen app (2020 and later). Usually found by itself. Its address is shown in its own network settings: four numbers with dots."),
  B("devialet", "Devialet", "media", "steps", "devialet", "For Phantom speakers and the Dione soundbar. Usually found by itself. Its address is shown in its own network settings: four numbers with dots."),
  B("wiim", "WiiM", "media", "steps", "wiim", "WiiM streamers and amplifiers are usually found by themselves. Its address is shown in its own network settings: four numbers with dots."),
  B("linkplay", "Arylic, Audio Pro and other Linkplay players", "media", "steps", "linkplay", "Many streaming amplifiers and speakers share the same insides: Arylic, Audio Pro, iEAST, Dayton Audio, GGMM and others. Usually found by itself. Its address is shown in its own network settings: four numbers with dots."),
  B("russound", "Russound", "media", "steps", "russound_rio", "For Russound whole-home audio controllers (MCA and MBX series) wired to your home network. Its address is shown in its own network settings: four numbers with dots."),
  B("lg_soundbar", "LG soundbars", "media", "steps", "lg_soundbar", "The soundbar must be on your Wi-Fi, set up in the LG app. Its address is shown in its own network settings: four numbers with dots."),
  B("dlna", "Other network TVs and speakers", "media", "steps", "dlna_dmr", "Many TVs, receivers and speakers that Vincent has no name for still answer a shared language called DLNA. The hub searches for them; what it can do with one varies, and is often only play, pause and volume."),
  // Climate
  M(B("nest_thermostat", "Google Nest thermostat", "climate", "matter", undefined, "Only two Nest thermostats can be added today: the Nest Thermostat (2020, the mirrored one) and the Nest Learning Thermostat 4th generation. The 3rd generation and earlier, and the Nest Thermostat E, have no code to give and cannot be added yet. If Google Home shows no Linked Matter apps & services for yours, it is one of those.", "matter"),
    "For the Nest Thermostat (2020) and the Nest Learning Thermostat 4th generation. Older Nest thermostats cannot be added yet.",
    FROM_GOOGLE),
  B("nest", "Google Nest cameras and doorbells", "security", "link", "nest", "Nest cameras and doorbells need an account link on Google's website."),
  B("ecobee", "ecobee", "climate", "steps", "homekit_controller", "ecobee thermostats are added with their HomeKit code. On the thermostat: Menu, Settings, HomeKit, and turn on pairing to show the code. Only if it is already in Apple Home: remove it there first, or use Menu, Settings, Reset, Reset HomeKit."),
  B("honeywell", "Honeywell Total Connect Comfort", "climate", "steps", "honeywell", "You will be asked for your Total Connect Comfort sign-in. Check first: if you can see your thermostat at mytotalconnectcomfort.com, it will work. If your thermostat is in the Resideo app instead, this sign-in will not work."),
  B("sensibo", "Sensibo", "climate", "steps", "sensibo", "You will be asked for an API key. Sign in at home.sensibo.com/me/api and create one there."),
  B("tado", "tado°", "climate", "steps", "tado", "For the older tado° range (V3+ and earlier). tado's website opens with a short code already filled in: sign in there and approve. The current tado X range uses Thread instead, which this hub does not have."),
  // Security
  B("ring", "Ring", "security", "steps", "ring", "You will be asked for your Ring sign-in and the code Ring sends you (by text, or from your authenticator app). Doorbells, cameras, chimes and the intercom are supported; Ring Alarm is not. Limited by manufacturer: Ring works through Ring's own service, so it needs the internet."),
  B("reolink", "Reolink", "security", "steps", "reolink", "The hub usually finds the camera by itself. Enter the camera's or recorder's own sign-in (not the Reolink app account); it must be an admin user. If it will not connect, open the Reolink app and switch on HTTP or HTTPS in the camera's network settings."),
  B("unifi", "UniFi Protect", "security", "steps", "unifiprotect", "Open the console by its address in a browser (not unifi.ui.com) and make a local user for the hub; a Ubiquiti cloud login will not work. Then in UniFi Protect, under Integrations, make an API key. Enter the address, the local user and the key here."),
  B("onvif", "Other cameras (ONVIF)", "security", "steps", "onvif", "Most network cameras speak ONVIF once it is switched on in the camera's own settings. You will need its address and sign-in."),
  B("eufy_camera", "eufy cameras", "security", "steps", "generic", "For eufy cameras that can send a stream. First, in the eufy app: tap the camera, then the gear, then Storage, NAS (RTSP Stream). Switch it on and set recording to Continuous. The app then shows an address starting rtsp:// with a username and a password; you type those three here. Doorbells and most battery cameras have no such setting and work only in the eufy app."),
  B("camera_stream", "Other cameras (stream address)", "security", "steps", "generic", "For any camera that gives a stream address starting rtsp://. Its own app or manual shows the address, and a username and password if it has them."),
  M(B("eufy", "eufy", "security", "matter", undefined, "For eufy's Wi-Fi smart locks (FamiLock S3 and S3 Max). For eufy cameras, choose eufy cameras from the brand list.", "matter"),
    "For eufy FamiLock S3 and S3 Max. eufy's other Matter locks use Thread, which this hub cannot reach yet. A lock connected through a eufy HomeBase 3 cannot use Matter.",
    ["Open the eufy app, tap the lock, then Settings.", "Tap Work with Matter, then Connect to Third-party Ecosystem.", "Tap Start Pairing. The lock's light blinks blue.", "Scan the Matter code on the lock or its box here.", FIRST_APP]),
  B("blink", "Blink", "security", "steps", "blink", "You will be asked for your Blink sign-in. If Blink texts or emails a code, enter it. If Blink instead emails asking you to allow access, approve it and leave the code box empty. Live video is not available: you get still pictures, motion alerts and arming. Motion is only reported while the system is armed."),
  B("schlage", "Schlage", "security", "steps", "schlage", "You will be asked for your Schlage Home sign-in."),
  B("yale", "Yale and August", "security", "steps", "yale", "Yale's own sign-in opens: use the email and password from your Yale Access or August app, and have your phone ready for the code Yale sends. For Wi-Fi locks and locks with the Connect Wi-Fi bridge."),
  B("arlo", "Arlo", "security", "none", undefined, "Arlo cameras work only through the Arlo app and account. Limited by manufacturer."),
  // Chamberlain and LiftMaster block other apps from myQ. A small board wired to the opener (ratgdo, or Konnected's
  // blaQ) talks to it directly over the home network, through ESPHome, which is part of Home Assistant.
  K(B("ratgdo", "Chamberlain and LiftMaster (with ratgdo)", "security", "steps", "esphome", "Chamberlain blocks other apps from myQ, so the opener is reached through a small board wired to it: a ratgdo (about $65) or Konnected's blaQ (about $89). Fit it by its maker's guide (three wires to the opener's terminals, or a handyman or installer), set it up on your Wi-Fi with its own page, then search here: the hub usually finds it by itself. If it asks for a key, it is shown on the board's own page."), "chamberlain liftmaster myq garage opener ratgdo konnected blaq craftsman merlin"),
  // Cleaning robots, mowers, water, energy and appliances: shown in the room they are in.
  B("roborock", "Roborock", "other", "steps", "roborock", "You will be asked for your Roborock app email; Roborock emails a code to type here. The vacuum then answers on your home network."),
  B("roomba", "iRobot Roomba and Braava", "other", "steps", "roomba", "The hub usually finds the robot. When asked, put it on its dock and hold its Home button for about two seconds until it chimes, then continue. Some newer models (j7 and later) need their password from the iRobot app instead."),
  B("sharkiq", "Shark robot vacuums", "other", "steps", "sharkiq", "You will be asked for your SharkClean app email and password."),
  B("ecovacs", "Ecovacs Deebot", "other", "steps", "ecovacs", "You will be asked for your Ecovacs app email and password. Also covers the GOAT mowers."),
  B("rachio", "Rachio", "other", "steps", "rachio", "You will be asked for an API key: in the Rachio app open Account, then Get API Key, and copy it here."),
  B("rainbird", "Rain Bird", "other", "steps", "rainbird", "The controller needs Rain Bird's LNK Wi-Fi module. Enter its address and the password set in the Rain Bird app."),
  B("hydrawise", "Hunter Hydrawise", "other", "steps", "hydrawise", "You will be asked for your Hydrawise email and password."),
  B("flo", "Flo by Moen", "other", "steps", "flo", "You will be asked for your Moen Flo app email and password. The water shut-off shows as a switch: off turns the water off."),
  B("econet", "Rheem and Ruud EcoNet", "climate", "steps", "econet", "For EcoNet water heaters and heat pumps. You will be asked for your EcoNet app email and password."),
  B("aosmith", "A. O. Smith", "climate", "steps", "aosmith", "For water heaters in the A. O. Smith app (iCOMM). You will be asked for that app's email and password."),
  B("vesync", "Levoit (VeSync)", "climate", "steps", "vesync", "For Levoit air purifiers, humidifiers and fans set up in the VeSync app. You will be asked for that app's email and password."),
  B("screenlogic", "Pentair ScreenLogic", "other", "steps", "screenlogic", "The ScreenLogic adapter must be on your home network. The hub usually finds it by itself."),
  B("omnilogic", "Hayward OmniLogic", "other", "steps", "omnilogic", "You will be asked for your Hayward OmniLogic email and password."),
  B("iaqualink", "Jandy iAquaLink", "other", "steps", "iaqualink", "You will be asked for your iAquaLink app email and password."),
  B("powerwall", "Tesla Powerwall", "other", "steps", "powerwall", "Enter the Gateway's address and its password (the last five letters of the Gateway's password sticker, or the one you set). Powerwall 3 shows less."),
  B("tesla_wall_connector", "Tesla Wall Connector", "other", "steps", "tesla_wall_connector", "The Wall Connector must be on your Wi-Fi; enter its address. It reports charging; it does not start or stop it."),
  B("enphase", "Enphase", "other", "steps", "enphase_envoy", "The hub usually finds the Envoy. Newer Envoys ask for your Enphase Enlighten email and password."),
  B("solaredge", "SolarEdge", "other", "steps", "solaredge", "You will be asked for your site number and an API key from the SolarEdge monitoring website (Admin, Site Access)."),
  B("sense", "Sense", "other", "steps", "sense", "You will be asked for your Sense app email and password."),
  B("lg_thinq", "LG ThinQ appliances", "other", "steps", "lg_thinq", "For LG washers, dryers, fridges, dishwashers and air conditioners in the ThinQ app. You will be asked for a personal access token: sign in at connect-pat.lgthinq.com, make one, and copy it here."),
  B("whirlpool", "Whirlpool, Maytag and KitchenAid", "other", "steps", "whirlpool", "You will be asked for the email and password of the Whirlpool, Maytag or KitchenAid app."),
  B("airthings", "Airthings", "climate", "steps", "airthings", "For Airthings air-quality monitors with a hub. You will be asked for an API client ID and secret, made on the Airthings dashboard under Integrations."),
  // Lights, shades and fans the coverage review found missing.
  B("cync", "GE Cync", "lights", "steps", "cync", "You will be asked for your Cync app email; Cync sends a code to type here. Lights only."),
  B("powerview", "Hunter Douglas PowerView", "other", "steps", "hunterdouglas_powerview", "The PowerView hub or gateway must be on your home network. The hub usually finds it by itself."),
  B("somfy", "Somfy TaHoma", "other", "steps", "overkiz", "You will be asked for your Somfy TaHoma app email and password. Shades on older radio motors open and close but do not report where they are."),
  B("mylink", "Somfy myLink", "other", "steps", "somfy_mylink", "Enter the myLink's address and its System ID, shown in the myLink app under Integration."),
  B("bond", "Bond Bridge", "other", "steps", "bond", "For ceiling fans and shades with a remote, taught to a Bond Bridge. The hub usually finds the bridge; you will be asked for its token, shown in the Bond app under the bridge's settings."),
  B("baf", "Big Ass Fans", "other", "steps", "baf", "Haiku and other fans with firmware 3.0 or newer. The hub usually finds them by itself."),
  B("velux", "Velux", "other", "steps", "velux", "Needs the Velux KLF 200 gateway on your network. Enter its address and the password on its sticker."),
  B("control4", "Control4", "lights", "steps", "control4", "For homes with a Control4 controller (OS 3.0 or newer). You will be asked for your Control4 customer account email and password. Lights, shades, thermostats and some players come through."),
  B("harmony", "Logitech Harmony", "media", "steps", "harmony", "For a Harmony Hub. The hub usually finds it. Its activities show as switches: on starts the activity."),
  // Climate.
  B("mitsubishi", "Mitsubishi Electric (Kumo Cloud)", "climate", "steps", "mitsubishi_comfort", "For mini-splits with a Wi-Fi adapter set up in the Kumo Cloud or Comfort app. You will be asked for that app's email and password once; after that the hub talks to the units at home."),
  B("midea", "Midea", "climate", "steps", "midea", "For Midea air conditioners and dehumidifiers, and the brands made by Midea. The hub usually finds them; you may be asked for your Midea app sign-in once."),
  B("daikin", "Daikin", "climate", "steps", "daikin", "For Daikin units with the older Wi-Fi adapter. The hub usually finds them by itself. Units only in the newer Onecta app cannot be added yet."),
  B("nexia", "Trane, American Standard (Nexia)", "climate", "steps", "nexia", "You will be asked for the email and password of the Trane Home, American Standard Home or Nexia app."),
  B("fujitsu", "Fujitsu (FGLair)", "climate", "steps", "fujitsu_fglair", "You will be asked for your FGLair app email and password."),
  B("venstar", "Venstar", "climate", "steps", "venstar", "On the thermostat, turn on Local API under its Wi-Fi settings, then enter its address."),
  // Garage and alarms.
  B("tailwind", "Tailwind", "security", "steps", "tailwind", "Enter the Tailwind's address and its six-digit Local Control Key, made at web.gotailwind.com."),
  K(B("elk", "Elk M1", "security", "steps", "elkm1", "For an Elk M1 panel with the M1XEP network module. The hub usually finds it; you will be asked for a user code."), "elk m1 alarm"),
  // Alarms. Most installed by a security company run through Alarm.com, whatever the panel's make (Qolsys, 2GIG, Honeywell, DSC).
  K(B("alarmcom", "Alarm.com", "security", "steps", "alarmdotcom", ALARM_SIGNIN), "alarm.com alarmcom alarm security system panel qolsys 2gig powered by"),
  K(B("adt", "ADT", "security", "steps", "alarmdotcom", `For ADT Control (the ADT Control app). ${ALARM_SIGNIN} ADT Pulse and ADT+ cannot be added yet.`), "adt control alarm"),
  K(B("brinks", "Brinks Home", "security", "steps", "alarmdotcom", ALARM_SIGNIN), "brinks home security monitronics alarm"),
  K(B("frontpoint", "Frontpoint", "security", "steps", "alarmdotcom", ALARM_SIGNIN), "frontpoint alarm"),
  K(B("security_company", "Other security company", "security", "steps", "alarmdotcom", `For an alarm put in by a security company whose app says powered by Alarm.com, or that you sign in to at alarm.com: many local companies work this way. ${ALARM_SIGNIN}`), "security company alarm local dealer monitoring csi guardian vector"),
  K(B("totalconnect", "Honeywell Total Connect (Resideo)", "security", "steps", "totalconnect", "For alarms you use in the Total Connect 2.0 app. You will be asked for your Total Connect username and password, then each panel's user code. Limited by manufacturer: it works through Resideo's service, so it needs the internet."), "honeywell resideo total connect alarm"),
  K(B("abode", "abode", "security", "steps", "abode", "You will be asked for your abode email and password, and the code from your authenticator app if you use one. Limited by manufacturer: it works through abode's service, so it needs the internet."), "abode alarm"),
  // Makers that ask every app to register before their customers may link an account (credentials.ts). Each becomes "steps" the day Vincent's registration is approved and put on Vincent's service.
  K(B("home_connect", "Bosch, Siemens and Thermador appliances (Home Connect)", "other", "link", "home_connect", "These need Bosch's Home Connect to approve Vincent first. It is on our list."), "bosch siemens thermador gaggenau neff home connect dishwasher oven fridge washer"),
  K(B("husqvarna", "Husqvarna Automower", "other", "link", "husqvarna_automower", "Husqvarna needs to approve Vincent first. It is on our list."), "husqvarna automower robot mower"),
  K(B("honeywell_home", "Honeywell Home T-series (Resideo app)", "climate", "link", "lyric", "For T5, T6, T9 and T10 thermostats set up in the Resideo (Honeywell Home) app. Resideo needs to approve Vincent first; it is on our list. Thermostats in the Total Connect Comfort app can be added today: choose Honeywell Total Connect Comfort."), "honeywell home resideo lyric t5 t6 t9 t10 thermostat"),
  // Carried by Home Assistant's community, not Home Assistant itself (community.ts): fetched once, the first time someone asks. Not tried with a real account yet.
  K(B("kwikset", "Kwikset Halo and Aura", "security", "steps", "kwikset", "You will be asked for your Kwikset app email and password, then the code Kwikset sends you. For Halo Wi-Fi locks and Aura."), "kwikset halo aura lock"),
  K(B("ge", "GE Appliances (SmartHQ)", "other", "steps", "ge_home", "You will be asked for your SmartHQ app email and password. For GE, GE Profile, Café, Monogram and Haier appliances."), "ge appliances smarthq profile cafe monogram haier oven dishwasher washer dryer fridge"),
  K(B("carrier", "Carrier and Bryant Infinity", "climate", "steps", "ha_carrier", "You will be asked for your Carrier Home (or Bryant Home) app username and password. For Infinity and Evolution systems."), "carrier bryant infinity evolution cor thermostat"),
  K(B("hubspace", "Hubspace (Home Depot)", "lights", "steps", "hubspace", "You will be asked for your Hubspace app email and password. Leave the other settings as they are. For Hampton Bay, Commercial Electric, EcoSmart, Defiant and Husky products sold with Hubspace."), "hubspace home depot hampton bay commercial electric ecosmart defiant husky ceiling fan"),
  K(B("bhyve", "Orbit B-hyve", "other", "steps", "bhyve", "You will be asked for your B-hyve app email and password."), "orbit bhyve b-hyve sprinkler hose timer"),
  K(B("generac", "Generac generators (Mobile Link)", "other", "steps", "generac", "You will be asked for your Mobile Link app email and password. The generator's status shows; it cannot be started from here."), "generac mobile link generator"),
  K(B("winix", "Winix air purifiers", "climate", "steps", "winix", "You will be asked for your Winix Smart app email and password."), "winix purifier c545 5500 costco"),
  K(B("hatch", "Hatch Rest", "other", "steps", "ha_hatch", "You will be asked for your Hatch Sleep app email and password. For Rest, Rest+, Rest Mini and Restore."), "hatch rest restore baby sound machine night light"),
  K(B("chargepoint", "ChargePoint Home Flex", "other", "steps", "chargepoint", "You will be asked for your ChargePoint app email and password."), "chargepoint home flex ev charger car"),
  K(B("coway", "Coway air purifiers", "climate", "steps", "coway", "You will be asked for your Coway IoCare app username and password."), "coway airmega iocare purifier"),
  K(B("lennox", "Lennox iComfort", "climate", "steps", "lennoxs30", "For the iComfort S30, E30, S40 and M30. You choose how the hub reaches it: through your Lennox account (the email and password from the Lennox app), or straight to the thermostat by its address."), "lennox icomfort s30 e30 s40 m30 thermostat"),
  K(B("emporia", "Emporia Vue", "other", "steps", "emporia_vue", "You will be asked for your Emporia app email and password. Shows how much power the home and its circuits are using."), "emporia vue energy monitor smart plug"),
  K(B("dyson", "Dyson", "climate", "steps", "dyson_local", "You choose how to sign in: with your MyDyson account (Dyson emails a code), or by the Wi-Fi details printed on the machine's label. For purifiers, fans and heaters with Wi-Fi."), "dyson purifier fan hot cool pure"),
  K(B("rinnai", "Rinnai tankless water heaters", "climate", "steps", "rinnai", "For heaters with a Control-R Wi-Fi module. You will be asked for your Rinnai app email and password."), "rinnai control-r tankless water heater"),
  K(B("savant", "Savant", "lights", "steps", "savanthost", "For homes with a Savant host. Lights, lighting scenes and thermostats come through; music and TV do not. The Savant installer must have switched on the host's Open API. Vincent looks for the host on your home network, so there is usually nothing to type."), "savant host smart home lighting"),
  K(B("savant_audio", "Savant audio switch", "media", "steps", "savantaudio", "For a Savant SSA-3220 audio switch. Each zone becomes a player whose input and volume Vincent can set. You will be asked for the switch's address."), "savant audio switch ssa-3220 zones"),
  // Added December 2026 from the coverage review. Their sign-in steps were checked on the test hub; none has been tried with a real device yet.
  K(B("sleepnumber", "Sleep Number", "other", "steps", "sleepiq", "You will be asked for the email and password from your Sleep Number app. Each side's firmness, the base's position and foot warming show as the bed's settings."), "sleepiq sleep number bed smart bed 360"),
  K(B("litterrobot", "Litter-Robot and Feeder-Robot", "other", "steps", "litterrobot", "You will be asked for the email and password from your Whisker app."), "whisker litter robot cat feeder"),
  K(B("twinkly", "Twinkly", "lights", "steps", "twinkly", "The lights must already be set up in the Twinkly app and on your home Wi-Fi. The hub usually finds them by itself; if it asks, type the address shown in the Twinkly app under the device's details."), "twinkly christmas string lights"),
  K(B("modern_forms", "Modern Forms fans", "other", "steps", "modern_forms", "The fan must already be on your Wi-Fi through the Modern Forms app. You will be asked for its address, shown in your router's list of devices."), "modern forms wac ceiling fan"),
  K(B("foscam", "Foscam cameras", "security", "steps", "foscam", "You will be asked for the camera's address and the username and password you gave it in the Foscam app."), "foscam camera"),
  K(B("wallbox", "Wallbox chargers", "other", "steps", "wallbox", "You will be asked for the charger's serial number (on its label and in the Wallbox app) and your Wallbox email and password."), "wallbox pulsar ev charger car"),
  K(B("nice_go", "Linear and Nice garage openers (Nice G.O.)", "security", "steps", "nice_go", "You will be asked for the email and password from your Nice G.O. app."), "nice go linear mighty mule garage opener gate"),
  K(B("lutron_ra2", "Lutron RadioRA 2 and HomeWorks QS", "lights", "steps", "lutron", "For RadioRA 2 and HomeWorks QS main repeaters. You will be asked for the repeater's address and its integration login; your Lutron installer set these (often lutron and integration)."), "lutron radiora ra2 homeworks qs repeater"),
  K(B("miele", "Miele appliances", "other", "steps", "miele", "Miele's own sign-in opens: use your Miele app email and password. The appliance must already be connected in the Miele app."), "miele dishwasher oven washer dryer coffee"),
  K(B("aladdin", "Genie Aladdin Connect", "security", "steps", "aladdin_connect", "Genie's own sign-in opens: use your Aladdin Connect app email and password."), "genie aladdin connect garage opener"),
  K(B("yolink", "YoLink", "other", "steps", "yolink", "YoLink's own sign-in opens: use your YoLink app email and password. A YoLink hub must already be set up."), "yolink leak sensor door sensor hub yosmart"),
  K(B("netatmo", "Netatmo", "climate", "steps", "netatmo", "Netatmo's own sign-in opens: use your Netatmo account. For the weather station, thermostats, cameras and doorbell."), "netatmo weather station legrand bticino"),
  K(M(B("ikea", "IKEA smart home", "lights", "matter", undefined, "IKEA lights, blinds, plugs and sensors are added through the DIRIGERA hub, which shares everything on it with one Matter code."),
    "For everything connected to an IKEA DIRIGERA hub.",
    ["Open the IKEA Home smart app and tap the person icon, then Settings.", "Tap Integrations, then Matter bridge.", "Turn it on. A code appears: enter it here."]), "ikea dirigera tradfri fyrtur kadrilj"),
  K(B("sensi", "Emerson Sensi", "climate", "steps", "homekit_controller", "Sensi thermostats are added with their HomeKit code. On the thermostat press Menu, then Connect, then HomeKit to show the code. If it is already in Apple Home, remove it there first."), "emerson sensi copeland thermostat"),
  K(B("mysa", "Mysa", "climate", "steps", "homekit_controller", "Mysa thermostats are added with their HomeKit code, printed on the card in the box and shown in the Mysa app under the thermostat's settings. If it is already in Apple Home, remove it there first."), "mysa baseboard thermostat"),
  K(B("vivint", "Vivint", "security", "steps", "vivint", "You will be asked for your Vivint app email and password, then the code Vivint texts you."), "vivint alarm"),
  B("simplisafe", "SimpliSafe", "security", "link", "simplisafe", "SimpliSafe cannot be added from Vincent today. Keep using the SimpliSafe app for now."),
  // By code
  M(B("from_apple", "Already in Apple Home", "other", "matter", undefined, "A device you already use in Apple Home can be shared with Vincent, and keeps working in Apple Home too.", "matter"),
    "For devices added to Apple Home with a Matter code. If there is no Turn On Pairing Mode row, the device cannot be shared this way.", FROM_APPLE),
  M(B("from_google", "Already in Google Home", "other", "matter", undefined, "A device you already use in Google Home can be shared with Vincent, and keeps working in Google Home too.", "matter"),
    "For Matter devices in Google Home.", FROM_GOOGLE),
  M(B("from_alexa", "Already in Alexa", "other", "matter", undefined, "A light, plug or lock you already use with Alexa can be shared with Vincent, and keeps working with Alexa too. For Echo speakers themselves, choose Amazon Echo (Alexa).", "matter"),
    "For lights, plugs and locks that were added to Alexa with a Matter code. Devices linked through a skill have no such option, and an Echo speaker itself is added another way: choose Amazon Echo (Alexa) from the brand list.", FROM_ALEXA),
  M(B("from_smartthings", "Already in SmartThings", "other", "matter", undefined, "A Matter device in SmartThings can be shared with Vincent.", "matter"),
    "For Matter devices in SmartThings.", FROM_SMARTTHINGS),
  B("tuya", "Tuya and Smart Life", "other", "steps", "tuya", "For anything you already use in the Smart Life or Tuya Smart app, whatever name is on the box: many plugs, bulbs, light strips, switches and heaters sold under smaller names work through Tuya. You will need that app on your phone to approve the sign-in. If a device is not in that app yet, add it there first."),
  B("matter", "Anything with a Matter code", "other", "matter", undefined, "Matter is a shared language many newer bulbs, plugs, locks and sensors speak. The device must already be on your Wi-Fi, through its maker's app or another smart-home app. Ask that app for a Matter code to share it."),
  B("homekit", "Anything with a HomeKit code", "other", "steps", "homekit_controller", "The device must not be in Apple Home at the same time: remove it there first. Then it appears here to be paired with the eight-digit code on its label."),
];

/**
 * What the household should expect before they start: what adding takes, and whether their model can be added at all.
 * [needs], [needs, fit, models] or [needs, fit, models, how]. `how` is anything to know about adding it that `models` has not said.
 * A brand not listed here is described from how it is added.
 */
const EXPECT: Record<string, [string, Brand["fit"]?, string?, string?]> = {
  hue: ["Requires a Hue Bridge, and pressing the button on it"],
  govee: ["Requires LAN Control switched on in the Govee app", "some", "Many Govee Wi-Fi lights work, but not all: only those where the Govee app shows a LAN Control switch. Bluetooth-only lights do not. Newer lights with the Matter badge can be added with their code.", "In the Govee app, open the light, tap the gear and turn on LAN Control, then search. If the switch is missing, unplug the light, plug it back in and wait up to 30 minutes."],
  lifx: ["Nothing to type: the hub searches"],
  kasa: ["Tapo and newer Kasa devices require your TP-Link email and password"],
  wled: ["Usually found by itself. If not, the strip's address from the WLED app"],
  nanoleaf: ["Requires holding the power button on the panels", "some", "The wall panels: Light Panels, Canvas, Shapes, Elements and Lines. Essentials bulbs and strips use Thread, which this hub does not have. Newer Nanoleaf Wi-Fi lights with the Matter badge are added with their Matter code instead.", "To add the panels, hold the power button on the controller for 5 to 7 seconds until its lights start flashing, then continue within 30 seconds."],
  yeelight: ["Requires LAN Control switched on in the Yeelight app"],
  lutron: ["Requires pressing the button on the Smart Hub"],
  shelly: ["Usually found by itself. If not, the device's address from the Shelly app"],
  wiz: ["Usually nothing to type: the hub searches"],
  elgato: ["Usually found by itself. If not, the light's address"],
  wemo: ["Nothing to type: the hub searches", "some", "Only Wemo plugs, switches and dimmers that are already on your Wi-Fi. Belkin closed the Wemo app on January 31, 2026, so a new or reset Wemo device can no longer be set up. The Thread models cannot be added."],
  meross: ["Requires the code printed on the device", "some", "Meross models with the Matter badge, and models with an Apple Home code (a small house beside eight digits on the sticker), which must be removed from Apple Home first. Meross devices with neither are not compatible.", "Do not delete the device from the Meross app afterwards: that resets it."],
  aqara: ["Requires an Aqara hub and a code from the Aqara app", "some", "Works through an Aqara hub: M3, M200, M100, M2, M1S, E1, or the camera hubs G3, G5 Pro and G410. Sensors and switches on their own are not compatible.", "Update the hub and the Aqara Home app first."],
  switchbot: ["Requires a code from the SwitchBot app, and usually a SwitchBot hub", "some", "Works through a SwitchBot Hub 2, Hub 3, AI Hub or a Hub Mini marked Matter Enabled. Some newer Wi-Fi products need no hub: the Air Purifier, robot vacuums, Floor Lamp, LED Strip Light 3 and the Lock Pro marked Matter Enabled. The original Hub Mini does not work.", "Each hub passes on a limited number of devices: Hub Mini 4, Hub 2 8, Hub 3 and AI Hub 30."],
  leviton: ["Requires a code from the My Leviton app", "some", "Decora Smart Wi-Fi 2nd generation (models starting D2) and the newer models starting D3. Not every D2 model has Matter yet. First-generation Wi-Fi and HomeKit models are not compatible.", "Leviton's Matter update removes the device from Apple Home; it has to be added there again with the Matter code."],
  amazon_echo: ["Requires your Amazon username and password"],
  amazon_plug: ["Requires the Matter code from the plug's box", "some", "The Amazon Basics Smart Plug with the Matter badge can be added with the code in its box. The original Amazon Smart Plug has no badge, works only through Alexa and cannot be added."],
  wyze: ["Requires your Wyze sign-in and an API key Wyze makes for you", "some", "Wyze bulbs, plugs, switches, locks and thermostats. Wyze gives other apps no camera video.", "Through a community add-on, with a key made on Wyze's own website."],
  smartthings: ["Requires your Samsung account", "some", "From December 15, 2026 Samsung asks for a paid SmartThings plan to link other apps. Without one, devices in SmartThings that speak Matter can be shared with a code: choose Already in SmartThings.", "Samsung's own sign-in opens from Vincent."],
  sonos: ["Nothing to type: the hub searches"],
  apple_tv: ["Usually found by itself. Requires a code shown on the TV"],
  roku: ["Usually found by itself. If not, the Roku's address from its Settings"],
  samsung_tv: ["Usually found by itself. Requires pressing Allow on the TV"],
  lg_tv: ["Usually found by itself. Requires a yes on the TV"],
  cast: ["Nothing to type: the hub searches"],
  android_tv: ["Usually found by itself. Requires a code shown on the TV"],
  denon: ["Nothing to type, or the receiver's address"],
  yamaha: ["Usually found by itself. If not, the receiver's address"],
  heos: ["Usually found by itself. If not, one speaker's address"],
  bluesound: ["Usually found by itself. If not, the player's address"],
  sony_tv: ["Requires a code shown on the TV"],
  vizio: ["Usually found by itself. A TV shows a code"],
  philips_tv: ["Requires the TV's address, and often a code shown on the TV"],
  panasonic_tv: ["Requires the TV's address and a code shown on the TV"],
  lg_old: ["Requires the TV's address and a code shown on the TV"],
  fire_tv: ["Requires a setting switched on at the Fire TV, and its address"],
  directv: ["Usually found by itself. If not, the receiver's address"],
  ps4: ["Requires the Second Screen app and a code from the console"],
  ps5: ["Shows what is being played. Requires a sign-in code from Sony's website"],
  epson: ["Requires the projector's address"],
  jvc: ["Requires the projector's address"],
  pjlink: ["Requires the projector's address"],
  madvr: ["Requires its address"],
  onkyo: ["Usually found by itself. If not, the receiver's address"],
  sony_audio: ["Usually found by itself. If not, its address"],
  anthem: ["Requires the receiver's address"],
  arcam: ["Usually found by itself. If not, the receiver's address"],
  cambridge: ["Usually found by itself. If not, its address"],
  lyngdorf: ["Usually found by itself. If not, its address"],
  bose: ["Usually found by itself. If not, the speaker's address"],
  bang: ["Usually found by itself. If not, its address"],
  devialet: ["Usually found by itself. If not, its address"],
  wiim: ["Usually found by itself. If not, its address"],
  linkplay: ["Usually found by itself. If not, its address"],
  russound: ["Requires the controller's address"],
  lg_soundbar: ["Requires the soundbar's address"],
  dlna: ["Nothing to type: the hub searches"],
  nest_thermostat: ["Requires a code from the Google Home app", "some", "Only the Nest Thermostat (2020) and the Nest Learning Thermostat 4th generation. The 3rd generation and the Thermostat E are not compatible yet. The 1st and 2nd generation are no longer supported by Google and will not be.", "If Google Home shows no Linked Matter apps & services for yours, it is one that cannot be added."],
  nest: ["Needs an account link on Google's website", "no", "Nest cameras and doorbells need an account link on Google's website, which Vincent does not offer yet. Nest thermostats can be added: the Nest Thermostat (2020) and the Learning Thermostat 4th generation."],
  ecobee: ["Requires the HomeKit code from the thermostat's own menu"],
  honeywell: ["Requires your Total Connect Comfort username and password", "some", "Thermostats you control in the Total Connect Comfort app (US accounts). Thermostats set up in the Resideo app (T5, T6 Pro, T9, T10) do not work this way. The newer X2S is added with its Matter code instead.", "Check first: if you can see your thermostat at mytotalconnectcomfort.com, it will work."],
  sensibo: ["Requires an API key from Sensibo's website"],
  tado: ["Requires approving Vincent on tado's website", "some", "The older tado° range (V3+ and earlier). The current tado X range uses Thread, which this hub does not have.", "tado's website opens with a short code; sign in there and approve."],
  tuya: ["Requires the Smart Life or Tuya Smart app on your phone", "yes", "Everything in your Smart Life or Tuya Smart account. Brands that use it include Gosund, Teckin, Treatlife, Aubess, Moes, Zemismart, Nedis, LSC, Globe, Geeni and Merkury, and many more with no name you would know.", "Tuya works through Tuya's own service, so these devices need the internet."],
  ring: ["Requires your Ring email and password, and a sign-in code from Ring", "some", "Doorbells, cameras, chimes and the intercom. Ring Alarm and its sensors are not compatible.", "Ring works through Ring's own service, so it needs the internet."],
  reolink: ["Requires the camera's own username and password", "some", "Plug-in and PoE cameras, video doorbells, recorders and Home Hubs. Battery cameras (Argus, Altas) should be added through a Reolink Home Hub or recorder. Cameras that use a SIM card cannot be added.", "The hub usually finds the camera by itself. Use the camera's or recorder's own sign-in (not the Reolink app account); it must be an admin user. If it will not connect, switch on HTTP or HTTPS in the camera's network settings in the Reolink app."],
  unifi: ["Requires the console's address, a local user, and an API key made on the console"],
  onvif: ["Requires the camera's address, username and password"],
  eufy_camera: ["Requires RTSP switched on in the eufy app", "some", "Mostly plug-in cameras (Indoor Cam models, Floodlight Cam E340 and similar). The test is simple: if the eufy app shows a NAS (RTSP) setting for the camera, it can be added. Doorbells and most battery cameras cannot.", "First, in the eufy app: tap the camera, then the gear, then Storage, NAS (RTSP Stream). Switch it on and set recording to Continuous. The app then shows an address starting rtsp:// with a username and a password; you type those three here."],
  camera_stream: ["Requires the camera's stream address"],
  eufy: ["Requires a Matter code from the eufy app", "some", "Only the FamiLock S3 and S3 Max. Other eufy locks are not compatible yet.", "For eufy cameras, choose eufy cameras from the brand list."],
  blink: ["Requires your Blink username and password, and a code Blink sends you", "some", "Still pictures, motion alerts and arming only. Blink gives other apps no live video.", "If Blink texts or emails a code, enter it. If Blink instead emails asking you to allow access, approve it and leave the code box empty. Motion is only reported while the system is armed."],
  schlage: ["Requires your Schlage Home email and password", "some", "Schlage Encode, Encode Lever and Encode Plus Wi-Fi locks. The newer Sense Pro and Arrive are untested. Schlage Connect and the old Schlage Sense are not compatible."],
  yale: ["Requires your Yale or August sign-in, and a code Yale sends you", "some", "Yale and August Wi-Fi locks, and locks with the Connect Wi-Fi bridge. Yale's Matter locks use Thread, which this hub does not have.", "Yale's own sign-in opens from Vincent."],
  arlo: ["Works only in the Arlo app", "no", "Arlo cameras work only in the Arlo app. Arlo has no Matter support and no link for hubs like this one."],
  simplisafe: ["Needs an account link on SimpliSafe's website", "no", "Keep using the SimpliSafe app for now."],
  alarmcom: ["Requires your Alarm.com username and password, and a code Alarm.com sends you", "yes", "Any alarm you can see in the Alarm.com app or at alarm.com, whatever make the panel is (Qolsys, 2GIG, Honeywell, DSC and others): arming, its door and window sensors and motion detectors."],
  adt: ["Requires your ADT Control username and password, and a code sent to you", "some", "ADT Control (the ADT Control app), which runs through Alarm.com. ADT Pulse and ADT+ (the newer ADT app with Google) cannot be added yet.", "If you use ADT Pulse or the ADT+ app, keep using that app for now."],
  brinks: ["Requires your Brinks Home username and password, and a code sent to you", "yes", "Brinks Home alarms, which run through Alarm.com."],
  frontpoint: ["Requires your Frontpoint username and password, and a code sent to you", "yes", "Frontpoint alarms, which run through Alarm.com."],
  security_company: ["Requires your Alarm.com username and password, and a code sent to you", "some", "Alarms run through Alarm.com: your company's app says powered by Alarm.com, or you can sign in at alarm.com with your details. Other systems cannot be added this way.", "Not sure? Ask your security company whether they use Alarm.com, or try signing in at alarm.com."],
  totalconnect: ["Requires your Total Connect username and password, and the alarm's user code"],
  abode: ["Requires your abode email and password"],
  vivint: ["Requires your Vivint sign-in, and a code Vivint texts you"],
  from_apple: ["Requires a code from the Apple Home app"],
  from_google: ["Requires a code from the Google Home app"],
  from_alexa: ["Requires a code from the Alexa app"],
  from_smartthings: ["Requires a code from the SmartThings app"],
  matter: ["Requires the device's Matter code"],
  homekit: ["Requires the eight-digit HomeKit code on the device"],
  xbox: ["Requires your Microsoft account"],
  home_connect: ["Waiting for Home Connect to approve Vincent", "no"], husqvarna: ["Waiting for Husqvarna to approve Vincent", "no"], honeywell_home: ["Waiting for Resideo to approve Vincent", "no", "T5, T6, T9 and T10 thermostats in the Resideo app need Resideo to approve Vincent first. Thermostats in the Total Connect Comfort app can be added today."],
  kwikset: ["Requires your Kwikset app sign-in, and a code Kwikset sends you"], ge: ["Requires your SmartHQ app email and password"], carrier: ["Requires your Carrier Home app sign-in"],
  hubspace: ["Requires your Hubspace app email and password"], bhyve: ["Requires your B-hyve app email and password"], generac: ["Requires your Mobile Link app email and password"],
  winix: ["Requires your Winix Smart app email and password"], hatch: ["Requires your Hatch Sleep app email and password"], chargepoint: ["Requires your ChargePoint app email and password"],
  coway: ["Requires your IoCare app sign-in"], lennox: ["Requires your Lennox app sign-in, or the thermostat's address"], emporia: ["Requires your Emporia app email and password"],
  dyson: ["Requires your MyDyson sign-in, or the details on the machine's label"], rinnai: ["Requires your Rinnai app email and password"], savant: ["Requires the Open API switched on by your Savant installer"], savant_audio: ["Requires the switch's address"],
  sleepnumber: ["Requires your Sleep Number app email and password"], litterrobot: ["Requires your Whisker app email and password"], twinkly: ["Nothing to type, or the lights' address"],
  modern_forms: ["Requires the fan's address"], foscam: ["Requires the camera's address, username and password"], wallbox: ["Requires the charger's serial number and your Wallbox sign-in"],
  nice_go: ["Requires your Nice G.O. app email and password"], lutron_ra2: ["Requires the repeater's address and integration login"], miele: ["Requires your Miele sign-in"],
  aladdin: ["Requires your Aladdin Connect sign-in"], yolink: ["Requires your YoLink sign-in"], netatmo: ["Requires your Netatmo sign-in"], ikea: ["Requires the Matter code from the IKEA app"],
  sensi: ["Requires the HomeKit code shown on the thermostat"], mysa: ["Requires the HomeKit code from the box or the Mysa app"],
  ratgdo: ["Requires a ratgdo or blaQ board fitted to the opener", "yes", undefined, "The board does what myQ does: open, close, the light, and whether the door is open. It works without the internet."],
};
/** How much adding it asks of the household. A brand not listed is easy (found by itself, a button, a code on the screen or a sign-in). */
const STEPS = "roomba rainbird powerwall tesla_wall_connector enphase elk govee kasa yeelight aqara switchbot leviton meross amazon_plug eufy nest_thermostat ecobee philips_tv panasonic_tv lg_old epson jvc anthem arcam russound lg_soundbar madvr reolink ps4 ps5 tuya homekit matter from_apple from_google from_alexa from_smartthings";
const ADVANCED = "wyze lennox dyson lutron_ra2 foscam modern_forms ratgdo rachio solaredge lg_thinq airthings mylink bond velux venstar tailwind fire_tv unifi sensibo onvif eufy_camera camera_stream pjlink";
const SETUP = new Map<string, Brand["setup"]>([...STEPS.split(" ").map((id) => [id, "steps"] as const), ...ADVANCED.split(" ").map((id) => [id, "advanced"] as const)]);
/** Product and company names people search by, beside the brand's own name. */
const AKA: Record<string, string> = {
  hue: "philips signify bridge bulbs", kasa: "tp-link tplink tapo plug", lutron: "caseta caséta radiora ra2 ra3 homeworks dimmer pico", wiz: "philips wiz",
  amazon_echo: "alexa echo dot show studio amazon speaker", amazon_plug: "amazon basics", cast: "google nest home mini hub audio chromecast google tv streamer speaker display",
  android_tv: "google tv android tcl hisense nvidia shield sony bravia philips", sony_tv: "bravia sony", samsung_tv: "samsung tizen frame", lg_tv: "lg oled webos", vizio: "vizio smartcast",
  roku: "roku tv tcl hisense streaming stick", apple_tv: "apple tv 4k", fire_tv: "amazon fire tv stick cube firestick", denon: "denon marantz receiver avr", heos: "denon home marantz",
  yamaha: "yamaha musiccast receiver", onkyo: "onkyo pioneer integra receiver", sony_audio: "sony soundbar receiver ht", bose: "bose soundtouch", bang: "b&o beosound beolab bang olufsen",
  linkplay: "arylic audio pro ieast dayton", sonos: "sonos era arc beam ray move roam sub five amp port ace", nest_thermostat: "google nest learning thermostat",
  nest: "google nest cam doorbell", ecobee: "ecobee smart thermostat premium enhanced", honeywell: "honeywell resideo total connect comfort", ring: "ring doorbell camera chime amazon",
  reolink: "reolink nvr doorbell", unifi: "ubiquiti unifi protect g4 g5", blink: "blink amazon camera", schlage: "schlage encode lock", yale: "yale august lock",
  tuya: "smart life gosund teckin treatlife aubess moes zemismart nedis lsc globe geeni merkury feit", govee: "govee light strip", nanoleaf: "nanoleaf shapes canvas lines",
  shelly: "shelly relay plug", meross: "meross plug garage", aqara: "aqara sensor hub", switchbot: "switchbot curtain bot hub", leviton: "leviton decora", ps5: "playstation sony ps5", ps4: "playstation sony ps4",
  xbox: "microsoft xbox", switch: "nintendo switch", matter: "matter thread badge", homekit: "homekit apple home", from_apple: "apple home homekit", from_google: "google home", from_alexa: "alexa amazon",
};
/** Something to buy or fit before the brand can be added, said up front. */
const REQUIRES: Record<string, string> = {
  hue: "A Hue Bridge", lutron: "A Lutron Smart Hub", aqara: "An Aqara hub", switchbot: "A SwitchBot hub, for most of its products", ratgdo: "A ratgdo or Konnected blaQ board, wired to the opener",
};
/** The parts the hub fetches from the community rather than Home Assistant's own (custom.ts): judged by how widely used and kept up they are. */
export const COMMUNITY: Record<string, { repo: string }> = { alexa_media: { repo: "alandtse/alexa_media_player" }, alarmdotcom: { repo: "pyalarmdotcom/alarmdotcom" }, ...Object.fromEntries(COMMUNITY_PARTS.map((p) => [p.domain, { repo: p.repo }])) };

const BY_HOW: Record<Brand["how"], [string, Brand["fit"]]> = {
  search: ["Nothing to type: the hub searches", "yes"], steps: ["Requires a few details from the maker's app", "yes"], matter: ["Requires a Matter code", "yes"],
  link: ["Needs an account link on the maker's website", "no"], none: ["Works only in the maker's own app", "no"],
};

export const brandList = (): Brand[] => BRANDS.map(({ driver, ...b }) => {
  const [needs, fit, models, how] = EXPECT[b.id] ?? [];
  const f = fit ?? BY_HOW[b.how][1];
  // One paragraph for the brand's page: everything that works is told by its tips; anything narrower by which models, then how.
  const about = f === "yes" || !models ? b.tips : [models, how].filter(Boolean).join(" ");
  const can = b.how !== "link" && b.how !== "none";
  const aka = [b.aka, AKA[b.id]].filter(Boolean).join(" ");
  const requires = REQUIRES[b.id];
  return { ...b, ...(aka ? { aka } : {}), ...(requires ? { requires } : {}), needs: needs ?? BY_HOW[b.how][0], fit: f, about, ...(models ? { models } : {}), ...(can ? { setup: SETUP.get(b.id) ?? "easy", source: driver && COMMUNITY[driver] ? "community" as const : "built-in" as const } : {}) };
});
export const brand = (id: string): Entry | undefined => BRANDS.find((b) => b.id === id);

/** Kept back until a sign-in will not go through. */
export const ECHO_TROUBLE = "If Amazon refuses the code it texts you, use an authenticator app instead: at amazon.com open Account, then Login & security, then 2-step verification, and choose Add new app. Scan the square code it shows with an authenticator app (Google Authenticator, Microsoft Authenticator or the one built into iPhone Passwords), then sign in here again and type the six digits from that app.";
