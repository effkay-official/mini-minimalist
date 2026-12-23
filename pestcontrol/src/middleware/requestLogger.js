/**
 * Request logger middleware.
 *
 * Wraps every request, starts a timer, and logs one structured JSON line when
 * the response finishes (including for errors and 4xx/5xx). `res.on('finish')`
 * fires after headers are sent, which is why duration and statusCode are known.
 *
 * Structured (JSON) single-line output is chosen so logs are greppable and can
 * be shipped to log aggregation tools later. A dedicated logging library
 * (pino/winston) replaces this in the production-prep phase.
 */
export function requestLogger(req, res, next) {
  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;

    console.log(
      JSON.stringify({
        level: 'info',
        timestamp: new Date().toISOString(),
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Number(durationMs.toFixed(2)),
      }),
    );
  });

  next();
}

export default requestLogger;
