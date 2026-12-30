export const RATE_LIMITS_TOPIC = 'codex.rate-limits';
export const RATE_LIMITS_SNAPSHOT = 'rate-limits';
export const RATE_LIMITS_PATCH = 'rate-limits-updated';

export const accountRateLimitsTopic = id => `${RATE_LIMITS_TOPIC}.a${id}`;
export const QUOTA_CACHE_MS = 60_000;
