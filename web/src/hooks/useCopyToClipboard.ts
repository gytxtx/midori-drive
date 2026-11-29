import { useCallback, useEffect, useRef, useState } from 'react';

interface UseCopyToClipboardOptions {
  /** Reset the `copied` flag after this many milliseconds; leave unset to keep it until unmount. */
  resetMs?: number;
}

/**
 * Wraps `navigator.clipboard.writeText` and reports success, so callers can surface their own
 * success/failure copy without repeating the try/catch fallback.
 */
export function useCopyToClipboard({ resetMs }: UseCopyToClipboardOptions = {}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        if (resetMs) {
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), resetMs);
        }
        return true;
      } catch {
        setCopied(false);
        return false;
      }
    },
    [resetMs],
  );

  const reset = useCallback(() => {
    window.clearTimeout(timer.current);
    setCopied(false);
  }, []);

  return { copied, copy, reset };
}
