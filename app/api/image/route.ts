import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { generateImage } from "ai";
import { hasValidSession } from "../../../lib/auth";
import { friendlyModelError } from "../../../lib/model-errors";

// Generowanie obrazu bywa wolne — dajemy do 60 s.
export const maxDuration = 60;

/** Nano Banana 2 w OpenRouter. */
const IMAGE_MODEL = "google/gemini-3.1-flash-image-preview";
const MAX_PROMPT = 500;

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
  if (!apiKey) {
    return textError("Brakuje konfiguracji: OPENROUTER_API_KEY. Uzupełnij plik .env.local.", 500);
  }

  let prompt: unknown;
  try {
    ({ prompt } = await req.json());
  } catch {
    return textError("Nieprawidłowe zapytanie.", 400);
  }
  if (typeof prompt !== "string" || prompt.trim().length === 0) {
    return textError("Wpisz opis obrazu.", 400);
  }
  const description = prompt.trim();
  if (description.length > MAX_PROMPT) {
    return textError(`Opis obrazu może mieć najwyżej ${MAX_PROMPT} znaków (teraz: ${description.length}).`, 400);
  }

  // Provider wpisuje do wyniku nazwę modelu, o którą prosiliśmy.
  // Żeby pokazać model, który FAKTYCZNIE odpowiedział, czytamy pole `model` z odpowiedzi API OpenRouter.
  let modelFromApi: string | undefined;
  const openrouter = createOpenRouter({
    apiKey,
    fetch: async (input, init) => {
      const res = await fetch(input, init);
      if (res.ok) {
        try {
          const body = await res.clone().json();
          if (typeof body?.model === "string") modelFromApi = body.model;
        } catch {
          // odpowiedź bez JSON — zostaje informacja z SDK
        }
      }
      return res;
    },
  });

  try {
    const result = await generateImage({
      model: openrouter.imageModel(IMAGE_MODEL),
      prompt: description,
      maxRetries: 1,
    });
    const image = result.image;
    const modelFromSdk = result.calls.at(-1)?.response?.modelId ?? result.responses.at(-1)?.modelId;

    return Response.json({
      image: `data:${image.mediaType};base64,${image.base64}`,
      model: modelFromApi ?? modelFromSdk ?? null,
      modelSource: modelFromApi ? "api" : "sdk",
    });
  } catch (error) {
    console.error("Błąd generowania obrazu:", error);
    const { message, status } = friendlyModelError(error, IMAGE_MODEL);
    return textError(message, status);
  }
}
