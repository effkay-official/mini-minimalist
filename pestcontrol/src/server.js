import createApp from './app.js';
import { isProduction } from './config/env.js';
import env from './config/env.js';

const app = createApp();

const server = app.listen(env.port, () => {
  console.log(
    JSON.stringify({
      level: 'info',
      timestamp: new Date().toISOString(),
      message: `PestControl API listening on http://localhost:${env.port}`,
      environment: env.nodeEnv,
      production: isProduction,
    }),
  );
});

/**
 * Graceful shutdown.
 *
 * On SIGINT/SIGTERM we stop accepting new connections, wait for in-flight
 * requests to finish, then exit. The 10s fallback is a safety net: if the
 * server refuses to drain, force-quit instead of hanging forever.
 */
function shutdown(signal) {
  console.log(
    JSON.stringify({
      level: 'info',
      timestamp: new Date().toISOString(),
      message: `${signal} received, shutting down gracefully...`,
    }),
  );

  server.close(() => {
    console.log(
      JSON.stringify({
        level: 'info',
        timestamp: new Date().toISOString(),
        message: 'Server closed. Goodbye.',
      }),
    );
    process.exit(0);
  });

  setTimeout(() => {
    console.error(
      JSON.stringify({
        level: 'error',
        timestamp: new Date().toISOString(),
        message: 'Forced shutdown after timeout.',
      }),
    );
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Immediate, useful error when the port is already in use (EADDRINUSE).
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      JSON.stringify({
        level: 'error',
        timestamp: new Date().toISOString(),
        message: `Port ${env.port} is already in use.`,
      }),
    );
    process.exit(1);
  }
  throw err;
});
