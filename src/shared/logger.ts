const PREFIX = '[TAB-AUDIO]';

function fmt(parts: unknown[]): string {
  return parts
    .map((p) => {
      if (p instanceof Error) return `${p.name}: ${p.message}`;
      if (typeof p === 'object') {
        try {
          return JSON.stringify(p);
        } catch {
          return String(p);
        }
      }
      return String(p);
    })
    .join(' ');
}

export const log = {
  info(...args: unknown[]): void {
    console.log(PREFIX, fmt(args));
  },
  warn(...args: unknown[]): void {
    console.warn(`${PREFIX}[WARN]`, fmt(args));
  },
  error(...args: unknown[]): void {
    console.error(`${PREFIX}[ERROR]`, fmt(args));
  },
};
