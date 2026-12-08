import { tool } from "ai";
import { z } from "zod";
import { buildPrzebiegSesji, ETAPY, RODZAJE } from "./session-process";

// Narzędzie czasu przeniesione do lib/agent-tools/czas.ts (teraz z dowolną strefą czasową).
export { czas } from "./agent-tools/czas";
/** @deprecated Stara nazwa — używa jej tylko stary endpoint /api/chat (do usunięcia razem z nim). */
export { czas as aktualnyCzas } from "./agent-tools/czas";

/**
 * Narzędzie (function calling): przebieg sesji — przed, w trakcie i po.
 * Wynik jest też pokazywany w czacie jako oś czasu (app/chat.tsx).
 */
export const przebiegSesji = tool({
  description:
    "Zwraca przebieg sesji fotograficznej w The Revival Atelier krok po kroku: przygotowanie przed sesją, dzień sesji i co dzieje się po niej " +
    "(wybór zdjęć, retusz, odbiór). Użyj, gdy klient pyta, jak wygląda sesja, jak się przygotować, co zabrać, czego się spodziewać, " +
    "ile to trwa, co dzieje się po sesji albo kiedy i jak dostanie zdjęcia. Każdy krok ma źródło: „atelier” (oferta firmy) lub " +
    "„dobra praktyka” (ogólna rada). Pole doPotwierdzenia to sprawy, których oferta nie podaje — przekaż je pracownikowi.",
  inputSchema: z.object({
    rodzaj: z
      .enum(RODZAJE)
      .describe("Rodzaj sesji, o który pyta klient; „nie wiem”, gdy nie wynika to z rozmowy.")
      .default("nie wiem"),
    etap: z
      .enum([...ETAPY, "całość"])
      .describe("Który etap opisać: przed, w trakcie, po albo całość.")
      .default("całość"),
  }),
  execute: async ({ rodzaj, etap }) => buildPrzebiegSesji(rodzaj, etap),
});
