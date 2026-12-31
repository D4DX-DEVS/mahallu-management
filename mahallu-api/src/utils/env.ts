/**
 * Environment gates that must FAIL CLOSED.
 *
 * `NODE_ENV !== 'production'` treated every other value ("staging", "prod", "Production", a typo)
 * as development, and development mode returns one-time codes in API responses. The check is now an
 * explicit allow-list: only the exact values below count as a development environment, and anything
 * else - including an unexpected or mistyped value - gets production behaviour.
 */
const DEV_ENVIRONMENTS = new Set(['development', 'test']);

export const isDevelopmentEnvironment = (): boolean =>
  DEV_ENVIRONMENTS.has(String(process.env.NODE_ENV ?? ''));

/**
 * Whether one-time codes are made up locally and returned in the response instead of sent by WhatsApp.
 *
 * NODE_ENV alone is not enough: a public server left on NODE_ENV=development handed the code of any
 * account to whoever asked for it. A developer has to ask for this as well, with OTP_DEV_ECHO=true.
 * Never set it on a server other people can reach.
 */
export const isLocalOtpEnabled = (): boolean =>
  isDevelopmentEnvironment() && process.env.OTP_DEV_ECHO === 'true';
