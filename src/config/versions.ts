import { version, antiCheatVersion } from '../../package.json'

// Release metadata belongs to the installed build, not a remote setting.
// All version displays and diagnostics must use these shared exports.
export const APP_VERSION = version
export const ANTI_CHEAT_VERSION = antiCheatVersion

export const RELEASE_VERSIONS = Object.freeze({
  appVersion: APP_VERSION,
  antiCheatVersion: ANTI_CHEAT_VERSION,
})
