import { tool } from "ai";
import { z } from "zod";
import { niepowodzenie, pobrano } from "./http";

// Aktualna data i godzina w podanej strefie (dawniej narzędzie aktualnyCzas — tylko Warszawa).
export const czas = tool({
  description:
    "Aktualna data, dzień tygodnia i godzina w podanej strefie czasowej (domyślnie Europe/Warsaw). " +
    "Użyj, gdy odpowiedź zależy od dzisiejszej daty lub godziny: „dziś”, „jutro”, „pojutrze”, „w ten weekend”, " +
    "„w przyszłą sobotę”, „za ile dni”, „ile zostało do…”, „która godzina”, także w innym kraju (np. klientka z Nowego Jorku). " +
    "Nie zgaduj daty — zawsze najpierw wywołaj to narzędzie.",
  inputSchema: z.object({
    strefaCzasowa: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .default("Europe/Warsaw")
      .describe("Strefa czasowa IANA, np. Europe/Warsaw, Europe/London, America/New_York, Asia/Bangkok."),
  }),
  execute: async ({ strefaCzasowa }) => {
    const now = new Date();
    let part: (o: Intl.DateTimeFormatOptions, locale?: string) => string;
    try {
      new Intl.DateTimeFormat("pl-PL", { timeZone: strefaCzasowa }).format(now);
      part = (o, locale = "pl-PL") => new Intl.DateTimeFormat(locale, { timeZone: strefaCzasowa, ...o }).format(now);
    } catch {
      return niepowodzenie(
        `Nieznana strefa czasowa „${strefaCzasowa}”. Użyj nazwy IANA, np. Europe/Warsaw, Europe/London, America/New_York.`,
      );
    }
    const offset = part({ timeZoneName: "shortOffset" }, "en-US").split(" ").pop() ?? "";
    return {
      ok: true as const,
      strefaCzasowa,
      przesuniecie: offset.replace("GMT", "UTC") || "UTC",
      data: part({ year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA"),
      dataSlownie: part({ day: "numeric", month: "long", year: "numeric" }),
      dzienTygodnia: part({ weekday: "long" }),
      godzina: part({ hour: "2-digit", minute: "2-digit", hour12: false }),
      pobrano: pobrano(),
    };
  },
});
