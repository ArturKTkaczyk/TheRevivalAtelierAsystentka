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
import { MAX_STEPS } from "./agent-config";
import { AGENT_RULES, ASSISTANT_INSTRUCTIONS, CHAT_FEW_SHOT, LAST_STEP_RULES, OFFER_FEW_SHOT, OFFER_INFO, WEB_SEARCH_RULES } from "./prompt";

/** Limit kroków agenta (wywołanie modelu = 1 krok) — ustawienie w lib/agent-config.ts. */
export { MAX_STEPS };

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
    // Pętla ReAct: model woła narzędzie, czyta wynik, decyduje dalej — najwyżej MAX_STEPS (6) wywołań modelu.
    stopWhen: isStepCount(MAX_STEPS),
    prepareStep: ({ stepNumber }) => {
      // Ostatni krok: bez narzędzi — model musi napisać, co udało się ustalić (zamiast pustej odpowiedzi).
      if (stepNumber === MAX_STEPS - 1) {
        return { toolChoice: "none", instructions: `${CHAT_INSTRUCTIONS}\n\n${LAST_STEP_RULES}` };
      }
      if (forceTool && stepNumber === 0) return { toolChoice: { type: "tool", toolName: forceTool } };
      return undefined;
    },
  });

  // Identyfikator modelu, który FAKTYCZNIE odpowiedział — z odpowiedzi API (krok "finish-step"),
  // oraz licznik kroków: czy agent skończył sam, czy przerwał go limit.
  let usedModel: string | undefined;
  let steps = 0;
  type Part = TextStreamPart<ToolSet>;
  const stream = result.stream.pipeThrough(
    new TransformStream<Part, Part>({
      transform(part, controller) {
        if (part.type === "finish-step") {
          steps++;
          if (part.response?.modelId) usedModel = part.response.modelId;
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
              // Agent zużył wszystkie kroki — ostatni był wymuszonym podsumowaniem bez narzędzi.
              stepLimitReached: steps >= MAX_STEPS,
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
