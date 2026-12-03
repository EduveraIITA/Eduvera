import { Injectable } from '@nestjs/common';
import type { AuthenticatedRequest, AuthUser } from '../../common/request.js';
import { DatabaseService } from '../../database/database.service.js';
import { SchoolEventService } from '../../school/school-event.service.js';
import { ChatService, type ChatUpload } from '../chat.service.js';
import { MatrixTransportService } from './matrix-transport.service.js';
import { ChatModelBridgeService } from '../chat-model-bridge.service.js';

/**
 * Keep the established authorization, audit, notification, edit and report contracts.
 * PostgreSQL is the governed read projection during migration; Synapse receives a
 * transactionally enqueued, ordered event stream. Never call this an E2EE client.
 */
@Injectable()
export class MatrixChatService extends ChatService {
  constructor(db: DatabaseService, events: SchoolEventService, model: ChatModelBridgeService, private readonly matrix: MatrixTransportService) {
    super(db, events, model);
  }
  override async send(user: AuthUser, conversationId: string, input: unknown, upload: ChatUpload | undefined, request: AuthenticatedRequest) {
    const result = await super.send(user,conversationId,input,upload,request);
    // Network calls belong in the durable worker, not the request's critical path.
    const delivery = await this.matrix.deliveryForMessages([result.id]);
    const state = delivery.get(result.id);
    return { ...result, transport: state === 'captured_in_simulation' ? 'simulation' : delivery.has(result.id) ? 'matrix' : 'legacy',
      transport_state: state ?? 'stored' };
  }
  override async messages(user: AuthUser, conversationId: string, before?: string, cursor?: string, throughCursor?: string, studentId?: string) {
    const result = await super.messages(user,conversationId,before,cursor,throughCursor,studentId);
    const delivery = await this.matrix.deliveryForMessages(result.results.map(message => message.id));
    return { ...result, results: result.results.map(message => {
      const state = delivery.get(message.id);
      return { ...message, transport: state === 'captured_in_simulation' ? 'simulation' : delivery.has(message.id) ? 'matrix' : 'legacy',
        transport_state: state ?? 'stored' };
    }) };
  }
}
