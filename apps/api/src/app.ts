import type { Database } from '@darkstore/db';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { createAccessTokens } from './modules/auth/access-tokens';
import { authRoutes } from './modules/auth/routes';
import { healthRoutes } from './modules/health/routes';
import { managerRoutes } from './modules/manager/routes';
import { pickingRoutes } from './modules/picking/routes';
import { storeRoutes } from './modules/store/routes';
import type { Config } from './platform/config';
import { errorHandler, notFoundHandler } from './platform/errors';
import { requestLogger } from './platform/logger';
import { originCheck } from './platform/origin-check';
import { mountRoutes } from './platform/routes';

export interface AppDependencies {
  config: Config;
  db: Database;
  redis: Redis;
  logger: Logger;
}

export function createApp(deps: AppDependencies) {
  const { config, logger } = deps;
  const accessTokens = createAccessTokens({
    secret: config.JWT_SECRET,
    ttlSeconds: config.ACCESS_TOKEN_TTL_SECONDS,
  });

  const routes = [
    ...healthRoutes(deps),
    ...authRoutes({ ...deps, accessTokens }),
    ...managerRoutes(deps),
    ...pickingRoutes(deps),
    ...storeRoutes(deps),
  ];

  const app = express();
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(requestLogger(logger));
  app.use(helmet());
  app.use(originCheck(config.WEB_ORIGINS));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  mountRoutes(app, routes, accessTokens);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, routes, accessTokens };
}
