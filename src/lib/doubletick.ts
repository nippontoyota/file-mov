import 'server-only';
import { normalizeWhatsappPhone } from '@/modules/notifications/templates';

export interface DoubleTickSendInput {
  messageId: string;
  to: string;
  templateName: string;
  language: string;
  placeholders: string[];
}

export type DoubleTickSendResult =
  | { mode: 'sent'; providerMessageId: string }
  | { mode: 'simulated'; reason: string }
  | { mode: 'failed'; error: string };

const DOUBLETICK_TEMPLATE_URL = 'https://public.doubletick.io/whatsapp/message/template';

export function buildDoubleTickTemplatePayload(
  input: DoubleTickSendInput,
  fromNumber: string,
) {
  return {
    messages: [
      {
        to: input.to,
        from: fromNumber,
        messageId: input.messageId,
        content: {
          templateName: input.templateName,
          language: input.language || 'en',
          templateData: {
            body: {
              placeholders: input.placeholders,
            },
          },
        },
      },
    ],
  };
}

export async function sendDoubleTickTemplateMessage(
  input: DoubleTickSendInput,
): Promise<DoubleTickSendResult> {
  const apiKey = (process.env.DOUBLETICK_API_KEY || '').trim();
  const fromNumber = normalizeWhatsappPhone(process.env.DOUBLETICK_FROM_NUMBER);

  if (!apiKey || !fromNumber) {
    return {
      mode: 'simulated',
      reason: 'DoubleTick API key/sender not configured — logged locally without external delivery.',
    };
  }

  const normalizedTo = normalizeWhatsappPhone(input.to);
  if (!normalizedTo) {
    return { mode: 'failed', error: 'Invalid SO WhatsApp phone number.' };
  }

  const payload = buildDoubleTickTemplatePayload(
    { ...input, to: normalizedTo },
    fromNumber,
  );

  try {
    const res = await fetch(DOUBLETICK_TEMPLATE_URL, {
      method: 'POST',
      headers: {
        Authorization: apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });

    const rawText = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const msg =
        (parsed && typeof parsed.message === 'string' && parsed.message) ||
        `DoubleTick HTTP ${res.status}`;
      return { mode: 'failed', error: msg.slice(0, 400) };
    }

    const firstMsg =
      parsed && Array.isArray(parsed.messages) && parsed.messages[0] && typeof parsed.messages[0] === 'object'
        ? (parsed.messages[0] as Record<string, unknown>)
        : null;
    const providerMessageId = String(
      (firstMsg && (firstMsg.messageId || firstMsg.id)) ||
        (parsed && (parsed.messageId || parsed.id)) ||
        input.messageId,
    );

    return { mode: 'sent', providerMessageId };
  } catch (err) {
    return {
      mode: 'failed',
      error: err instanceof Error ? err.message.slice(0, 400) : 'DoubleTick request failed.',
    };
  }
}
