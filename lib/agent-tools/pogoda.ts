import { tool } from "ai";
import { z } from "zod";
import { DATE_RE, dzisWarszawa, getJson, komunikatSieci, niepowodzenie, pobrano, round } from "./http";

// Open-Meteo: geokodowanie (geocoding-api.open-meteo.com/v1/search) + prognoza (api.open-meteo.com/v1/forecast). Bez klucza.
const MAX_DNI = 15; // prognoza do 16 dni licząc dzisiaj

/** Kody pogody WMO → opis po polsku (tabela z dokumentacji Open-Meteo). */
const WMO: Record<number, string> = {
  0: "bezchmurnie", 1: "przeważnie pogodnie", 2: "częściowe zachmurzenie", 3: "pochmurno",
  45: "mgła", 48: "mgła osadzająca szadź",
  51: "lekka mżawka", 53: "umiarkowana mżawka", 55: "gęsta mżawka", 56: "lekka marznąca mżawka", 57: "gęsta marznąca mżawka",
  61: "słaby deszcz", 63: "umiarkowany deszcz", 65: "silny deszcz", 66: "słaby marznący deszcz", 67: "silny marznący deszcz",
  71: "słabe opady śniegu", 73: "umiarkowane opady śniegu", 75: "silne opady śniegu", 77: "ziarna śniegu",
  80: "przelotne opady deszczu", 81: "umiarkowane przelotne opady", 82: "gwałtowne przelotne opady",
  85: "słabe przelotne opady śniegu", 86: "silne przelotne opady śniegu",
  95: "burza", 96: "burza z gradem", 97: "silna burza", 99: "burza z silnym gradem",
};

type Geo = { results?: { name: string; latitude: number; longitude: number; country?: string; country_code?: string; admin1?: string; timezone?: string }[] };
type Forecast = {
  timezone?: string;
  daily?: {
    time: string[];
    weather_code: (number | null)[];
    temperature_2m_max: (number | null)[];
    temperature_2m_min: (number | null)[];
    precipitation_sum: (number | null)[];
    precipitation_probability_max: (number | null)[];
    wind_speed_10m_max: (number | null)[];
    sunrise: string[];
    sunset: string[];
  };
};

function dniOdDzis(dzien: string) {
  const [a, b] = [Date.parse(`${dzisWarszawa()}T00:00:00Z`), Date.parse(`${dzien}T00:00:00Z`)];
  return Math.round((b - a) / 86_400_000);
}

export const pogoda = tool({
  description:
    "Prognoza pogody dla miasta na wybrany dzień (dane Open-Meteo): opis nieba, temperatura min/max, opady, szansa opadów, " +
    "wiatr oraz wschód i zachód słońca (ważne przy planowaniu sesji plenerowej i złotej godziny). " +
    "Użyj, gdy pytanie dotyczy pogody, planowania sesji na zewnątrz albo światła w danym dniu. " +
    "Datę podaj jako RRRR-MM-DD — jeśli użytkownik mówi „jutro” lub „w sobotę”, najpierw ustal datę narzędziem czas. " +
    `Prognoza sięga najwyżej ${MAX_DNI} dni do przodu.`,
  inputSchema: z.object({
    miasto: z.string().trim().min(2).max(100).describe("Nazwa miasta, np. Warszawa, Zakopane, Lizbona."),
    kraj: z
      .string()
      .regex(/^[A-Za-z]{2}$/)
      .optional()
      .describe("Opcjonalnie kod kraju ISO-3166 (2 litery, np. PL, PT), gdy nazwa miasta jest niejednoznaczna."),
    dzien: z.string().regex(DATE_RE).optional().describe("Dzień prognozy RRRR-MM-DD. Domyślnie dzisiaj."),
  }),
  execute: async ({ miasto, kraj, dzien }) => {
    const day = dzien ?? dzisWarszawa();
    if (Number.isNaN(Date.parse(day))) return niepowodzenie(`Nieprawidłowa data: ${day}. Użyj formatu RRRR-MM-DD.`);
    const diff = dniOdDzis(day);
    if (diff < 0) return niepowodzenie(`Data ${day} już minęła — narzędzie podaje tylko prognozę, nie historię pogody.`);
    if (diff > MAX_DNI) return niepowodzenie(`Prognoza jest dostępna najwyżej ${MAX_DNI} dni do przodu, a ${day} jest za ${diff} dni.`);

    const geoUrl =
      "https://geocoding-api.open-meteo.com/v1/search?" +
      new URLSearchParams({ name: miasto, count: "1", language: "pl", format: "json", ...(kraj ? { countryCode: kraj.toUpperCase() } : {}) });
    const geo = await getJson<Geo>(geoUrl);
    if (!geo.ok) return niepowodzenie(komunikatSieci("Serwis pogodowy Open-Meteo", geo));
    const place = geo.data.results?.[0];
    if (!place) return niepowodzenie(`Nie znalazłam miasta „${miasto}”${kraj ? ` w kraju ${kraj.toUpperCase()}` : ""}. Sprawdź pisownię.`);

    const fcUrl =
      "https://api.open-meteo.com/v1/forecast?" +
      new URLSearchParams({
        latitude: String(place.latitude),
        longitude: String(place.longitude),
        daily:
          "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset",
        timezone: "auto",
        start_date: day,
        end_date: day,
      });
    const fc = await getJson<Forecast>(fcUrl);
    if (!fc.ok) {
      const reason = (fc.data as { reason?: string } | undefined)?.reason;
      return niepowodzenie(
        fc.status === 400 ? `Open-Meteo nie ma prognozy na ${day}${reason ? ` (${reason})` : ""}.` : komunikatSieci("Serwis pogodowy Open-Meteo", fc),
      );
    }
    const d = fc.data.daily;
    if (!d || !d.time?.length) return niepowodzenie(`Open-Meteo nie zwrócił prognozy dla ${place.name} na ${day}.`);
    const num = (v: number | null | undefined) => (typeof v === "number" ? round(v, 1) : null);
    const code = d.weather_code?.[0];

    return {
      ok: true as const,
      miasto: place.name,
      region: place.admin1 ?? null,
      kraj: place.country ?? null,
      dzien: d.time[0],
      opis: typeof code === "number" ? WMO[code] ?? `kod pogody ${code}` : null,
      temperaturaMaxC: num(d.temperature_2m_max?.[0]),
      temperaturaMinC: num(d.temperature_2m_min?.[0]),
      opadyMm: num(d.precipitation_sum?.[0]),
      szansaOpadowProc: num(d.precipitation_probability_max?.[0]),
      wiatrMaxKmh: num(d.wind_speed_10m_max?.[0]),
      wschodSlonca: d.sunrise?.[0]?.slice(11, 16) ?? null,
      zachodSlonca: d.sunset?.[0]?.slice(11, 16) ?? null,
      strefaCzasowa: fc.data.timezone ?? place.timezone ?? null,
      zrodlo: "Open-Meteo",
      pobrano: pobrano(),
    };
  },
});
