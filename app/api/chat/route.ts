import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type TextStreamPart,
  type UIMessage,
} from "ai";
import { hasValidSession } from "../../../lib/auth";
import { friendlyModelError } from "../../../lib/model-errors";
import { aktualnyCzas, przebiegSesji } from "../../../lib/tools";
import {
  ASSISTANT_INSTRUCTIONS,
  CHAT_FEW_SHOT,
  OFFER_FEW_SHOT,
  OFFER_INFO,
  WEB_SEARCH_RULES,
} from "../../../lib/prompt";

// Ten plik działa wyłącznie na serwerze — klucz nigdy nie trafia do przeglądarki.
// Wyszukiwanie w internecie i kilka kroków modelu trwają dłużej — dajemy do 60 s.
export const maxDuration = 60;

function textError(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function POST(req: Request) {
  // Najpierw sesja. Bez niej: 401 i żadnego wywołania modelu.
  if (!(await hasValidSession())) {
    return textError("Brak sesji albo wygasła. Odśwież stronę i wpisz hasło.", 401);
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL;

  // Brak konfiguracji = czytelny komunikat zamiast udawanej odpowiedzi.
  if (!apiKey || !model) {
    const missing = [!apiKey && "OPENROUTER_API_KEY", !model && "OPENROUTER_MODEL"]
      .filter(Boolean)
      .join(", ");
    return textError(
      `Brakuje konfiguracji: ${missing}. Uzupełnij plik .env.local i uruchom serwer ponownie (npm.cmd run dev).`,
      500,
    );
  }

  let messages: UIMessage[];
  try {
    ({ messages } = await req.json());
  } catch {
    return textError("Nieprawidłowe zapytanie.", 400);
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    return textError("Brak wiadomości do wysłania.", 400);
  }

  const openrouter = createOpenRouter({ apiKey });

  const tools = {
    // Gotowe narzędzie OpenRouter: wyszukiwanie w internecie wykonywane po stronie OpenRouter.
    // engine "native" = wbudowane wyszukiwanie modelu (dla Gemini — Google).
    web_search: openrouter.tools.webSearch({ maxResults: 3, engine: "native" }),
    // Nasza własna funkcja (function calling): dzisiejsza data i godzina w Warszawie.
    aktualnyCzas,
    // Przebieg sesji przed / w trakcie / po — pokazywany też w czacie jako oś czasu.
    przebiegSesji,
  };

  // Cała historia bieżącej rozmowy idzie do modelu, więc pamięta poprzednie wiadomości.
  const result = streamText({
    model: openrouter.chat(model),
    // Instrukcja systemowa The Revival Atelier (AI SDK 7: opcja `instructions`),
    // nigdy w treści wiadomości użytkownika.
    // Wersja z personą, formatem i przykładami: buildChatInstructions() z lib/prompt.ts.
    // Instrukcja + przykłady few-shot — oba w części systemowej, nie w wiadomościach.
    instructions: [ASSISTANT_INSTRUCTIONS, OFFER_INFO, WEB_SEARCH_RULES, CHAT_FEW_SHOT, OFFER_FEW_SHOT].join("\n\n"),
    messages: await convertToModelMessages(messages),
    tools,
    // Model może wykonać kilka kroków (szukanie → czytanie wyników → odpowiedź), maksymalnie 5.
    stopWhen: isStepCount(5),
  });

  // Identyfikator modelu, który FAKTYCZNIE odpowiedział — z odpowiedzi API (krok "finish-step"),
  // nie z pliku .env. OpenRouter może np. przekierować zapytanie na inną wersję modelu.
  let usedModel: string | undefined;
  type Part = TextStreamPart<typeof tools>;
  const stream = result.stream.pipeThrough(
    new TransformStream<Part, Part>({
      transform(part, controller) {
        if (part.type === "finish-step" && part.response?.modelId) usedModel = part.response.modelId;
        controller.enqueue(part);
      },
    }),
  );

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream,
      // Model trafia do przeglądarki w metadanych wiadomości (message.metadata.model).
      messageMetadata: ({ part }) => (part.type === "finish" && usedModel ? { model: usedModel } : undefined),
      // Źródła z wyszukiwania trafiają do przeglądarki jako części wiadomości "source-url".
      sendSources: true,
      onError: (error) => {
        console.error("Błąd OpenRouter:", error);
        return `Asystentka nie mogła odpowiedzieć. ${friendlyModelError(error, model).message}`;
      },
    }),
  });
}
