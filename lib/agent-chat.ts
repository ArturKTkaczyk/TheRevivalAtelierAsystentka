// Tryb "chat" w /api/agent: streamText + narzędzia + limit kroków.
import {
  convertToModelMessages,
  createIdGenerator,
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
  conversationId,
  onTurnEnd,
  userProfile,
}: {
  model: LanguageModel;
  modelName: string;
  tools: ToolSet;
  messages: UIMessage[];
  /** Nazwa narzędzia, które model MUSI wywołać w pierwszym kroku (np. przycisk „Wygeneruj obraz”). */
  forceTool?: string;
  /** Id rozmowy w bazie — trafia do metadanych wiadomości, żeby przeglądarka wysłała je przy następnym pytaniu. */
  conversationId?: number | null;
  /**
   * Wywoływane RAZ, po zakończeniu całej odpowiedzi (nie przy każdym kawałku streamingu):
   * ostatnia wiadomość użytkownika z zapytania i gotowa odpowiedź agenta.
   */
  onTurnEnd?: (turn: { user?: UIMessage; assistant: UIMessage; isAborted: boolean }) => Promise<void> | void;
  /** Profil użytkownika z bazy jako blok tekstu (lib/user-profile.ts) — dołączany do instrukcji jako DANE. */
  userProfile?: string;
}) {
  const instructions = userProfile ? `${CHAT_INSTRUCTIONS}\n\n${userProfile}` : CHAT_INSTRUCTIONS;
  const result = streamText({
    model,
    instructions,
    // Te same `tools` co w streamText — dzięki temu toModelOutput działa też dla starszych wiadomości z historii.
    messages: await convertToModelMessages(messages, { tools }),
    tools,
    // Pętla ReAct: model woła narzędzie, czyta wynik, decyduje dalej — najwyżej MAX_STEPS (6) wywołań modelu.
    stopWhen: isStepCount(MAX_STEPS),
    prepareStep: ({ stepNumber }) => {
      // Ostatni krok: bez narzędzi — model musi napisać, co udało się ustalić (zamiast pustej odpowiedzi).
      if (stepNumber === MAX_STEPS - 1) {
        return { toolChoice: "none", instructions: `${instructions}\n\n${LAST_STEP_RULES}` };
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

  // Odpowiedź liczy się do końca także wtedy, gdy przeglądarka się rozłączy — wtedy onEnd i tak zapisze rozmowę.
  if (onTurnEnd) result.consumeStream();
  const lastUser = [...messages].reverse().find((m) => m.role === "user");

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream,
      tools,
      // Stałe id odpowiedzi nadane na serwerze — to samo trafia do przeglądarki i do bazy (bez duplikatów).
      originalMessages: messages,
      generateMessageId: createIdGenerator({ prefix: "msg", size: 16 }),
      ...(onTurnEnd
        ? {
            onEnd: async ({ responseMessage, isAborted }) => {
              try {
                await onTurnEnd({ user: lastUser, assistant: responseMessage, isAborted });
              } catch (e) {
                // Błąd zapisu nie psuje rozmowy — tylko trafia do logów serwera.
                console.error("Nie udało się zapisać rozmowy:", e);
              }
            },
          }
        : {}),
      // Metadane wiadomości: model z API, liczba kroków i informacja o przerwaniu przez limit.
      messageMetadata: ({ part }) =>
        part.type === "start" && conversationId
          ? { conversationId }
          : part.type === "finish"
          ? {
              ...(conversationId ? { conversationId } : {}),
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
