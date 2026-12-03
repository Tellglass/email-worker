/**
 * Persist raw inbound MIME to private R2 for later download/audit.
 */

import type { Env } from './types';

export interface RawEmailArchiveMeta {
  from: string;
  to: string;
  subject?: string | null;
  messageId?: string | null;
  rawSize: number;
}

/**
 * Store a buffered raw email as message/rfc822 under raw/YYYY/MM/DD/.
 * Returns the object key on success, or null if the put failed.
 */
export async function storeRawEmail(
  env: Env,
  rawEmail: ArrayBuffer,
  meta: RawEmailArchiveMeta
): Promise<string | null> {
  if (!env.EMAIL_BUCKET) {
    console.warn('⚠️ EMAIL_BUCKET binding missing — raw email not archived');
    return null;
  }

  const key = buildRawEmailKey();
  const customMetadata: Record<string, string> = {
    from: truncateMeta(meta.from),
    to: truncateMeta(meta.to),
    rawSize: String(meta.rawSize),
  };

  if (meta.subject) {
    customMetadata.subject = truncateMeta(meta.subject);
  }
  if (meta.messageId) {
    customMetadata.messageId = truncateMeta(meta.messageId);
  }

  try {
    await env.EMAIL_BUCKET.put(key, rawEmail, {
      httpMetadata: {
        contentType: 'message/rfc822',
      },
      customMetadata,
    });
    return key;
  } catch (error) {
    console.error('❌ Failed to archive raw email to R2:', {
      key,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * Object key: raw/YYYY/MM/DD/{isoTimestamp}-{shortId}.eml
 */
function buildRawEmailKey(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = String(now.getUTCDate()).padStart(2, '0');
  const iso = now.toISOString().replace(/[:.]/g, '-');
  const shortId = crypto.randomUUID().slice(0, 8);
  return `raw/${year}/${month}/${day}/${iso}-${shortId}.eml`;
}

/** R2 custom metadata values must stay reasonably short */
function truncateMeta(value: string, max = 1024): string {
  return value.length <= max ? value : value.slice(0, max);
}
