import axios from "axios";
import { ActivityTypes, CardFactory, InvokeResponse, TeamsActivityHandler, TurnContext } from "botbuilder";
import { generateAdaptiveCard } from "./utils/utils";
import {
  actionCard,
  aiMessageProps,
  askSpeyblAi,
  DECISION_VERB,
  resultCard,
  sendSpeyblAiDecision,
  sendSpeyblAiDelivered,
  sendSpeyblAiFeedback,
} from "./speyblAi";
import { textsFor } from "./texts";
import { isAllowedCallbackUrl } from "./callbackUrl";
import { notificationApp } from "./internal/initialize";
import config from "./internal/config";

const tenantIdOf = (activity: TurnContext["activity"]): string =>
  activity.conversation.tenantId ?? activity.channelData?.tenant?.id ?? "";

// Teams activity handler.
// You can add your customization code here to extend your bot logic if needed.
export class TeamsBot extends TeamsActivityHandler {

  constructor() {
    super();

    this.onMessage(async (context, next) => {
      const activity = context.activity;
      const text = activity.text?.trim();
      // AC3: only 1:1 chats are answered; group chats and channels get no reply.
      if (activity.conversation.conversationType !== "personal" || !text) {
        console.log(`Ignored message ${activity.id}: conversationType=${activity.conversation.conversationType}, empty=${!text}`);
        await next();
        return;
      }
      // SPBL-2302: "help" (the manifest command) is answered by the bot itself, without the backend.
      if (/^(help|nápověda|napoveda)$/i.test(text)) {
        await context.sendActivity({ type: ActivityTypes.Message, text: textsFor(activity.locale).help, textFormat: "markdown" });
        await next();
        return;
      }
      await context.sendActivity({ type: ActivityTypes.Typing });
      const reference = TurnContext.getConversationReference(activity);
      // Reply proactively: the agent can run longer than the ~15 s Teams allows for a turn (E7).
      // Identity comes only from the activity, which the adapter has already authenticated (Bot Framework JWT).
      void askSpeyblAi({
        activityId: activity.id,
        conversationId: activity.conversation.id,
        conversationType: activity.conversation.conversationType,
        tenantId: tenantIdOf(activity),
        aadObjectId: activity.from.aadObjectId ?? "",
        text,
      }, activity.locale)
        .then(async (reply) => {
          if (reply === null) {
            return;
          }
          // "" not undefined: botbuilder treats a non-string as a ClaimsIdentity (BOT_ID is unset in the Test Tool).
          await notificationApp.adapter.continueConversationAsync(config.MicrosoftAppId ?? "", reference, async (ctx) => {
            const sent = await ctx.sendActivity({
              type: ActivityTypes.Message,
              text: reply.message,
              textFormat: "markdown",
              ...(reply.turnId ? aiMessageProps : {}),
            });
            if (reply.turnId && sent?.id) {
              void sendSpeyblAiDelivered({
                turnId: reply.turnId,
                messageId: sent.id,
                conversationId: activity.conversation.id,
                tenantId: tenantIdOf(activity),
                aadObjectId: activity.from.aadObjectId ?? "",
              });
            }
            for (const action of reply.actions ?? []) {
              await ctx.sendActivity({
                type: ActivityTypes.Message,
                attachments: [CardFactory.adaptiveCard(actionCard(action, activity.locale))],
              });
            }
          });
        })
        .catch((error) => console.error("Cannot send Speybl AI reply:", (error as Error).message));
      await next();
    });

    this.onMembersAdded(async (context, next) => {
      for (const member of context.activity.membersAdded) {
        if (member.id) {
          await context.sendActivity({ type: ActivityTypes.Message, text: textsFor(context.activity.locale).welcome, textFormat: "markdown" });
          break;
        }
      }
      await next();
    });

    this.onInvokeActivity = async (context: TurnContext): Promise<InvokeResponse> => {
      // SPBL-2302: 👍/👎 (and optional text) from the Teams feedback loop on an AI answer.
      if (context.activity.name === "message/submitAction" && context.activity.value?.actionName === "feedback") {
        const activity = context.activity;
        if (!activity.replyToId) {
          // Without the rated message's id the backend cannot match the feedback to an answer.
          console.warn(`Feedback invoke ${activity.id} has no replyToId, not sent`);
          return { status: 200, body: {} };
        }
        const actionValue = activity.value.actionValue ?? {};
        let text = "";
        try {
          text = String(JSON.parse(actionValue.feedback ?? "{}")?.feedbackText ?? "");
        } catch {
          // Teams sends the form as a JSON string; anything else is treated as no text
        }
        await sendSpeyblAiFeedback({
          activityId: activity.id,
          messageId: activity.replyToId,
          conversationId: activity.conversation.id,
          tenantId: tenantIdOf(activity),
          aadObjectId: activity.from.aadObjectId ?? "",
          reaction: actionValue.reaction === "like" ? "like" : "dislike",
          text,
        });
        return { status: 200, body: {} };
      }

      // Extract the action data
      const actionData = context.activity.value?.action || {};

      // SPBL-2300: Potvrdit / Zamítnout on a Speybl AI write-action card.
      if (actionData.verb === DECISION_VERB) {
        const activity = context.activity;
        const reply = await sendSpeyblAiDecision({
          activityId: activity.id,
          tenantId: tenantIdOf(activity),
          aadObjectId: activity.from.aadObjectId ?? "",
          actionId: Number(actionData.data?.actionId),
          decision: actionData.data?.decision === "confirm" ? "confirm" : "reject",
        }, activity.locale);
        // Universal Action response: Teams swaps the clicked card for this one, with no extra 👍 footer.
        return {
          status: 200,
          body: reply === null
            ? { statusCode: 200, type: "application/vnd.microsoft.activity.message", value: "" }
            : { statusCode: 200, type: "application/vnd.microsoft.card.adaptive", value: resultCard(reply.message) },
        };
      }

      console.log("Received invoke action:", JSON.stringify(context.activity, null, 2));
      const notificationPayload = actionData.data.notificationPayload || {};

      // Make an API call based on the action data
      if (!isAllowedCallbackUrl(actionData.data?.action?.url)) {
        console.error("Blocked REQUEST action to a non-Speybl URL");
        return {
          status: 400,
          body: { type: "application/vnd.microsoft.activity.message", value: { message: "Blocked request URL" } },
        };
      }
      try {
        const axiosConfig = {
          method: actionData.data.action.method,
          url: actionData.data.action.url,
          headers: actionData.data.action.headers || {},
          data: actionData.data.action.body || {},
        };
        const response = await axios(axiosConfig);
        await context.updateActivity({
          id: context.activity.replyToId,
          type: ActivityTypes.Message,
          // Update the card with the API response so that the response overwrites the card as TextBlock and then a divider.
          attachments: [
            {
              contentType: "application/vnd.microsoft.card.adaptive",
              content: {
                $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
                type: "AdaptiveCard",
                version: "1.4",
                body: [
                  ... generateAdaptiveCard({notificationPayload}).body,
                  {
                    type: "TextBlock",
                    text: `${response.data.message}`,
                    wrap: true
                  }
                ]
              }
            }
          ]
        });
      } catch (error) {
        console.error("Error making Axios request:", error);
        return {
          status: 500,
          body: { 
            type: "application/vnd.microsoft.activity.message",
            value: { message: "Error making Axios request" }
          }
        };
      }
      // Respond to the invoke action
      return {
          status: 200,
          body: { 
            type: "application/vnd.microsoft.activity.message",
            value: "👍"
          }
      };
    };

  }
}
