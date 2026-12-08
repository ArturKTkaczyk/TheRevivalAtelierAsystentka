import { tool } from "ai";
import { z } from "zod";
import { niepowodzenie, pobrano } from "./http";

// Kalkulator bez wykonywania kodu: działanie wybierane z listy, liczby jako osobne argumenty.
const DZIALANIA = ["dodawanie", "odejmowanie", "mnożenie", "dzielenie", "potęgowanie", "pierwiastek", "procent", "średnia", "zaokrąglenie"] as const;
type Dzialanie = (typeof DZIALANIA)[number];

/** Usuwa artefakty liczb zmiennoprzecinkowych (0,1 + 0,2 = 0,3). */
const clean = (n: number) => Number(n.toPrecision(12));
const fmt = (n: number) => n.toLocaleString("pl-PL", { maximumFractionDigits: 10 });

function oblicz(d: Dzialanie, l: number[]): { wynik: number; zapis: string } | string {
  const need = (n: number) => (l.length !== n ? `Działanie „${d}” wymaga dokładnie ${n} liczb (podano ${l.length}).` : null);
  switch (d) {
    case "dodawanie":
      return { wynik: l.reduce((a, b) => a + b, 0), zapis: l.map(fmt).join(" + ") };
    case "odejmowanie":
      if (l.length < 2) return "Odejmowanie wymaga co najmniej 2 liczb.";
      return { wynik: l.slice(1).reduce((a, b) => a - b, l[0]), zapis: l.map(fmt).join(" − ") };
    case "mnożenie":
      return { wynik: l.reduce((a, b) => a * b, 1), zapis: l.map(fmt).join(" × ") };
    case "dzielenie":
      if (l.length < 2) return "Dzielenie wymaga co najmniej 2 liczb.";
      if (l.slice(1).some((x) => x === 0)) return "Nie można dzielić przez zero.";
      return { wynik: l.slice(1).reduce((a, b) => a / b, l[0]), zapis: l.map(fmt).join(" ÷ ") };
    case "potęgowanie": {
      const e = need(2);
      if (e) return e;
      if (Math.abs(l[1]) > 1000) return "Wykładnik może mieć najwyżej 1000.";
      return { wynik: l[0] ** l[1], zapis: `${fmt(l[0])}^${fmt(l[1])}` };
    }
    case "pierwiastek": {
      if (l.length < 1 || l.length > 2) return "Pierwiastek: podaj liczbę i opcjonalnie stopień (domyślnie 2).";
      const [x, n = 2] = l;
      if (n === 0) return "Stopień pierwiastka nie może być zerem.";
      if (x < 0 && n % 2 === 0) return "Nie ma rzeczywistego pierwiastka parzystego stopnia z liczby ujemnej.";
      const w = x < 0 ? -(Math.abs(x) ** (1 / n)) : x ** (1 / n);
      return { wynik: w, zapis: n === 2 ? `√${fmt(x)}` : `${fmt(n)}√${fmt(x)}` };
    }
    case "procent": {
      const e = need(2);
      if (e) return e;
      return { wynik: (l[0] / 100) * l[1], zapis: `${fmt(l[0])}% z ${fmt(l[1])}` };
    }
    case "średnia":
      return { wynik: l.reduce((a, b) => a + b, 0) / l.length, zapis: `średnia(${l.map(fmt).join("; ")})` };
    case "zaokrąglenie": {
      if (l.length < 1 || l.length > 2) return "Zaokrąglenie: podaj liczbę i opcjonalnie liczbę miejsc po przecinku (0–10).";
      const [x, p = 0] = l;
      if (!Number.isInteger(p) || p < 0 || p > 10) return "Liczba miejsc po przecinku musi być liczbą całkowitą 0–10.";
      return { wynik: Math.round(x * 10 ** p) / 10 ** p, zapis: `zaokrąglenie(${fmt(x)}; ${p})` };
    }
  }
}

export const kalkulator = tool({
  description:
    "Dokładne obliczenia na liczbach: dodawanie, odejmowanie, mnożenie, dzielenie, potęgowanie, pierwiastek, procent (X% z Y), " +
    "średnia, zaokrąglenie. Użyj zawsze, gdy trzeba coś policzyć (np. suma pakietu i dodatków, rata, rabat, różnica cen) — " +
    "nie licz w pamięci. Liczby podaj jako osobne argumenty (bez wyrażeń i kodu).",
  inputSchema: z.object({
    dzialanie: z.enum(DZIALANIA).describe("Rodzaj działania."),
    liczby: z
      .array(z.number().finite())
      .min(1)
      .max(50)
      .describe("Liczby w kolejności działania, np. [3800, 1500]. Procent: [procent, podstawa]. Pierwiastek: [liczba, stopień?]."),
  }),
  execute: async ({ dzialanie, liczby }) => {
    const r = oblicz(dzialanie, liczby);
    if (typeof r === "string") return niepowodzenie(r);
    if (!Number.isFinite(r.wynik)) return niepowodzenie("Wynik jest zbyt duży, żeby go pokazać.");
    const wynik = clean(r.wynik);
    return { ok: true as const, dzialanie, liczby, wynik, zapis: `${r.zapis} = ${fmt(wynik)}`, pobrano: pobrano() };
  },
});
