// Server-only configuration. Values come from Vercel → Settings → Environment
// Variables (or a local, git-ignored .env during development).

export class ConfigError extends Error {}

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new ConfigError(`Missing environment variable ${name}`);
  return value;
}

export const DEFAULT_ONBOARDING_RECIPIENT = "mailing.tttt@gmail.com";

export const onboardingRecipient = (): string =>
  process.env.ONBOARDING_RECIPIENT?.trim() || DEFAULT_ONBOARDING_RECIPIENT;
