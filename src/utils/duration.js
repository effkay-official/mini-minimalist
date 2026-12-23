/**
 * Convert a config value like "15m" / "7d" into milliseconds.
 *
 * jsonwebtoken accepts these shorthand strings directly, but the database
 * needs an actual DateTime for expiry checks, so we parse the same format
 * here. Defaults to 7 days for an unrecognized value rather than crashing the
 * boot - a config typo should not take the API down.
 */
const MULTIPLIERS = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

const PATTERN = /^(\d+)([smhd])$/;

export function durationToMs(value) {
  const match = PATTERN.exec(String(value ?? ''));
  if (!match) {
    return 7 * 86_400_000;
  }
  return Number(match[1]) * MULTIPLIERS[match[2]];
}

export default durationToMs;
