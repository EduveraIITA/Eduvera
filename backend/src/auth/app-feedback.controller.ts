import { ConflictException, Controller, ForbiddenException, Post, Req } from '@nestjs/common';
import { sql } from 'kysely';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../common/request.js';
import { DatabaseService } from '../database/database.service.js';

const feedbackInput = z.strictObject({
  request_id: z.uuid(),
  message: z.string().max(4000).trim().min(1).refine(value => !value.includes('\0'), 'Feedback cannot contain a null character.'),
});

@Controller('api/v1/auth/profile/feedback')
export class AppFeedbackController {
  constructor(private readonly db: DatabaseService) {}

  @Post('/')
  async submit(@Req() request: AuthenticatedRequest) {
    if (request.executionEnvironmentView.mode !== 'live' || request.publicDemo || request.internalAgentDelegation) {
      throw new ForbiddenException('Send app feedback from your signed-in Live account.');
    }
    const input = feedbackInput.parse(request.body);
    const authorId = request.authUser.id;
    return this.db.transaction().execute(async tx => {
      const saved = await sql<{ id: string }>`
        INSERT INTO app_feedback (author_id, request_id, message)
        VALUES (${authorId}::uuid, ${input.request_id}::uuid, ${input.message})
        ON CONFLICT (author_id, request_id) DO NOTHING
        RETURNING id
      `.execute(tx);
      if (saved.rows[0]) return saved.rows[0];
      const existing = await sql<{ id: string; message: string }>`
        SELECT id, message FROM app_feedback WHERE author_id = ${authorId}::uuid AND request_id = ${input.request_id}::uuid
      `.execute(tx);
      if (existing.rows[0]?.message !== input.message) throw new ConflictException('This feedback request was already used.');
      return { id: existing.rows[0].id };
    });
  }
}
