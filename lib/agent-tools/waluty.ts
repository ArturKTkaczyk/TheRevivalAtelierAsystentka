import { tool } from "ai";
import { z } from "zod";
import { DATE_RE, getJson, komunikatSieci, niepowodzenie, pobrano, round } from "./http";

// API NBP: https://api.nbp.pl/api/exchangerates/rates/{tabela}/{kod}/[{data}/]?format=json — bez klucza.
// Tabela A: najpopularniejsze waluty, tabela B: pozostałe. 404 = brak danych (np. weekend, święto, nieznana waluta).
type NbpRates = { table: string; currency: string; code: string; rates: { no: string; effectiveDate: string; mid: number }[] };

export const waluty = tool({
  description:
    "Średni kurs waluty wobec złotego (PLN) według NBP i przeliczenie kwoty. Użyj, gdy klient podaje ceny lub pyta w obcej walucie " +
    "(np. sesja w podróży, klientka z zagranicy), albo gdy trzeba przeliczyć złote na euro, dolary itp. " +
    "Podaj kod waluty ISO (EUR, USD, GBP, CHF…). Kierunek „na PLN”: kwota jest w obcej walucie; „z PLN”: kwota jest w złotych.",
  inputSchema: z.object({
    waluta: z.string().regex(/^[A-Za-z]{3}$/, "Kod waluty to 3 litery, np. EUR").describe("Kod waluty ISO 4217, np. EUR, USD, GBP."),
    kwota: z.number().positive().max(1e12).optional().describe("Kwota do przeliczenia (opcjonalnie)."),
    kierunek: z.enum(["na PLN", "z PLN"]).default("na PLN").describe("„na PLN”: obca waluta → złote; „z PLN”: złote → obca waluta."),
    data: z.string().regex(DATE_RE).optional().describe("Opcjonalnie dzień kursu RRRR-MM-DD. Domyślnie ostatni opublikowany kurs."),
  }),
  execute: async ({ waluta, kwota, kierunek, data }) => {
    const code = waluta.toUpperCase();
    if (code === "PLN") return niepowodzenie("PLN to złoty — kurs złotego wobec złotego wynosi 1. Podaj inną walutę, np. EUR.");

    let found: NbpRates | null = null;
    for (const tabela of ["a", "b"]) {
      const url = `https://api.nbp.pl/api/exchangerates/rates/${tabela}/${code.toLowerCase()}/${data ? `${data}/` : ""}?format=json`;
      const r = await getJson<NbpRates>(url);
      if (r.ok && r.data?.rates?.length) {
        found = r.data;
        break;
      }
      if (!r.ok && r.status !== 404 && r.status !== 400) return niepowodzenie(komunikatSieci("API NBP", r));
    }
    if (!found) {
      return niepowodzenie(
        data
          ? `NBP nie opublikował kursu ${code} na dzień ${data} (weekend, święto albo nieznana waluta). Spróbuj bez daty albo z innym dniem roboczym.`
          : `NBP nie publikuje kursu waluty „${code}”. Sprawdź kod waluty (np. EUR, USD, GBP, CHF).`,
      );
    }

    const rate = found.rates[found.rates.length - 1];
    const wynik =
      kwota === undefined ? null : kierunek === "na PLN" ? round(kwota * rate.mid, 2) : round(kwota / rate.mid, 2);
    const fmt = (n: number) => n.toLocaleString("pl-PL", { maximumFractionDigits: 4 });

    return {
      ok: true as const,
      waluta: found.code,
      nazwa: found.currency,
      kursSredni: rate.mid,
      opisKursu: `1 ${found.code} = ${fmt(rate.mid)} PLN`,
      dataKursu: rate.effectiveDate,
      tabelaNbp: `${found.table} ${rate.no}`,
      ...(kwota !== undefined && wynik !== null
        ? {
            kwota,
            kierunek,
            wynik,
            przeliczenie:
              kierunek === "na PLN" ? `${fmt(kwota)} ${found.code} = ${fmt(wynik)} PLN` : `${fmt(kwota)} PLN = ${fmt(wynik)} ${found.code}`,
          }
        : {}),
      zrodlo: "NBP (kurs średni)",
      pobrano: pobrano(),
    };
  },
});
