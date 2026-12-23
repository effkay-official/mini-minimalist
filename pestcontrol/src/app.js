import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import env from './config/env.js';
import { AppError } from './errors/AppError.js';
import routes from './routes/index.js';
import requestLogger from './middleware/requestLogger.js';
import notFound from './middleware/notFound.js';
import errorHandler from './middleware/errorHandler.js';
import { generalLimiter } from './middleware/rateLimit.js';

/**
 * App factory.
 *
 * We build the Express app in a function (instead of at module top level)
 * so that tests can import a fresh instance without ever starting a listener.
 * server.js is the only module that calls createApp() and binds a port.
 */
export function createApp() {
  const app = express();

  // Hide the "X-Powered-By: Express" header that advertises our stack.
  app.disable('x-powered-by');

  // Security headers (HSTS, X-Content-Type-Options, CSP, ...) on every response.
  app.use(helmet());

  // Cross-origin access. In development we reflect whoever calls (so Postman
  // and local frontends work); in production only the configured origins.
  app.use(
    cors({
      origin(origin, callback) {
        if (env.nodeEnv !== 'production' || !origin) {
          return callback(null, true);
        }
        if (env.corsOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(
          new AppError('This origin is not allowed to call the API.', {
            statusCode: 403,
            code: 'NOT_ALLOWED_BY_CORS',
          }),
        );
      },
      credentials: true,
    }),
  );

  // Parse JSON request bodies (max 1 MB). Complaints carry a description, a
  // service report a list of chemicals - neither comes close to 1 MB, and the
  // cap is what stops a hostile client parking memory with a giant body.
  app.use(express.json({ limit: '1mb' }));

  // Populate req.cookies so controllers can read the httpOnly refresh cookie.
  app.use(cookieParser());

  // Log every completed request.
  app.use(requestLogger);

  // Ceiling for general traffic / brute force.
  app.use('/api', generalLimiter);

  // Routes.
  app.use(routes);

  // 404 for anything that reached no route.
  app.use(notFound);

  // Central error handler - always registered last.
  app.use(errorHandler);

  return app;
}

export default createApp;
