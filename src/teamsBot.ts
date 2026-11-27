import axios from "axios";
import { ActivityTypes, CardFactory, InvokeResponse, TeamsActivityHandler, TurnContext } from "botbuilder";
import { generateAdaptiveCard } from "./utils/utils";
import { actionCard, askSpeyblAi, DECISION_VERB, resultCard, sendSpeyblAiDecision } from "./speyblAi";
import { notificationApp } from "./internal/initialize";
import config from "./internal/config";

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
      await context.sendActivity({ type: ActivityTypes.Typing });
      const reference = TurnContext.getConversationReference(activity);
      // Reply proactively: the agent can run longer than the ~15 s Teams allows for a turn (E7).
      // Identity comes only from the activity, which the adapter has already authenticated (Bot Framework JWT).
      void askSpeyblAi({
        activityId: activity.id,
        conversationId: activity.conversation.id,
        conversationType: activity.conversation.conversationType,
        tenantId: activity.conversation.tenantId ?? activity.channelData?.tenant?.id ?? "",
        aadObjectId: activity.from.aadObjectId ?? "",
        text,
      })
        .then(async (reply) => {
          if (reply === null) {
            return;
          }
          // "" not undefined: botbuilder treats a non-string as a ClaimsIdentity (BOT_ID is unset in the Test Tool).
          await notificationApp.adapter.continueConversationAsync(config.MicrosoftAppId ?? "", reference, async (ctx) => {
            await ctx.sendActivity({ type: ActivityTypes.Message, text: reply.message, textFormat: "markdown" });
            for (const action of reply.actions ?? []) {
              await ctx.sendActivity({
                type: ActivityTypes.Message,
                attachments: [CardFactory.adaptiveCard(actionCard(action))],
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
          await context.sendActivity(`👋 Welcome to Speybl Notification Bot for Microsoft Teams!\n\nSpeybl is here to keep you informed and updated with important notifications, right within your Microsoft Teams workspace. You can also ask Speybl AI anything right here in this chat.\n\nTo get started, register on our application at [app.speybl.com](https://app.speybl.com)\n\nFeel free to reach out to us if you have any questions, concerns, or need assistance. Our dedicated support team is here to help you. You can contact us at [hello@speybl.com](mailto:hello@speybl.com).`);
          break;
        }
      }
      await next();
    });

    this.onInvokeActivity = async (context: TurnContext): Promise<InvokeResponse> => {
      // Extract the action data
      const actionData = context.activity.value?.action || {};

      // SPBL-2300: Potvrdit / Zamítnout on a Speybl AI write-action card.
      if (actionData.verb === DECISION_VERB) {
        const activity = context.activity;
        const reply = await sendSpeyblAiDecision({
          activityId: activity.id,
          tenantId: activity.conversation.tenantId ?? activity.channelData?.tenant?.id ?? "",
          aadObjectId: activity.from.aadObjectId ?? "",
          actionId: Number(actionData.data?.actionId),
          decision: actionData.data?.decision === "confirm" ? "confirm" : "reject",
        });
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
