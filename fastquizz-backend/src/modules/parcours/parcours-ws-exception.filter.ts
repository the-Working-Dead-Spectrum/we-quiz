import { ArgumentsHost, BadRequestException, Catch, ExceptionFilter, Logger } from '@nestjs/common';
import { WsException } from '@nestjs/websockets';
import { WebSocket } from 'ws';
import { isParcoursErrorPayload, ParcoursErrorPayload } from './parcours-errors';

const MAX_VALIDATION_MESSAGE_LENGTH = 300;
const INTERNAL_ERROR_MESSAGE = 'An unexpected error occurred';

/** Catch-all filter for the Parcours gateway (`error` event). Mirrors the Petit Bac / Truth or Dare filters. */
@Catch()
export class ParcoursWsExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ParcoursWsExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const client = host.switchToWs().getClient<WebSocket | undefined>();
    const payload = this.toPayload(exception);
    if (!client || client.readyState !== WebSocket.OPEN) return;
    try {
      client.send(JSON.stringify({ event: 'error', data: payload }));
    } catch (sendError) {
      this.logger.warn(`Failed to send error event: ${describe(sendError)}`);
    }
  }

  toPayload(exception: unknown): ParcoursErrorPayload {
    if (exception instanceof WsException) {
      const error = exception.getError();
      if (isParcoursErrorPayload(error)) return { code: error.code, message: error.message };
    }
    if (exception instanceof BadRequestException) {
      return { code: 'VALIDATION_ERROR', message: extractValidationMessage(exception) };
    }
    const stack = exception instanceof Error ? exception.stack : undefined;
    this.logger.error(`Unhandled exception in parcours gateway: ${describe(exception)}`, stack);
    return { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE };
  }
}

function extractValidationMessage(exception: BadRequestException): string {
  const response = exception.getResponse();
  let message: string = exception.message;
  if (typeof response === 'object' && response !== null) {
    const raw = (response as { message?: unknown }).message;
    if (Array.isArray(raw)) message = raw.filter((item): item is string => typeof item === 'string').join('; ');
    else if (typeof raw === 'string') message = raw;
  }
  if (!message) message = 'Invalid payload';
  return message.length > MAX_VALIDATION_MESSAGE_LENGTH
    ? `${message.slice(0, MAX_VALIDATION_MESSAGE_LENGTH)}...`
    : message;
}

function describe(value: unknown): string {
  return value instanceof Error ? `${value.name}: ${value.message}` : String(value);
}