import { RequirePermission } from "../roles/permissions.js";
// @ts-nocheck
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req, Res } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
import type { AuthenticatedRequest } from "../common/request.js";
import { ChatService, type ChatUpload } from "./chat.service.js";

async function messageBody(request: AuthenticatedRequest): Promise<{ body: Record<string, unknown>; upload?: ChatUpload }> {
  if (!request.isMultipart()) return { body: (request.body ?? {}) as Record<string, unknown> };
  const body: Record<string, unknown> = {};
  let upload: ChatUpload | undefined;
  for await (const part of request.parts()) {
    if (part.type === "file") {
      if (part.fieldname !== "file") {
        await part.toBuffer();
        continue;
      }
      if (upload) throw new (await import("@nestjs/common")).BadRequestException("Only one attachment can be sent per message.");
      upload = { filename: part.filename, mimetype: part.mimetype, data: await part.toBuffer() };
    } else {
      body[part.fieldname] = part.value;
    }
  }
  return { body, ...(upload ? { upload } : {}) };
}

@ApiTags("chat")
@ApiCookieAuth()
@Controller("api/v1/chat")
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get("reports/")
  @RequirePermission("safeguarding.review")
  reports(@Req() request: AuthenticatedRequest, @Query("status") status?: string,
    @Query("q") q?: string, @Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    return this.chat.reports(request.authUser, status, { q, limit, cursor });
  }

  @Get("reports/reviewers/")
  @RequirePermission("safeguarding.review")
  reportReviewers(@Req() request: AuthenticatedRequest) {
    return this.chat.reportReviewers(request.authUser);
  }

  @Get("reports/:reportId/")
  @RequirePermission("safeguarding.review")
  reportDetail(
    @Req() request: AuthenticatedRequest,
    @Param("reportId") reportId: string,
  ) {
    return this.chat.report(request.authUser, reportId);
  }

  @Patch("reports/:reportId/")
  @HttpCode(200)
  @RequirePermission("safeguarding.review")
  updateReport(
    @Req() request: AuthenticatedRequest,
    @Param("reportId") reportId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.chat.updateReport(request.authUser, reportId, body, request);
  }

  @Get("conversations/")
  @RequirePermission("messages.view")
  conversations(@Req() request: AuthenticatedRequest, @Query("pagination") pagination?: string, @Query("q") q?: string, @Query("cursor") cursor?: string, @Query("student_id") studentId?: string) {
    return this.chat.conversations(request.authUser, { pagination, q, cursor, student_id: studentId });
  }

  @Get("conversations/:conversationId/")
  @RequirePermission("messages.view")
  conversation(
    @Req() request: AuthenticatedRequest,
    @Param("conversationId") conversationId: string,
    @Query("student_id") studentId?: string,
    @Query("for_send") forSend?: string,
    @Query("reply_to_id") replyToId?: string,
  ) {
    if (forSend === "1") return this.chat.messageSendReview(request.authUser, conversationId, studentId, replyToId);
    return this.chat.conversation(request.authUser, conversationId, studentId);
  }

  @Get("recipients/")
  @RequirePermission("messages.view")
  recipients(@Req() request: AuthenticatedRequest, @Query("student_id") studentId?: string, @Query("purpose") purpose?: "direct" | "group") {
    return this.chat.recipients(request.authUser, studentId, purpose ?? "direct");
  }

  @Post("groups/")
  @RequirePermission("groups.create")
  createGroup(@Req() request: AuthenticatedRequest) {
    return this.chat.createGroup(request.authUser, request.body, request);
  }

  @Get("policy/")
  @RequirePermission("messages.view")
  policy(@Req() request: AuthenticatedRequest) {
    return this.chat.policyForUser(request.authUser);
  }

  @Post("conversations/")
  @RequirePermission("messages.send")
  createConversation(@Req() request: AuthenticatedRequest) {
    return this.chat.createConversation(request.authUser, request.body, request);
  }

  @Get("conversations/:conversationId/messages/")
  @RequirePermission("messages.view")
  messages(
    @Req() request: AuthenticatedRequest,
    @Param("conversationId") conversationId: string,
    @Query("before") before?: string,
    @Query("cursor") cursor?: string,
    @Query("through_cursor") throughCursor?: string,
    @Query("student_id") studentId?: string,
  ) {
    return studentId === undefined
      ? this.chat.messages(request.authUser, conversationId, before, cursor, throughCursor)
      : this.chat.messages(request.authUser, conversationId, before, cursor, throughCursor, studentId);
  }

  @Post("conversations/:conversationId/messages/")
  @RequirePermission("messages.send")
  async send(
    @Req() request: AuthenticatedRequest,
    @Param("conversationId") conversationId: string,
  ) {
    const parsed = await messageBody(request);
    return this.chat.send(request.authUser, conversationId, parsed.body, parsed.upload, request);
  }

  @Post("conversations/:conversationId/read/")
  @HttpCode(200)
  @RequirePermission("messages.view")
  read(@Req() request: AuthenticatedRequest, @Param("conversationId") conversationId: string) {
    return this.chat.markRead(request.authUser, conversationId, request);
  }

  @Patch("conversations/:conversationId/messages/:messageId/")
  @HttpCode(200)
  @RequirePermission("messages.send")
  edit(@Req() request: AuthenticatedRequest, @Param("conversationId") conversationId: string, @Param("messageId") messageId: string) {
    return this.chat.editMessage(request.authUser, conversationId, messageId, request.body, request);
  }

  @Post("conversations/:conversationId/messages/:messageId/report/")
  @HttpCode(200)
  report(
    @Req() request: AuthenticatedRequest,
    @Param("conversationId") conversationId: string,
    @Param("messageId") messageId: string,
  ) {
    return this.chat.reportMessage(request.authUser, conversationId, messageId, request.body, request);
  }

  @Get("conversations/:conversationId/messages/:messageId/attachment/")
  @RequirePermission("messages.view")
  async attachment(
    @Req() request: AuthenticatedRequest,
    @Res() reply: FastifyReply,
    @Param("conversationId") conversationId: string,
    @Param("messageId") messageId: string,
  ) {
    const result = await this.chat.attachment(request.authUser, conversationId, messageId);
    const filename = result.attachment.original_name.replace(/[\r\n"]/g, "_");
    reply.type(result.attachment.content_type || "application/octet-stream");
    reply.header("Content-Disposition", `inline; filename="${filename}"`);
    reply.header("X-ThatCampus-Evidence-Mode", result.evidence_mode);
    reply.header("X-ThatCampus-Source-Content-Omitted", String(result.source_content_omitted));
    return reply.send(result.stream);
  }
}
