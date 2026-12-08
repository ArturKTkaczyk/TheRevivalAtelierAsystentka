import { tool } from "ai";
import { z } from "zod";
import { getJson, komunikatSieci, niepowodzenie, pobrano } from "./http";

// Polska Wikipedia:
//  - streszczenie: https://pl.wikipedia.org/api/rest_v1/page/summary/{tytuł}
//  - wyszukiwanie, gdy tytuł nie istnieje: https://pl.wikipedia.org/w/rest.php/v1/search/title?q=…&limit=1
type Summary = {
  type?: string;
  title?: string;
  description?: string;
  extract?: string;
  content_urls?: { desktop?: { page?: string } };
};
type Search = { pages?: { key: string; title: string }[] };

const MAX_EXTRACT = 1200;

async function summary(title: string) {
  return getJson<Summary>(`https://pl.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`, {
    headers: { "Api-User-Agent": "RevivalAtelierAsystentka/1.0" },
  });
}

export const wikipedia = tool({
  description:
    "Krótkie streszczenie hasła z polskiej Wikipedii z linkiem do artykułu. Użyj do pytań o fakty encyklopedyczne: " +
    "historia fotografii, style i techniki, artyści, miejsca, pojęcia. Nie używaj do aktualnych wiadomości ani cen.",
  inputSchema: z.object({
    haslo: z.string().trim().min(1).max(200).describe("Hasło lub tytuł artykułu, np. „Fotografia aktu”, „Helmut Newton”."),
  }),
  execute: async ({ haslo }) => {
    let s = await summary(haslo);
    if (!s.ok && s.status === 404) {
      // brak dokładnego tytułu → wyszukiwanie
      const q = await getJson<Search>(
        `https://pl.wikipedia.org/w/rest.php/v1/search/title?${new URLSearchParams({ q: haslo, limit: "1" })}`,
        { headers: { "Api-User-Agent": "RevivalAtelierAsystentka/1.0" } },
      );
      if (!q.ok) return niepowodzenie(komunikatSieci("Wikipedia", q));
      const page = q.data.pages?.[0];
      if (!page) return niepowodzenie(`W polskiej Wikipedii nie ma hasła „${haslo}”.`);
      s = await summary(page.key);
    }
    if (!s.ok) {
      return niepowodzenie(s.status === 404 ? `W polskiej Wikipedii nie ma hasła „${haslo}”.` : komunikatSieci("Wikipedia", s));
    }

    const extract = (s.data.extract ?? "").trim();
    return {
      ok: true as const,
      tytul: s.data.title ?? haslo,
      opis: s.data.description ?? null,
      streszczenie: extract.length > MAX_EXTRACT ? `${extract.slice(0, MAX_EXTRACT).trimEnd()}…` : extract,
      link: s.data.content_urls?.desktop?.page ?? `https://pl.wikipedia.org/wiki/${encodeURIComponent((s.data.title ?? haslo).replace(/ /g, "_"))}`,
      stronaUjednoznaczniajaca: s.data.type === "disambiguation",
      zrodlo: "Wikipedia (CC BY-SA)",
      pobrano: pobrano(),
    };
  },
});
