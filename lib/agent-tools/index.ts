// Zestaw narzędzi agenta (tryb "chat" w /api/agent).
import type { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_STEPS } from "../agent-config";
import { createImageGenerator, createImageTool, type ImageGenerator } from "../image-tool";
import { przebiegSesji } from "../tools";
import { biuroPodrozy } from "./biuro-podrozy";
import { czas } from "./czas";
import { createDiagnostyka } from "./diagnostyka";
import { kalkulator } from "./kalkulator";
import { notatki } from "./notatki";
import { pogoda } from "./pogoda";
import { prezentacjaProduktu } from "./prezentacja";
import { stylizacje } from "./stylizacje";
import { swieta } from "./swieta";
import { waluty } from "./waluty";
import { wikipedia } from "./wikipedia";
import { createZapiszProfil } from "./zapisz-profil";

export { biuroPodrozy, czas, kalkulator, notatki, pogoda, prezentacjaProduktu, stylizacje, swieta, waluty, wikipedia };

/** Narzędzia, które nie potrzebują providera — wspólne dla serwera i testów. */
export function baseTools(imageGenerator: ImageGenerator) {
  return {
    // Generowanie obrazu — obraz do przeglądarki, do modelu tylko „obraz wygenerowany”.
    generujObraz: createImageTool(imageGenerator),
    // Narzędzia z warsztatu 1
    przebiegSesji,
    czas,
    // Nowe narzędzia
    pogoda,
    waluty,
    swieta,
    wikipedia,
    kalkulator,
    notatki,
    stylizacje,
    biuroPodrozy,
    prezentacjaProduktu,
  };
}

export function buildAgentTools({
  openrouter,
  apiKey,
  imageGenerator,
  db = null,
}: {
  openrouter: ReturnType<typeof createOpenRouter>;
  apiKey: string;
  imageGenerator?: ImageGenerator;
  /** Baza (Supabase) do pamięci o użytkowniku; null = narzędzie zapiszProfil zwróci komunikat. */
  db?: SupabaseClient | null;
}) {
  const tools = {
    // Gotowe narzędzie OpenRouter: wyszukiwanie w internecie (engine "native" = Google dla Gemini).
    web_search: openrouter.tools.webSearch({ maxResults: 3, engine: "native" }),
    ...baseTools(imageGenerator ?? createImageGenerator(apiKey)),
    // Pamięć o użytkowniku (tabela user_profiles).
    zapiszProfil: createZapiszProfil(db),
  };
  return {
    ...tools,
    diagnostyka: createDiagnostyka({ narzedzia: [...Object.keys(tools), "diagnostyka"], limitKrokow: MAX_STEPS }),
  };
}
