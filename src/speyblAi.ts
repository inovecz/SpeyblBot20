import axios from "axios";
import { createHmac } from "crypto";
import config from "./internal/config";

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
}

// Verb of the Action.Execute buttons on a write-action card; onInvokeActivity routes on it.
export const DECISION_VERB = "speyblAiDecision";

// UX4 from the DoD.
export const UNAVAILABLE_MESSAGE =
  "Teď vám nedokážu odpovědět. Zkuste to prosím za chvíli, případně se zeptejte přímo ve Speyblu.";

// HMAC-SHA256 over "<timestamp>.<raw body>"; backend recomputes it and rejects stale timestamps (AC6, SEC1).
export const signBody = (timestamp: string, body: string, secret: string): string =>
  createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");

// Returns the reply to show, or null when the backend says to stay silent ({ skip: true }:
// duplicate activityId or non-personal conversation). Any failure, including 401, becomes UX4
// so a broken secret is visible to users. SEC5: never logs the question or the answer.
async function callSpeyblAi(path: string, request: { activityId: string }, timeout: number): Promise<SpeyblAiReply | null> {
  try {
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
    if (response.data?.skip === true) {
      console.log(`Speybl AI ${path} skip (activity ${request.activityId})`);
      return null;
    }
    console.log(`Speybl AI ${path} ${response.status} (activity ${request.activityId})`);
    const message = response.data?.message;
    if (typeof message !== "string" || !message.trim()) {
      throw new Error("Speybl AI response has no message");
    }
    const actions = Array.isArray(response.data.actions) ? response.data.actions : undefined;
    return { message, actions };
  } catch (error) {
    console.error(`Speybl AI ${path} failed (activity ${request.activityId}):`, (error as Error).message);
    return { message: UNAVAILABLE_MESSAGE };
  }
}

export const askSpeyblAi = (request: SpeyblAiMessageRequest) =>
  callSpeyblAi("/api/teams-ai/message", request, 120_000);

// Runs inside the invoke turn, so it has to finish well before Teams gives up on the click.
export const sendSpeyblAiDecision = (request: SpeyblAiDecisionRequest) =>
  callSpeyblAi("/api/teams-ai/action", request, 10_000);

// Card for one pending write action (AC5). Only { actionId, decision } goes into the card:
// the card stays in Teams history, so no URL, header or token may be in it.
export const actionCard = (action: SpeyblAiAction) => ({
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
  type: "AdaptiveCard",
  version: "1.4",
  body: [
    { type: "TextBlock", text: action.summary, wrap: true },
    { type: "TextBlock", text: `Platí do ${action.expires_at}`, wrap: true, isSubtle: true, size: "Small" },
  ],
  actions: [
    { type: "Action.Execute", title: "Potvrdit", verb: DECISION_VERB, data: { actionId: action.id, decision: "confirm" } },
    { type: "Action.Execute", title: "Zamítnout", verb: DECISION_VERB, data: { actionId: action.id, decision: "reject" } },
  ],
});

// Replaces the decided card with the backend's answer.
export const resultCard = (message: string) => ({
  $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
  type: "AdaptiveCard",
  version: "1.4",
  body: [{ type: "TextBlock", text: message, wrap: true }],
});
