// Wspólne narzędzia HTTP dla narzędzi agenta: limit czasu, czytelne błędy po polsku, godzina pobrania.

export const USER_AGENT = "RevivalAtelierAsystentka/1.0 (https://therevivalatelier.com)";
const TIME_ZONE = "Europe/Warsaw";

/** Godzina pobrania danych — w każdym wyniku narzędzia. */
export function pobrano(): string {
  return `${new Date().toLocaleString("pl-PL", { timeZone: TIME_ZONE })} (${TIME_ZONE})`;
}

/** Wynik narzędzia, gdy coś poszło nie tak — model dostaje czytelny komunikat zamiast wyjątku. */
export type Niepowodzenie = { ok: false; komunikat: string; pobrano: string };
export const niepowodzenie = (komunikat: string): Niepowodzenie => ({ ok: false, komunikat, pobrano: pobrano() });

export type HttpResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number | null; reason: "timeout" | "network" | "http" | "json"; data?: unknown };

/** fetch + JSON z limitem czasu. Nigdy nie rzuca wyjątku. */
export async function getJson<T = unknown>(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown; timeoutMs?: number } = {},
): Promise<HttpResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? 8000),
    });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    return { ok: false, status: null, reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network" };
  }
  let data: unknown = undefined;
  const text = await res.text().catch(() => "");
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (res.ok) return { ok: false, status: res.status, reason: "json" };
      data = text;
    }
  }
  if (!res.ok) return { ok: false, status: res.status, reason: "http", data };
  return { ok: true, status: res.status, data: data as T };
}

/** Ogólny komunikat dla błędu połączenia z danym serwisem. */
export function komunikatSieci(serwis: string, r: { status: number | null; reason: string }): string {
  if (r.reason === "timeout") return `${serwis} nie odpowiada (przekroczony czas oczekiwania). Spróbuj ponownie za chwilę.`;
  if (r.reason === "network") return `Brak połączenia z ${serwis}. Spróbuj ponownie za chwilę.`;
  if (r.reason === "json") return `${serwis} zwrócił nieczytelną odpowiedź.`;
  if (r.status === 401 || r.status === 403) return `${serwis} odrzucił klucz API — sprawdź go w ustawieniach serwera.`;
  if (r.status === 429) return `${serwis}: przekroczony limit zapytań. Spróbuj ponownie później.`;
  if (r.status && r.status >= 500) return `${serwis} ma chwilowe problemy (błąd ${r.status}). Spróbuj ponownie później.`;
  return `${serwis} zwrócił błąd${r.status ? ` ${r.status}` : ""}.`;
}

/** Brak klucza API — tak/nie, nigdy wartość. */
export function brakKlucza(zmienna: string, narzedzie: string): Niepowodzenie {
  return niepowodzenie(
    `Narzędzie ${narzedzie} nie jest skonfigurowane: brakuje zmiennej ${zmienna} na serwerze. ` +
      "Poinformuj o tym użytkownika i odpowiedz na podstawie własnej wiedzy, zaznaczając, że to nie są dane z internetu.",
  );
}

export const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Dzisiejsza data w Warszawie (RRRR-MM-DD). */
export function dzisWarszawa(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(),
  );
}
