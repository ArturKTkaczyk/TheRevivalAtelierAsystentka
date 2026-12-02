import { tool } from "ai";
import { z } from "zod";
import { buildPrzebiegSesji, ETAPY, RODZAJE } from "./session-process";

const TIME_ZONE = "Europe/Warsaw";

/**
 * Narzędzie (function calling) napisane przez nas: aktualna data i godzina w Warszawie.
 * Funkcja `execute` działa na serwerze — model dostaje tylko jej wynik.
 */
export const aktualnyCzas = tool({
  description:
    "Zwraca dzisiejszą datę, dzień tygodnia i aktualną godzinę w strefie czasowej Europe/Warsaw (Polska). " +
    "Użyj, gdy pytanie zależy od bieżącej daty lub godziny: „dziś”, „jutro”, „pojutrze”, „w ten weekend”, " +
    "„w przyszłą sobotę”, „za ile dni”, „ile zostało do…”, „która godzina”, „jaki dziś dzień”. " +
    "Nie zgaduj daty — zawsze najpierw wywołaj to narzędzie.",
  inputSchema: z.object({}),
  execute: async () => {
    const now = new Date();
    const part = (options: Intl.DateTimeFormatOptions, locale = "pl-PL") =>
      new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, ...options }).format(now);

    return {
      data: part({ year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA"), // RRRR-MM-DD
      dataSlownie: part({ day: "numeric", month: "long", year: "numeric" }), // np. 2 grudnia 2026
      dzienTygodnia: part({ weekday: "long" }), // np. środa
      godzina: part({ hour: "2-digit", minute: "2-digit", hour12: false }), // np. 08:36
      strefaCzasowa: TIME_ZONE,
    };
  },
});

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
