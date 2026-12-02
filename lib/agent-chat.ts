// Tryb "chat" w /api/agent: streamText + narzędzia + limit kroków.
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type LanguageModel,
  type TextStreamPart,
  type ToolSet,
  type UIMessage,
} from "ai";
import { friendlyModelError } from "./model-errors";
import { AGENT_RULES, ASSISTANT_INSTRUCTIONS, CHAT_FEW_SHOT, OFFER_FEW_SHOT, OFFER_INFO, WEB_SEARCH_RULES } from "./prompt";

/** Limit kroków agenta (wywołanie modelu = 1 krok). */
export const MAX_STEPS = 5;

export const CHAT_INSTRUCTIONS = [ASSISTANT_INSTRUCTIONS, OFFER_INFO, WEB_SEARCH_RULES, AGENT_RULES, CHAT_FEW_SHOT, OFFER_FEW_SHOT].join(
  "\n\n",
);

export async function runAgentChat({
  model,
  modelName,
  tools,
  messages,
  forceTool,
}: {
  model: LanguageModel;
  modelName: string;
  tools: ToolSet;
  messages: UIMessage[];
  /** Nazwa narzędzia, które model MUSI wywołać w pierwszym kroku (np. przycisk „Wygeneruj obraz”). */
  forceTool?: string;
}) {
  const result = streamText({
    model,
    instructions: CHAT_INSTRUCTIONS,
    // Te same `tools` co w streamText — dzięki temu toModelOutput działa też dla starszych wiadomości z historii.
    messages: await convertToModelMessages(messages, { tools }),
    tools,
    // Model może wykonać kilka kroków (narzędzie → wynik → odpowiedź), maksymalnie 5.
    stopWhen: isStepCount(MAX_STEPS),
    prepareStep: ({ stepNumber }) =>
      forceTool && stepNumber === 0 ? { toolChoice: { type: "tool", toolName: forceTool } } : undefined,
  });

  // Identyfikator modelu, który FAKTYCZNIE odpowiedział — z odpowiedzi API (krok "finish-step"),
  // oraz licznik kroków: czy agent skończył sam, czy przerwał go limit.
  let usedModel: string | undefined;
  let steps = 0;
  let lastStepWantedTools = false;
  type Part = TextStreamPart<ToolSet>;
  const stream = result.stream.pipeThrough(
    new TransformStream<Part, Part>({
      transform(part, controller) {
        if (part.type === "finish-step") {
          steps++;
          if (part.response?.modelId) usedModel = part.response.modelId;
          // Ostatni krok chciał wołać kolejne narzędzia → nie skończył sam, zatrzymał go limit.
          lastStepWantedTools = part.finishReason === "tool-calls";
        }
        controller.enqueue(part);
      },
    }),
  );

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream,
      tools,
      // Metadane wiadomości: model z API, liczba kroków i informacja o przerwaniu przez limit.
      messageMetadata: ({ part }) =>
        part.type === "finish"
          ? {
              model: usedModel ?? null,
              steps,
              stepLimit: MAX_STEPS,
              stepLimitReached: steps >= MAX_STEPS && lastStepWantedTools,
            }
          : undefined,
      sendSources: true,
      onError: (error) => {
        console.error("Błąd OpenRouter:", error);
        return `Asystentka nie mogła odpowiedzieć. ${friendlyModelError(error, modelName).message}`;
      },
    }),
  });
}
