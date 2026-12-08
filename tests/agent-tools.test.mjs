// Testy narzędzi agenta (lib/agent-tools) — BEZ sieci: fetch jest podmieniany na atrapę.
// Uruchom: npm.cmd run test:narzedzia
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  biuroPodrozy, czas, kalkulator, notatki, pogoda, prezentacjaProduktu, stylizacje, swieta, waluty, wikipedia,
} from "../lib/agent-tools/index.ts";
import { createDiagnostyka } from "../lib/agent-tools/diagnostyka.ts";
import { wyczyscNotatki } from "../lib/agent-tools/notatki.ts";

console.error = () => {};
const realFetch = globalThis.fetch;
const ENV = { ...process.env };
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ["SERPER_API_KEY", "TAVILY_API_KEY", "UNSPLASH_ACCESS_KEY"]) delete process.env[k];
  Object.assign(process.env, ENV);
});

/** Atrapa fetch: lista [warunek na URL, odpowiedź]. Zapisuje wywołania. */
function mockFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    for (const [match, resp] of routes) {
      if (String(url).includes(match)) {
        if (resp === "network") throw new TypeError("fetch failed");
        if (resp === "timeout") throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
        const { status = 200, body } = resp;
        return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      }
    }
    return new Response("not mocked", { status: 599 });
  };
  return calls;
}
const run = (t, input) => t.execute(t.inputSchema.parse ? t.inputSchema.parse(input) : input, { toolCallId: "t", messages: [] });
const schemaOk = (t, input) => {
  try {
    // inputSchema to schemat zod — sprawdzamy walidację wejścia
    t.inputSchema.parse(input);
    return true;
  } catch {
    return false;
  }
};
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const plusDays = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// ---------- pogoda ----------
const GEO = { results: [{ name: "Zakopane", latitude: 49.3, longitude: 19.95, country: "Polska", country_code: "PL", admin1: "Małopolskie", timezone: "Europe/Warsaw" }] };
const FC = {
  timezone: "Europe/Warsaw",
  daily: {
    time: [today], weather_code: [61], temperature_2m_max: [4.26], temperature_2m_min: [-1.04], precipitation_sum: [2.3],
    precipitation_probability_max: [70], wind_speed_10m_max: [18.4], sunrise: [`${today}T07:21`], sunset: [`${today}T15:42`],
  },
};
test("pogoda: geokodowanie + prognoza → tylko potrzebne pola, opis po polsku, godzina pobrania", async () => {
  const calls = mockFetch([["geocoding-api.open-meteo.com", { body: GEO }], ["api.open-meteo.com/v1/forecast", { body: FC }]]);
  const r = await run(pogoda, { miasto: "Zakopane" });
  assert.equal(r.ok, true);
  assert.equal(r.miasto, "Zakopane");
  assert.equal(r.opis, "słaby deszcz");
  assert.equal(r.temperaturaMaxC, 4.3);
  assert.equal(r.zachodSlonca, "15:42");
  assert.ok(r.pobrano.includes("Europe/Warsaw"));
  assert.match(calls[0].url, /language=pl/);
  assert.match(calls[1].url, /timezone=auto/);
  assert.match(calls[1].url, new RegExp(`start_date=${today}`));
});
test("pogoda: nieznane miasto → komunikat po polsku", async () => {
  mockFetch([["geocoding-api", { body: { generationtime_ms: 1 } }]]);
  const r = await run(pogoda, { miasto: "Xyzzyqwe" });
  assert.equal(r.ok, false);
  assert.match(r.komunikat, /Nie znalazłam miasta „Xyzzyqwe”/);
});
test("pogoda: data za daleko / w przeszłości → komunikat bez wywołania API", async () => {
  const calls = mockFetch([]);
  assert.match((await run(pogoda, { miasto: "Warszawa", dzien: plusDays(30) })).komunikat, /najwyżej 15 dni/);
  assert.match((await run(pogoda, { miasto: "Warszawa", dzien: plusDays(-3) })).komunikat, /już minęła/);
  assert.equal(calls.length, 0);
});
test("pogoda: API nie odpowiada → komunikat zamiast wyjątku", async () => {
  mockFetch([["geocoding-api", "timeout"]]);
  const r = await run(pogoda, { miasto: "Warszawa" });
  assert.equal(r.ok, false);
  assert.match(r.komunikat, /nie odpowiada/);
});
test("pogoda: walidacja wejścia", () => {
  assert.equal(schemaOk(pogoda, { miasto: "W" }), false);
  assert.equal(schemaOk(pogoda, { miasto: "Warszawa", dzien: "jutro" }), false);
  assert.equal(schemaOk(pogoda, { miasto: "Warszawa", kraj: "POL" }), false);
});

// ---------- waluty ----------
const EUR = { table: "A", currency: "euro", code: "EUR", rates: [{ no: "236/A/NBP/2026", effectiveDate: "2026-12-07", mid: 4.2312 }] };
test("waluty: kurs EUR i przeliczenie w obie strony", async () => {
  mockFetch([["/rates/a/eur/", { body: EUR }]]);
  const r1 = await run(waluty, { waluta: "eur", kwota: 100 });
  assert.equal(r1.ok, true);
  assert.equal(r1.kursSredni, 4.2312);
  assert.equal(r1.wynik, 423.12);
  assert.match(r1.przeliczenie, /100 EUR = 423,12 PLN/);
  const r2 = await run(waluty, { waluta: "EUR", kwota: 3800, kierunek: "z PLN" });
  assert.equal(r2.wynik, 898.09);
});
test("waluty: brak w tabeli A → tabela B", async () => {
  const calls = mockFetch([
    ["/rates/a/", { status: 404, body: "404 NotFound - Not Found - Brak danych" }],
    ["/rates/b/", { body: { table: "B", currency: "dirham ZEA", code: "AED", rates: [{ no: "049/B/NBP/2026", effectiveDate: "2026-12-02", mid: 1.1 }] } }],
  ]);
  const r = await run(waluty, { waluta: "AED" });
  assert.equal(r.ok, true);
  assert.equal(r.tabelaNbp, "B 049/B/NBP/2026");
  assert.equal(calls.length, 2);
});
test("waluty: nieznana waluta → komunikat po polsku", async () => {
  mockFetch([["/rates/", { status: 404, body: "404 NotFound" }]]);
  const r = await run(waluty, { waluta: "XYZ" });
  assert.equal(r.ok, false);
  assert.match(r.komunikat, /nie publikuje kursu waluty „XYZ”/);
});
test("waluty: PLN i zły kod", async () => {
  mockFetch([]);
  assert.match((await run(waluty, { waluta: "PLN" })).komunikat, /złoty/);
  assert.equal(schemaOk(waluty, { waluta: "EURO" }), false);
  assert.equal(schemaOk(waluty, { waluta: "EUR", kwota: -5 }), false);
});

// ---------- święta ----------
const PL = [
  { date: "2027-01-01", localName: "Nowy Rok", name: "New Year's Day", global: true, types: ["Public"] },
  { date: "2027-05-03", localName: "Święto Narodowe Trzeciego Maja", name: "Constitution Day", global: true, types: ["Public"] },
];
test("święta: lista z v3, filtr miesiąca", async () => {
  mockFetch([["date.nager.at/api/v3/PublicHolidays/2027/PL", { body: PL }]]);
  const r = await run(swieta, { kraj: "pl", rok: 2027, miesiac: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.liczba, 1);
  assert.equal(r.swieta[0].nazwa, "Święto Narodowe Trzeciego Maja");
});
test("święta: nieznany kraj (404) → komunikat", async () => {
  mockFetch([["date.nager.at", { status: 404 }]]);
  const r = await run(swieta, { kraj: "QQ", rok: 2027 });
  assert.equal(r.ok, false);
  assert.match(r.komunikat, /nie ma danych dla kraju „QQ”/);
});
test("święta: v3 nie działa → zapasowo v4", async () => {
  mockFetch([["date.nager.at", "network"], ["nagerholidays.com/api/v4/Holidays/PL/2027", { body: [{ date: "2027-01-01", name: "New Year's Day", nationalHoliday: true, holidayTypes: ["Public"] }] }]]);
  const r = await run(swieta, { kraj: "PL", rok: 2027 });
  assert.equal(r.ok, true);
  assert.match(r.zrodlo, /v4/);
});

// ---------- wikipedia ----------
test("wikipedia: streszczenie + link; brak tytułu → wyszukiwanie", async () => {
  const calls = mockFetch([
    ["/page/summary/Akt_fotografia", { status: 404, body: { type: "not_found" } }],
    ["/search/title", { body: { pages: [{ key: "Fotografia_aktu", title: "Fotografia aktu" }] } }],
    ["/page/summary/Fotografia_aktu", { body: { type: "standard", title: "Fotografia aktu", description: "gatunek fotografii", extract: "Fotografia aktu – …", content_urls: { desktop: { page: "https://pl.wikipedia.org/wiki/Fotografia_aktu" } } } }],
  ]);
  const r = await run(wikipedia, { haslo: "Akt fotografia" });
  assert.equal(r.ok, true);
  assert.equal(r.link, "https://pl.wikipedia.org/wiki/Fotografia_aktu");
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.init.headers["User-Agent"]?.includes("RevivalAtelier")));
});
test("wikipedia: brak hasła → komunikat", async () => {
  mockFetch([["/page/summary/", { status: 404 }], ["/search/title", { body: { pages: [] } }]]);
  const r = await run(wikipedia, { haslo: "qwxzv" });
  assert.match(r.komunikat, /nie ma hasła „qwxzv”/);
});

// ---------- kalkulator ----------
test("kalkulator: działania i brak artefaktów zmiennoprzecinkowych", async () => {
  assert.equal((await run(kalkulator, { dzialanie: "dodawanie", liczby: [0.1, 0.2] })).wynik, 0.3);
  assert.equal((await run(kalkulator, { dzialanie: "procent", liczby: [15, 3800] })).wynik, 570);
  assert.equal((await run(kalkulator, { dzialanie: "dzielenie", liczby: [6500, 4] })).wynik, 1625);
  assert.equal((await run(kalkulator, { dzialanie: "pierwiastek", liczby: [27, 3] })).wynik, 3);
  assert.match((await run(kalkulator, { dzialanie: "dodawanie", liczby: [3800, 1500] })).zapis, /3800 \+ 1500 = 5300/);
});
test("kalkulator: błędy → komunikaty, kod nie jest wykonywany", async () => {
  assert.match((await run(kalkulator, { dzialanie: "dzielenie", liczby: [1, 0] })).komunikat, /przez zero/);
  assert.match((await run(kalkulator, { dzialanie: "pierwiastek", liczby: [-4] })).komunikat, /liczby ujemnej/);
  assert.match((await run(kalkulator, { dzialanie: "potęgowanie", liczby: [2] })).komunikat, /dokładnie 2/);
  assert.equal(schemaOk(kalkulator, { dzialanie: "eval", liczby: [1] }), false);
  assert.equal(schemaOk(kalkulator, { dzialanie: "dodawanie", liczby: ["process.exit()"] }), false);
});

// ---------- czas ----------
test("czas: strefa domyślna i inna; zła strefa → komunikat", async () => {
  const w = await run(czas, {});
  assert.equal(w.strefaCzasowa, "Europe/Warsaw");
  assert.match(w.przesuniecie, /^UTC[+-]\d/);
  assert.match(w.data, /^\d{4}-\d{2}-\d{2}$/);
  const ny = await run(czas, { strefaCzasowa: "America/New_York" });
  assert.equal(ny.ok, true);
  assert.match((await run(czas, { strefaCzasowa: "Mars/Olympus" })).komunikat, /Nieznana strefa/);
});

// ---------- notatki ----------
test("notatki: zapisz i pokaż (pamięć serwera)", async () => {
  wyczyscNotatki();
  const z = await run(notatki, { akcja: "zapisz", tresc: "Klientka Anna: sesja 12.03, boi się pozowania" });
  assert.equal(z.ok, true);
  assert.equal(z.zapisano.id, 1);
  const p = await run(notatki, { akcja: "pokaż" });
  assert.equal(p.liczbaNotatek, 1);
  assert.match(p.uwaga, /restarcie/);
  assert.match((await run(notatki, { akcja: "zapisz" })).komunikat, /treści/);
});

// ---------- narzędzia z kluczem API ----------
const WYWIAD = { rodzajSesji: "buduar", nastroj: "subtelny, romantyczny", cel: "prezent dla partnera", obawy: "nie umiem pozować", kolory: "kość słoniowa" };
test("stylizacje: bez SERPER_API_KEY → komunikat; z kluczem → POST z X-API-KEY", async () => {
  delete process.env.SERPER_API_KEY;
  assert.match((await run(stylizacje, WYWIAD)).komunikat, /SERPER_API_KEY/);
  process.env.SERPER_API_KEY = "test-serper";
  const calls = mockFetch([["google.serper.dev/search", { body: { organic: [{ title: "Stylizacje boudoir", link: "https://x.pl", snippet: "jedwab" }] } }]]);
  const r = await run(stylizacje, WYWIAD);
  assert.equal(r.ok, true);
  assert.equal(r.inspiracje[0].link, "https://x.pl");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["X-API-KEY"], "test-serper");
  assert.equal(JSON.parse(calls[0].init.body).gl, "pl");
  assert.ok(!JSON.stringify(r).includes("test-serper"), "klucz nie może trafić do wyniku");
});
test("stylizacje: wywiad jest wymagany (obawy, cel, nastrój)", () => {
  assert.equal(schemaOk(stylizacje, { rodzajSesji: "buduar", nastroj: "subtelny" }), false);
});
test("biuroPodrozy: Tavily z Bearer; limit planu 432 → komunikat", async () => {
  process.env.TAVILY_API_KEY = "tvly-test";
  const calls = mockFetch([["api.tavily.com/search", { body: { answer: "Toskania…", results: [{ title: "Villa", url: "https://v.it", content: "big windows", score: 0.91 }] } }]]);
  const r = await run(biuroPodrozy, { rodzajSesji: "buduar", kierunek: "Toskania", sceneria: "winnice" });
  assert.equal(r.ok, true);
  assert.equal(r.propozycje[0].link, "https://v.it");
  assert.equal(calls[0].init.headers.Authorization, "Bearer tvly-test");
  mockFetch([["api.tavily.com", { status: 432, body: { detail: "limit" } }]]);
  assert.match((await run(biuroPodrozy, { rodzajSesji: "akt" })).komunikat, /limit planu/);
});
test("prezentacjaProduktu: Unsplash Client-ID, content_filter=high, podpis autora z UTM", async () => {
  process.env.UNSPLASH_ACCESS_KEY = "uns-test";
  const calls = mockFetch([["api.unsplash.com/search/photos", { body: { results: [{ id: "a", alt_description: "photo album", urls: { regular: "https://images.unsplash.com/r", small: "https://images.unsplash.com/s" }, links: { html: "https://unsplash.com/photos/a" }, user: { name: "Jan Kowalski", links: { html: "https://unsplash.com/@jan" } } }] } }]]);
  const r = await run(prezentacjaProduktu, { produkt: "album fine-art" });
  assert.equal(r.ok, true);
  assert.match(r.oferta, /od 1 500 zł/);
  assert.equal(r.zdjecia[0].autor, "Jan Kowalski");
  assert.match(r.zdjecia[0].autorLink, /utm_medium=referral/);
  assert.match(calls[0].url, /content_filter=high/);
  assert.equal(calls[0].init.headers.Authorization, "Client-ID uns-test");
  delete process.env.UNSPLASH_ACCESS_KEY;
  assert.match((await run(prezentacjaProduktu, { produkt: "akryl" })).komunikat, /UNSPLASH_ACCESS_KEY/);
});

// ---------- diagnostyka ----------
test("diagnostyka: model, narzędzia, limit, zmienne tylko tak/nie — nigdy wartości", async () => {
  process.env.OPENROUTER_API_KEY = "sk-or-SEKRET";
  process.env.OPENROUTER_MODEL = "google/gemini-test";
  delete process.env.TAVILY_API_KEY;
  const d = createDiagnostyka({ narzedzia: ["pogoda", "diagnostyka"], limitKrokow: 5 });
  const r = await d.execute({}, { toolCallId: "t", messages: [] });
  assert.equal(r.model, "google/gemini-test");
  assert.deepEqual(r.narzedzia, ["pogoda", "diagnostyka"]);
  assert.equal(r.limitKrokow, 5);
  assert.equal(r.zmienneSrodowiskowe.OPENROUTER_API_KEY, "tak");
  assert.equal(r.zmienneSrodowiskowe.TAVILY_API_KEY, "nie");
  assert.ok(!JSON.stringify(r).includes("SEKRET"));
});
