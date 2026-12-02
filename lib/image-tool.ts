// Narzędzie generowania obrazu (Nano Banana 2 przez OpenRouter) dla trybu czatu w /api/agent.
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { generateImage, tool } from "ai";
import { z } from "zod";
import { friendlyModelError } from "./model-errors";

/** Nano Banana 2 w OpenRouter. */
export const IMAGE_MODEL = "google/gemini-3.1-flash-image-preview";
export const MAX_IMAGE_PROMPT = 500;

/** Wynik narzędzia — trafia do PRZEGLĄDARKI (z obrazem). Model widzi tylko toModelOutput. */
export type GeneratedImageOutput =
  | { ok: true; opis: string; image: string | null; model: string | null }
  | { ok: false; opis: string; error: string };

export type ImageGenerator = (opis: string) => Promise<GeneratedImageOutput>;

/** Generuje obraz i zapamiętuje model z odpowiedzi API OpenRouter (pole `model`). */
export function createImageGenerator(apiKey: string): ImageGenerator {
  return async (opis) => {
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
        prompt: opis,
        maxRetries: 1,
      });
      const img = result.image;
      return {
        ok: true,
        opis,
        image: `data:${img.mediaType};base64,${img.base64}`,
        model: modelFromApi ?? result.calls.at(-1)?.response?.modelId ?? null,
      };
    } catch (error) {
      console.error("Błąd generowania obrazu:", error);
      return { ok: false, opis, error: friendlyModelError(error, IMAGE_MODEL).message };
    }
  };
}

export function createImageTool(generate: ImageGenerator) {
  return tool({
    description:
      "Generuje obraz na podstawie opisu (model Nano Banana 2). Użyj, gdy użytkownik prosi o wygenerowanie, " +
      "narysowanie lub stworzenie obrazu, grafiki, wizualizacji albo inspiracji wizualnej. " +
      "Opis pisz konkretnie: temat, światło, kolorystyka, kadr, nastrój. Obraz zobaczy użytkownik w czacie — " +
      "Ty dostaniesz tylko informację, czy się udało.",
    inputSchema: z.object({
      opis: z.string().min(1).max(MAX_IMAGE_PROMPT).describe(`Opis obrazu, najwyżej ${MAX_IMAGE_PROMPT} znaków.`),
    }),
    execute: async ({ opis }) => generate(opis),
    // Do MODELU wraca tylko krótki tekst. Plik (kilka MB base64) trafia wyłącznie do przeglądarki.
    toModelOutput: ({ output }) => ({
      type: "text",
      value: output.ok ? "obraz wygenerowany" : `nie udało się wygenerować obrazu: ${output.error}`,
    }),
  });
}
