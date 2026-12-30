import { z } from 'zod';

const seconds = (fallback: number) => z.coerce.number().int().positive().default(fallback);

/** Zero picks any free port, for tests. */
const metricsPort = (fallback: number) =>
  z.coerce.number().int().min(0).max(65_535).default(fallback);

/** An unset variable and an empty one in .env mean the same thing. */
const optionalText = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const configSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    /** For metrics, away from the public port. The two processes run side by side. */
    API_METRICS_PORT: metricsPort(4001),
    WORKER_METRICS_PORT: metricsPort(4002),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    /** Keeps this deployment's keys and messages apart from others on the same Redis. */
    REDIS_PREFIX: z
      .string()
      .regex(/^[\w-]+$/, 'may only use letters, digits, - and _')
      .default('darkstore'),
    WEB_ORIGINS: z
      .string()
      .transform((value) => value.split(',').map((origin) => origin.trim()))
      .pipe(z.array(z.url()).min(1)),
    JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
    ACCESS_TOKEN_TTL_SECONDS: seconds(10 * 60),
    REFRESH_TOKEN_TTL_SECONDS: seconds(14 * 24 * 60 * 60),
    TRUST_PROXY: z.string().default('loopback'),
    /** How long stock is held while a customer pays. */
    RESERVATION_TTL_SECONDS: seconds(10 * 60),
    /** Delivery is simulated: how long a packed order waits, and how long the ride takes. */
    DISPATCH_AFTER_SECONDS: seconds(15),
    DELIVER_AFTER_SECONDS: seconds(45),
    PAYMENT_PROVIDER: z.enum(['mock', 'razorpay']).default('mock'),
    RAZORPAY_KEY_ID: optionalText,
    RAZORPAY_KEY_SECRET: optionalText,
    RAZORPAY_WEBHOOK_SECRET: optionalText,
    /** The forecasting service. Without it, forecasts are a moving average. */
    STOCKSENSE_URL: optionalText.pipe(z.url().optional()),
  })
  .superRefine((config, context) => {
    const { RAZORPAY_KEY_ID: keyId } = config;
    // This project must never move real money, whatever ends up in .env.
    if (keyId && !keyId.startsWith('rzp_test_')) {
      context.addIssue({
        code: 'custom',
        path: ['RAZORPAY_KEY_ID'],
        message: 'must be a test key (rzp_test_...)',
      });
    }
    if (config.PAYMENT_PROVIDER !== 'razorpay') return;
    for (const name of [
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
      'RAZORPAY_WEBHOOK_SECRET',
    ] as const) {
      if (!config[name]) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: 'is required when PAYMENT_PROVIDER=razorpay',
        });
      }
    }
  });

export type Config = z.infer<typeof configSchema>;

/** Fails at startup, naming every bad variable, rather than later on first use. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = configSchema.safeParse(env);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid configuration (see .env.example):\n${problems.join('\n')}`);
}
