import type { ErrorRequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { PlacesProviderError } from '../places.js';
import { logger, serializeError } from '../logger.js';

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const requestId = String(res.locals.requestId ?? 'unknown');
  const isDatabaseConfigurationError = error instanceof Error
    && /Environment variable not found: DATABASE_URL/i.test(error.message);
  const isDatabaseCredentialsError = error instanceof Error
    && /Authentication failed against database server|provided database credentials.*not valid|P1000/i.test(error.message);
  const isDatabaseConnectionError = error instanceof Error
    && /Can't reach database server|P1001/i.test(error.message);
  const isPlacesProviderError = error instanceof PlacesProviderError;
  const isMalformedJson = error instanceof SyntaxError && 'body' in error;
  const status = error instanceof jwt.JsonWebTokenError ? 401
    : isDatabaseConfigurationError || isDatabaseCredentialsError || isDatabaseConnectionError || isPlacesProviderError ? 503
      : isMalformedJson ? 400 : 500;
  const code = error instanceof jwt.JsonWebTokenError ? 'INVALID_SESSION'
    : isDatabaseConfigurationError ? 'DATABASE_NOT_CONFIGURED'
      : isDatabaseCredentialsError ? 'DATABASE_AUTHENTICATION_FAILED'
        : isDatabaseConnectionError ? 'DATABASE_UNAVAILABLE'
          : isPlacesProviderError ? error.code
            : isMalformedJson ? 'INVALID_JSON' : 'INTERNAL_ERROR';
  const message = error instanceof jwt.JsonWebTokenError ? 'Your session is invalid. Sign in again.'
    : isDatabaseConfigurationError
      ? 'Your database is not configured yet. Add DATABASE_URL to backend/.env using your Supabase PostgreSQL connection string, then restart the backend.'
      : isDatabaseCredentialsError
        ? 'Supabase rejected the database credentials. Update DATABASE_URL in backend/.env with the correct Supabase connection string and password, then restart the backend.'
        : isDatabaseConnectionError
          ? 'The database could not be reached. Check your Supabase connection string and network access, then retry.'
          : isPlacesProviderError
            ? error.message
            : isMalformedJson
              ? 'The request could not be read. Refresh the page and try again.'
              : 'Something went wrong on our end. Please try again.';

  if (status >= 500 || isPlacesProviderError) {
    logger.error('http.request_failed', {
      requestId,
      method: req.method,
      path: req.path,
      code,
      error: serializeError(error),
    });
  } else if (status >= 400) {
    logger.warn('http.request_rejected', { requestId, method: req.method, path: req.path, code });
  }

  res.status(status).json({
    error: isPlacesProviderError ? message : status >= 500 ? 'Something went wrong. Please try again in a moment.' : message,
    code,
    requestId,
  });
};
