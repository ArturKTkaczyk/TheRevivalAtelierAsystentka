import { tool } from "ai";
import { z } from "zod";
import { getJson, komunikatSieci, niepowodzenie, pobrano } from "./http";

// Nager.Date: https://date.nager.at/api/v3/PublicHolidays/{rok}/{kraj} — bez klucza.
// Zapasowo nowa wersja projektu (v4): https://nagerholidays.com/api/v4/Holidays/{kraj}/{rok}
type V3 = { date: string; localName: string; name: string; global: boolean; types?: string[] }[];
type V4 = { date: string; name: string; nationalHoliday?: boolean; holidayTypes?: string[] }[];

export const swieta = tool({
  description:
    "Dni wolne od pracy (święta państwowe) w podanym kraju i roku — dane Nager.Date. Użyj przy planowaniu terminów sesji " +
    "(np. czy dany dzień jest świętem, długie weekendy, sesja za granicą) albo gdy ktoś pyta o święta. " +
    "Kraj podaj jako kod ISO-3166 z 2 liter (PL, DE, PT, IT…).",
  inputSchema: z.object({
    kraj: z.string().regex(/^[A-Za-z]{2}$/, "Kod kraju to 2 litery, np. PL").describe("Kod kraju ISO-3166-1 alfa-2, np. PL."),
    rok: z.number().int().min(1975).max(2100).describe("Rok, np. 2027."),
    miesiac: z.number().int().min(1).max(12).optional().describe("Opcjonalnie: tylko święta z tego miesiąca (1–12)."),
  }),
  execute: async ({ kraj, rok, miesiac }) => {
    const code = kraj.toUpperCase();
    let lista: { data: string; nazwa: string; nazwaAng: string | null; ogolnokrajowe: boolean | null; typy: string[] }[] | null = null;
    let zrodlo = "Nager.Date (date.nager.at)";

    const v3 = await getJson<V3>(`https://date.nager.at/api/v3/PublicHolidays/${rok}/${code}`);
    if (v3.ok && Array.isArray(v3.data)) {
      lista = v3.data.map((h) => ({ data: h.date, nazwa: h.localName, nazwaAng: h.name, ogolnokrajowe: h.global, typy: h.types ?? [] }));
    } else if (!v3.ok && v3.status === 404) {
      return niepowodzenie(`Nager.Date nie ma danych dla kraju „${code}”. Sprawdź kod kraju (np. PL, DE, PT).`);
    } else {
      // v3 nie odpowiada → spróbuj nowej wersji API
      const v4 = await getJson<V4>(`https://nagerholidays.com/api/v4/Holidays/${code}/${rok}`);
      if (v4.ok && Array.isArray(v4.data)) {
        lista = v4.data.map((h) => ({ data: h.date, nazwa: h.name, nazwaAng: null, ogolnokrajowe: h.nationalHoliday ?? null, typy: h.holidayTypes ?? [] }));
        zrodlo = "Nager.Date (nagerholidays.com, v4)";
      } else {
        return niepowodzenie(komunikatSieci("Serwis świąt Nager.Date", v3.ok ? { status: v3.status, reason: "json" } : v3));
      }
    }

    if (!lista.length) return niepowodzenie(`Nager.Date nie ma listy świąt dla ${code} w roku ${rok}.`);
    const wybrane = miesiac ? lista.filter((h) => Number(h.data.slice(5, 7)) === miesiac) : lista;

    return {
      ok: true as const,
      kraj: code,
      rok,
      ...(miesiac ? { miesiac } : {}),
      liczba: wybrane.length,
      swieta: wybrane,
      zrodlo,
      pobrano: pobrano(),
    };
  },
});
