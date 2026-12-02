import { APICallError, NoContentGeneratedError } from "ai";

/**
 * Zamienia błąd z OpenRouter / AI SDK na zrozumiały komunikat po polsku.
 * Używane w czacie (app/api/chat) i przy generowaniu obrazów (app/api/image).
 */
export function friendlyModelError(error: unknown, model: string): { message: string; status: number } {
  if (NoContentGeneratedError.isInstance(error)) {
    return { message: `Model ${model} nie zwrócił obrazu. Spróbuj innego opisu.`, status: 502 };
  }

  if (APICallError.isInstance(error)) {
    const code = error.statusCode ?? 0;
    const body = `${error.message} ${error.responseBody ?? ""}`.toLowerCase();

    if (code === 401 || code === 403) {
      return { message: "Klucz OpenRouter jest nieprawidłowy albo nie ma dostępu do tego modelu.", status: 502 };
    }
    if (code === 402) {
      return { message: "Brak środków na koncie OpenRouter. Doładuj konto i spróbuj ponownie.", status: 502 };
    }
    if (code === 429) {
      return { message: `Model ${model} jest teraz przeciążony (zbyt wiele zapytań). Spróbuj za chwilę.`, status: 503 };
    }
    if (
      code === 404 ||
      body.includes("no endpoints") ||
      body.includes("not a valid model") ||
      body.includes("model not found")
    ) {
      return {
        message: `Model ${model} jest niedostępny w OpenRouter albo nie obsługuje tego rodzaju zapytania (np. zdjęć).`,
        status: 503,
      };
    }
    if (code >= 500) {
      return { message: `Model ${model} jest chwilowo niedostępny. Spróbuj ponownie za kilka minut.`, status: 503 };
    }
  }

  const detail = error instanceof Error ? error.message : String(error);
  return { message: `Nie udało się uzyskać odpowiedzi od modelu ${model}: ${detail}`, status: 500 };
}
