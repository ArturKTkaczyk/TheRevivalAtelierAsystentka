import { tool } from "ai";
import { z } from "zod";
import { brakKlucza, getJson, komunikatSieci, niepowodzenie, pobrano } from "./http";

// Serper.dev (wyszukiwarka Google przez API): POST https://google.serper.dev/search, nagłówek X-API-KEY.
type SerperResp = { organic?: { title: string; link: string; snippet?: string }[] };

export const stylizacje = tool({
  description:
    "Inspiracje do propozycji stylizacji na sesję (wyszukiwanie Google przez Serper.dev) na podstawie WYWIADU z klientką. " +
    "Użyj dopiero wtedy, gdy znasz odpowiedzi klientki: jaki nastrój ma mieć sesja, co chce uzyskać (cel, dla kogo zdjęcia), " +
    "czego się obawia, jakie kolory i elementy lubi, a czego unika. Jeśli czegoś brakuje — NAJPIERW dopytaj klientkę, nie wołaj narzędzia. " +
    "Narzędzie zwraca listę inspiracji z linkami; propozycję stylizacji napisz sama, łącząc wywiad z ofertą atelier.",
  inputSchema: z.object({
    rodzajSesji: z.enum(["portret", "buduar", "fine art", "para", "sesja w podróży", "inna"]).describe("Rodzaj sesji."),
    nastroj: z.string().trim().min(2).max(200).describe("Nastrój sesji wg klientki, np. „subtelny, romantyczny”, „mocny, filmowy”."),
    cel: z.string().trim().min(2).max(300).describe("Co klientka chce uzyskać, np. „prezent dla partnera”, „poczuć się pewnie”."),
    obawy: z.string().trim().min(2).max(300).describe("Czego się obawia, np. „nie umiem pozować”, „brzuch”; „brak”, jeśli nic."),
    kolory: z.string().trim().max(200).optional().describe("Ulubione kolory / tkaniny, np. „czerń, kość słoniowa, jedwab”."),
    czegoUniknac: z.string().trim().max(200).optional().describe("Czego klientka nie chce, np. „czerwieni”, „siateczki”."),
  }),
  execute: async (wywiad) => {
    const key = process.env.SERPER_API_KEY;
    if (!key) return brakKlucza("SERPER_API_KEY", "stylizacje");

    const q = [
      "stylizacja na sesję",
      wywiad.rodzajSesji === "inna" ? "zdjęciową" : wywiad.rodzajSesji,
      wywiad.nastroj,
      wywiad.kolory ?? "",
      "inspiracje",
    ]
      .filter(Boolean)
      .join(" ")
      .slice(0, 250);

    const r = await getJson<SerperResp>("https://google.serper.dev/search", {
      method: "POST",
      headers: { "X-API-KEY": key },
      body: { q, gl: "pl", hl: "pl", num: 8 },
      timeoutMs: 10000,
    });
    if (!r.ok) return niepowodzenie(komunikatSieci("Serper.dev", r));

    const inspiracje = (r.data.organic ?? []).slice(0, 6).map((o) => ({
      tytul: o.title,
      link: o.link,
      opis: (o.snippet ?? "").slice(0, 240),
    }));

    return {
      ok: true as const,
      wywiad,
      zapytanie: q,
      inspiracje,
      ...(inspiracje.length === 0 ? { uwaga: "Brak wyników — zaproponuj stylizację na podstawie samego wywiadu." } : {}),
      wskazowka:
        "Zaproponuj 2–3 stylizacje (tkaniny, kolory, fason, dodatki, makijaż/fryzura) dopasowane do nastroju i celu; " +
        "odnieś się do obaw klientki. W pakiecie La Maison stylizacje można dobrać z garderoby atelier.",
      zrodlo: "Google przez Serper.dev",
      pobrano: pobrano(),
    };
  },
});
