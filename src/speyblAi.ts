import axios from "axios";
import { createHmac } from "crypto";
import config from "./internal/config";
import { textsFor } from "./texts";

// SPBL-2300 contract v3 with the Speybl backend (POST {SPEYBL_AI_BASE}/api/teams-ai/...).
export interface SpeyblAiMessageRequest {
  activityId: string; // Teams activity id, backend dedupes redeliveries by it (E8)
  conversationId: string;
  conversationType: string; // always "personal"; backend checks it again (AC3)
  tenantId: string; // Microsoft tenant the message came from → Speybl company (P1)
  aadObjectId: string; // backend pairs the user by it (provider_id of the azure auth provider)
  text: string;
}

export interface SpeyblAiDecisionRequest {
  activityId: string; // id of the invoke activity
  tenantId: string;
  aadObjectId: string;
  actionId: number;
  decision: "confirm" | "reject";
}

export interface SpeyblAiAction {
  id: number;
  summary: string;
  expires_at: string; // "Y-m-d H:i:s", Europe/Prague
}

export interface SpeyblAiReply {
  message: string;
  actions?: SpeyblAiAction[];
  turnId?: string; // set on /message answers; ties the Teams message to the backend turn for feedback (SPBL-2302)
}

// SPBL-2302: the bot tells the backend which Teams message carries which turn, so feedback can be matched later.
export interface SpeyblAiDeliveredRequest {
  turnId: string;
  messageId: string; // id of the bot's Teams message with the answer
  conversationId: string;
  tenantId: string;
  aadObjectId: string;
}

export interface SpeyblAiFeedbackRequest {
  activityId: string; // id of the feedback invoke
  messageId: string; // replyToId of the invoke = the rated bot message
  conversationId: string;
  tenantId: string;
  aadObjectId: string;
  reaction: "like" | "dislike";
  text: string; // free text the user wrote in the Teams feedback form, may be ""
}

// Verb of the Action.Execute buttons on a write-action card; onInvokeActivity routes on it.
export const DECISION_VERB = "speyblAiDecision";

// HMAC-SHA256 over "<timestamp>.<raw body>"; backend recomputes it and rejects stale timestamps (AC6, SEC1).
export const signBody = (timestamp: string, body: string, secret: string): string =>
  createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");

// Signed POST to the backend; returns the response body. Throws on any failure.
async function postSigned(path: string, request: { activityId?: string; turnId?: string }, timeout: number): Promise<any> {
  if (!config.SpeyblAiBase || !config.SpeyblAiSignatureSecret) {
    throw new Error("SPEYBL_AI_BASE or SPEYBL_AI_SIGNATURE_SECRET is not set");
  }
  const body = JSON.stringify(request);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const response = await axios.post(`${config.SpeyblAiBase.replace(/\/+$/, "")}${path}`, body, {
    headers: {
      "Content-Type": "application/json",
      "X-Speybl-Timestamp": timestamp,
      "X-Speybl-Signature": signBody(timestamp, body, config.SpeyblAiSignatureSecret),
    },
    timeout,
  });
  console.log(`Speybl AI ${path} ${response.status} (${request.activityId ? `activity ${request.activityId}` : `turn ${request.turnId}`})`);
  return response.data;
}

// Returns the reply to show, or null when the backend says to stay silent ({ skip: true }:
// duplicate activityId or non-personal conversation). Any failure, including 401, becomes UX4
// so a broken secret is visible to users. SEC5: never logs the question or the answer.
async function callSpeyblAi(
  path: string,
  request: { activityId: string },
  timeout: number,
  locale?: string
): Promise<SpeyblAiReply | null> {
  try {
    const data = await postSigned(path, request, timeout);
    if (data?.skip === true) {
      console.log(`Speybl AI ${path} skip (activity ${request.activityId})`);
      return null;
    }
    const message = data?.message;
    if (typeof message !== "string" || !message.trim()) {
      throw new Error("Speybl AI response has no message");
    }
    const actions = Array.isArray(data.actions) ? data.actions : undefined;
    const turnId = data.turnId != null ? String(data.turnId) : undefined;
    return { message, actions, turnId };
  } catch (error) {
    console.error(`Speybl AI ${path} failed (activity ${request.activityId}):`, (error as Error).message);
    return { message: textsFor(locale).unavailable };
  }
}

export const askSpeyblAi = (request: SpeyblAiMessageRequest, locale?: string) =>
  callSpeyblAi("/api/teams-ai/message", request, 120_000, locale);

// Runs inside the invoke turn, so it has to finish well before Teams gives up on the click.
export const sendSpeyblAiDecision = (request: SpeyblAiDecisionRequest, locale?: string) =>
  callSpeyblAi("/api/teams-ai/action", request, 10_000, locale);

// Best effort: without it the answer only loses its feedback link, the user still has the answer.
export const sendSpeyblAiDelivered = (request: SpeyblAiDeliveredRequest) =>
  postSigned("/api/teams-ai/delivered", request, 10_000).catch((error) =>
    console.error("Speybl AI /api/teams-ai/delivered failed:", (error as Error).message)
  );

export const sendSpeyblAiFeedback = (request: SpeyblAiFeedbackRequest) =>
  postSigned("/api/teams-ai/feedback", request, 10_000).catch((error) =>
    console.error(`Speybl AI /api/teams-ai/feedback failed (activity ${request.activityId}):`, (error as Error).message)
  );

// Marks a message as AI-generated (Teams shows the "AI generated" label) and turns on the 👍/👎 feedback buttons.
export const aiMessageProps = {
  entities: [
    {
      type: "https://schema.org/Message",
      "@type": "Message",
      "@context": "https://schema.org",
      "@id": "",
      additionalType: ["AIGeneratedContent"],
    },
  ],
  channelData: { feedbackLoopEnabled: true },
};

// Card for one pending write action (AC5). Only { actionId, decision } goes into the card:
// the card stays in Teams history, so no URL, header or token may be in it.
export const actionCard = (action: SpeyblAiAction, locale?: string) => {
  const t = textsFor(locale);
  return {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.4",
    body: [
      { type: "TextBlock", text: action.summary, wrap: true },
      { type: "TextBlock", text: `${t.validUntil} ${action.expires_at}`, wrap: true, isSubtle: true, size: "Small" },
    ],
    actions: [
      { type: "Action.Execute", title: t.confirm, verb: DECISION_VERB, data: { actionId: action.id, decision: "confirm" } },
      { type: "Action.Execute", title: t.reject, verb: DECISION_VERB, data: { actionId: action.id, decision: "reject" } },
    ],
  };
};

// Replaces the decided card with the backend's answer.
export const resultCard = (message: string) => ({
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
  type: "AdaptiveCard",
  version: "1.4",
  body: [{ type: "TextBlock", text: message, wrap: true }],
});
