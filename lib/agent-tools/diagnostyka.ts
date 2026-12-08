import { tool } from "ai";
import { z } from "zod";
import { pobrano } from "./http";

/** Zmienne, które sprawdza diagnostyka (wartości NIGDY nie są zwracane). */
export const ZMIENNE_SRODOWISKOWE = [
  "OPENROUTER_API_KEY",
  "OPENROUTER_MODEL",
  "CHAT_PASSWORD",
  "SESSION_SECRET",
  "SERPER_API_KEY",
  "TAVILY_API_KEY",
  "UNSPLASH_ACCESS_KEY",
  "SUPABASE_URL",
  "SUPABASE_SECRET_KEY",
] as const;

export function createDiagnostyka({ narzedzia, limitKrokow }: { narzedzia: string[]; limitKrokow: number }) {
  return tool({
    description:
      "Diagnostyka agenta: nazwa modelu, lista dostępnych narzędzi, limit kroków i to, czy wymagane zmienne środowiskowe są " +
      "ustawione (tylko tak/nie). Użyj, gdy użytkownik pyta o konfigurację, działanie agenta albo dlaczego jakieś narzędzie nie działa.",
    inputSchema: z.object({}),
    execute: async () => ({
      ok: true as const,
      model: process.env.OPENROUTER_MODEL ?? "(nie ustawiono)",
      narzedzia,
      limitKrokow,
      zmienneSrodowiskowe: Object.fromEntries(
        ZMIENNE_SRODOWISKOWE.map((name) => [name, process.env[name] && process.env[name]!.trim() ? "tak" : "nie"]),
      ) as Record<(typeof ZMIENNE_SRODOWISKOWE)[number], "tak" | "nie">,
      pobrano: pobrano(),
    }),
  });
}
