import type { Database } from '@darkstore/db';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { createAccessTokens } from './modules/auth/access-tokens';
import { authRoutes } from './modules/auth/routes';
import { cartRoutes } from './modules/cart/routes';
import { catalogRoutes } from './modules/catalog/routes';
import { createForecaster } from './modules/forecast/forecaster';
import type { ForecastProvider } from './modules/forecast/provider';
import { createStockSense } from './modules/forecast/stocksense';
import { healthRoutes } from './modules/health/routes';
import { managerRoutes } from './modules/manager/routes';
import { orderRoutes } from './modules/orders/routes';
import { paymentRoutes } from './modules/payments/routes';
import { setUpPayments, type PaymentSetup } from './modules/payments/setup';
import { pickingRoutes } from './modules/picking/routes';
import { storeRoutes } from './modules/store/routes';
import type { Config } from './platform/config';
import { errorHandler, notFoundHandler } from './platform/errors';
import { requestLogger } from './platform/logger';
import { measureRequests, type Metrics } from './platform/metrics';
import { originCheck } from './platform/origin-check';
import { mountRoutes } from './platform/routes';

export interface AppDependencies {
  config: Config;
  db: Database;
  redis: Redis;
  logger: Logger;
  metrics: Metrics;
  /** Tests pass their own; otherwise it is built from the config. */
  payments?: PaymentSetup;
  forecastProvider?: ForecastProvider;
}

export function createApp(deps: AppDependencies) {
  const { config, logger, metrics } = deps;
  const accessTokens = createAccessTokens({
    secret: config.JWT_SECRET,
    ttlSeconds: config.ACCESS_TOKEN_TTL_SECONDS,
  });

  const shop = { ...deps, payments: deps.payments ?? setUpPayments(config) };
  const provider =
    deps.forecastProvider ??
    (config.STOCKSENSE_URL ? createStockSense(config.STOCKSENSE_URL) : undefined);
  const forecast = createForecaster({ db: deps.db, logger, provider });

  const routes = [
    ...healthRoutes(deps),
    ...authRoutes({ ...deps, accessTokens }),
    ...managerRoutes({ ...deps, forecast }),
    ...pickingRoutes(deps),
    ...storeRoutes(deps),
    ...catalogRoutes(deps),
    ...cartRoutes(deps),
    ...orderRoutes(shop),
    ...paymentRoutes(shop),
  ];

  const app = express();
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(requestLogger(logger));
  app.use(measureRequests(metrics));
  app.use(helmet());
  app.use(originCheck(config.WEB_ORIGINS));
  // Webhook signatures cover the exact bytes sent, so those bodies are left unparsed.
  app.use('/api/webhooks', express.raw({ type: () => true, limit: '1mb' }));
  const json = express.json({ limit: '100kb' });
  app.use((req, res, next) => {
    if (Buffer.isBuffer(req.body)) next();
    else json(req, res, next);
  });
  app.use(cookieParser());
  mountRoutes(app, routes, accessTokens);
  app.use(notFoundHandler);
  app.use(errorHandler(metrics));

  return { app, routes, accessTokens };
}
