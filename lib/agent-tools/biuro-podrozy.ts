import { tool } from "ai";
import { z } from "zod";
import { brakKlucza, getJson, komunikatSieci, niepowodzenie, pobrano } from "./http";

// Tavily: POST https://api.tavily.com/search, nagłówek Authorization: Bearer <TAVILY_API_KEY>.
type TavilyResp = { answer?: string; results?: { title: string; url: string; content?: string; score?: number }[] };

export const biuroPodrozy = tool({
  description:
    "„Biuro podróży” dla sesji wyjazdowych (oferta L'Atelier Privé): wyszukuje miejsca na sesję buduarową lub aktu w podróży " +
    "— prywatne wille, apartamenty z dużymi oknami, hotele butikowe, plenery z dyskrecją — przez wyszukiwarkę Tavily. " +
    "Użyj, gdy klientka pyta, gdzie pojechać na sesję, lub szuka miejsca o określonym klimacie, w kraju, porze roku albo budżecie. " +
    "Zwraca podsumowanie i listę propozycji z linkami; dostępności i cen nie gwarantuje — przekaż to pracownikowi.",
  inputSchema: z.object({
    rodzajSesji: z.enum(["buduar", "akt"]).describe("Rodzaj sesji wyjazdowej."),
    kierunek: z.string().trim().max(120).optional().describe("Kraj, region lub miasto, np. „Toskania”, „Portugalia”, „Mazury”."),
    sceneria: z.string().trim().max(120).optional().describe("Klimat miejsca, np. „morze”, „góry”, „pałac”, „loft w mieście”."),
    termin: z.string().trim().max(60).optional().describe("Termin lub pora roku, np. „maj”, „jesień 2027”."),
    budzet: z.string().trim().max(60).optional().describe("Budżet na nocleg/miejsce, np. „do 300 EUR za noc”."),
    wymagania: z.string().trim().max(200).optional().describe("Dodatkowe wymagania, np. „pełna prywatność, naturalne światło”."),
  }),
  execute: async (w) => {
    const key = process.env.TAVILY_API_KEY;
    if (!key) return brakKlucza("TAVILY_API_KEY", "biuroPodrozy");

    const query = [
      `best private location for a ${w.rodzajSesji === "akt" ? "fine art nude" : "boudoir"} photoshoot`,
      w.kierunek ? `in ${w.kierunek}` : "in Europe",
      w.sceneria ? `with ${w.sceneria}` : "",
      w.termin ? `in ${w.termin}` : "",
      w.budzet ? `budget ${w.budzet}` : "",
      w.wymagania ?? "private villa or boutique hotel, big windows, natural light",
    ]
      .filter(Boolean)
      .join(", ")
      .slice(0, 380);

    const r = await getJson<TavilyResp>("https://api.tavily.com/search", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: { query, search_depth: "basic", topic: "general", max_results: 5, include_answer: "basic" },
      timeoutMs: 15000,
    });
    if (!r.ok) {
      if (r.status === 432 || r.status === 433) return niepowodzenie("Tavily: wyczerpany limit planu. Spróbuj później albo zmień plan.");
      return niepowodzenie(komunikatSieci("Tavily", r));
    }

    const propozycje = (r.data.results ?? []).map((x) => ({
      tytul: x.title,
      link: x.url,
      fragment: (x.content ?? "").slice(0, 300),
      trafnosc: typeof x.score === "number" ? Math.round(x.score * 100) / 100 : null,
    }));

    return {
      ok: true as const,
      zapytanie: query,
      podsumowanie: r.data.answer ?? null,
      propozycje,
      ...(propozycje.length === 0 ? { uwaga: "Brak wyników — zaproponuj kierunki z własnej wiedzy i zaznacz to." } : {}),
      wskazowka:
        "Odpowiadaj po polsku. Oceń miejsca pod kątem prywatności, światła i dyskrecji. Ceny i dostępność oznacz jako do sprawdzenia " +
        "przez pracownika; sesja w podróży to pakiet L'Atelier Privé (od 9 000 zł, wycena indywidualna).",
      zrodlo: "Tavily",
      pobrano: pobrano(),
    };
  },
});
