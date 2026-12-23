// The director's sign-up settings rule (#161). It lives once in
// @runout/domain/director/signup-settings, shared with the phone app.
export { capFromSpots, settingsSender, spotsRefused, toggleOpen } from "@runout/domain/director/signup-settings";
export type { SaveIo, SettingsSaved, SignupSettings } from "@runout/domain/director/signup-settings";
