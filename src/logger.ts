type LogContext = Record<string, unknown>;

function redact(value: string) {
  return value
    .replace(/(postgres(?:ql)?:\/\/[^:\s/@]+:)[^@\s/]+(@)/gi, '$1[REDACTED]$2')
    .replace(/((?:password|token|secret)=)[^\s&]+/gi, '$1[REDACTED]');
}

function write(level: 'info' | 'warn' | 'error', event: string, context: LogContext = {}) {
  const record = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...context,
  };
  const line = JSON.stringify(record);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
}

export const logger = {
  info: (event: string, context?: LogContext) => write('info', event, context),
  warn: (event: string, context?: LogContext) => write('warn', event, context),
  error: (event: string, context?: LogContext) => write('error', event, context),
};

export function serializeError(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: redact(error.message),
      stack: error.stack ? redact(error.stack) : undefined,
      cause: error.cause instanceof Error ? { name: error.cause.name, message: redact(error.cause.message) } : undefined,
    };
  }
  return { value: String(error) };
}