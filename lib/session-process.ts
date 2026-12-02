// Przebieg sesji w The Revival Atelier — dane dla narzędzia `przebiegSesji`.
// Bez kodu serwerowego, więc przeglądarka może importować same typy.
//
// Źródła:
//  - "atelier"        → oferta ze strony therevivalatelier.com/pl/oferta (stan z 7.11.2026, patrz OFFER_INFO w lib/prompt.ts)
//  - "dobra praktyka" → ogólne, powszechne rady dla sesji portretowych i buduarowych (poradniki fotografów)

export const ETAPY = ["przed", "w trakcie", "po"] as const;
export type Etap = (typeof ETAPY)[number];

export const RODZAJE = ["portret", "buduar", "fine art", "indywidualna", "sesja teraz, wybór później", "nie wiem"] as const;
export type Rodzaj = (typeof RODZAJE)[number];

export type Krok = {
  etap: Etap;
  ikona: string;
  tytul: string;
  opis: string;
  zrodlo: "atelier" | "dobra praktyka";
};

export type PrzebiegSesji = {
  rodzaj: Rodzaj;
  pakiet: string | null;
  kroki: Krok[];
  doPotwierdzenia: string[];
};

type Pakiet = {
  nazwa: string;
  czas: string;
  stylizacje: string;
  makijaz: string;
  wybor: string;
  pliki: string;
  extra: string;
};

const PAKIETY: Record<Exclude<Rodzaj, "nie wiem">, Pakiet> = {
  portret: {
    nazwa: "La Découverte — 2 200 zł",
    czas: "sesja w studiu do 2 godzin",
    stylizacje: "1–2 stylizacje",
    makijaz: "Oferta nie podaje, czy makijaż i fryzura są w cenie tego pakietu.",
    wybor: "Otrzymujesz 8 wyretuszowanych plików; każde dodatkowe zdjęcie 150 zł.",
    pliki: "8 wyretuszowanych plików",
    extra: "",
  },
  buduar: {
    nazwa: "La Maison — 3 800 zł",
    czas: "sesja do 3 godzin",
    stylizacje: "2–3 stylizacje, z możliwością doboru z garderoby atelier",
    makijaz: "Makijaż i fryzura są w cenie — robione na miejscu przed sesją.",
    wybor: "Zdjęcia wybieramy wspólnie; każde dodatkowe zdjęcie 180 zł.",
    pliki: "15 wyretuszowanych plików",
    extra: "foliobox z odbitkami",
  },
  "fine art": {
    nazwa: "La Couture — 6 500 zł",
    czas: "sesja do 4 godzin w prestiżowej lokalizacji",
    stylizacje: "stylizacje według kierunku artystycznego i moodboardu",
    makijaz: "Makijaż i fryzura są w cenie.",
    wybor: "Wybór zdjęć do 25 wyretuszowanych plików.",
    pliki: "25 wyretuszowanych plików",
    extra: "album fine-art lub praca wielkoformatowa",
  },
  indywidualna: {
    nazwa: "L'Atelier Privé — od 9 000 zł (wycena indywidualna)",
    czas: "cały dzień — w Warszawie, w Polsce lub za granicą",
    stylizacje: "koncepcja i stylizacje ustalane indywidualnie",
    makijaz: "Szczegóły (makijaż, fryzura, ekipa) ustalane indywidualnie.",
    wybor: "Zakres zdjęć i produktów ustalany w wycenie.",
    pliki: "zakres ustalany indywidualnie",
    extra: "pełna dyskrecja; możliwa sesja dla par i w podróży",
  },
  "sesja teraz, wybór później": {
    nazwa: "Model „sesja teraz, wybór zdjęć później” — opłata za sesję 800 zł",
    czas: "sesja do 3 godzin",
    stylizacje: "stylizacje w cenie opłaty za sesję",
    makijaz: "Makijaż i fryzura są w cenie.",
    wybor:
      "Po sesji wspólnie oglądamy zdjęcia i wybierasz kolekcję: pojedyncze zdjęcie 350 zł, Petite 2 200 zł, Maison 3 800 zł, Couture 6 500 zł, Complete od 9 500 zł. 300 zł z opłaty za sesję zaliczamy na poczet kolekcji.",
    pliki: "liczba plików zależy od wybranej kolekcji",
    extra: "dodatki: album fine-art od 1 500 zł, akryl / płótno od 1 200 zł, triplex / passe-partout od 600 zł",
  },
};

export function buildPrzebiegSesji(rodzaj: Rodzaj, etap: Etap | "całość"): PrzebiegSesji {
  const p = rodzaj === "nie wiem" ? null : PAKIETY[rodzaj];

  const kroki: Krok[] = [
    // ---------- PRZED ----------
    {
      etap: "przed",
      ikona: "💬",
      tytul: "Pierwszy kontakt i wybór pakietu",
      opis: p
        ? `Rozmawiamy o tym, czego szukasz. Proponowany pakiet: ${p.nazwa}.`
        : "Rozmawiamy o tym, czego szukasz, i dobieramy pakiet: portret (La Découverte), buduar (La Maison), fine art (La Couture), sesja indywidualna (L'Atelier Privé) albo model „sesja teraz, wybór zdjęć później”.",
      zrodlo: "atelier",
    },
    {
      etap: "przed",
      ikona: "📅",
      tytul: "Rezerwacja terminu",
      opis: "Termin jest rezerwowany po wpłacie zadatku i potwierdzeniu przez obie strony. Realizujemy jedną sesję dziennie — cały dzień należy do Ciebie.",
      zrodlo: "atelier",
    },
    {
      etap: "przed",
      ikona: "🎨",
      tytul: "Konsultacja online",
      opis:
        rodzaj === "fine art"
          ? "Na konsultacji ustalamy kierunek artystyczny i przygotowujemy moodboard sesji."
          : "Na konsultacji online omawiamy koncepcję, nastrój, stylizacje i Twoje obawy — tak, by w dniu sesji nic Cię nie zaskoczyło.",
      zrodlo: "atelier",
    },
    {
      etap: "przed",
      ikona: "👗",
      tytul: "Stylizacje",
      opis: p
        ? `W pakiecie: ${p.stylizacje}. Wybierz rzeczy, w których czujesz się dobrze — to widać na zdjęciach.`
        : "Liczba stylizacji zależy od pakietu (od 1–2 do kilku). Wybierz rzeczy, w których czujesz się dobrze — to widać na zdjęciach.",
      zrodlo: "atelier",
    },
    {
      etap: "przed",
      ikona: "🌿",
      tytul: "Przygotowanie w dniach przed sesją",
      opis:
        "Pij dużo wody i wyśpij się. Nie rób tuż przed sesją nowych zabiegów (nowa fryzura, pierwszy samoopalacz, mocne zabiegi na twarz). Depilację zrób z kilkudniowym wyprzedzeniem, żeby skóra zdążyła się uspokoić.",
      zrodlo: "dobra praktyka",
    },
    {
      etap: "przed",
      ikona: "👜",
      tytul: "W dniu sesji",
      opis:
        "Przyjdź w luźnym ubraniu, bez ciasnej bielizny i gumki na nadgarstku (zostawiają ślady na skórze). Gdy makijaż i fryzura są w cenie — przyjdź z czystą twarzą i włosami. Stylizacje najlepiej zabrać wyprasowane, na wieszakach.",
      zrodlo: "dobra praktyka",
    },

    // ---------- W TRAKCIE ----------
    {
      etap: "w trakcie",
      ikona: "💄",
      tytul: "Makijaż i fryzura",
      opis: p ? p.makijaz : "W pakietach La Maison, La Couture i w modelu „sesja teraz” makijaż i fryzura są w cenie.",
      zrodlo: "atelier",
    },
    {
      etap: "w trakcie",
      ikona: "📸",
      tytul: "Sesja",
      opis: `${p ? `Czas: ${p.czas}. ` : "Sesja trwa od 2 godzin do całego dnia, zależnie od pakietu. "}Fotograf prowadzi Cię przez pozowanie krok po kroku — nie musisz umieć pozować. Pracujemy w Twoim tempie, z przerwami; w każdej chwili możesz powiedzieć „stop”.`,
      zrodlo: "atelier",
    },
    {
      etap: "w trakcie",
      ikona: "🤍",
      tytul: "Atmosfera i dyskrecja",
      opis:
        "Na sesji jesteś Ty i zespół atelier. Jeśli poczujesz się swobodniej z kimś bliskim, możesz przyjść z osobą towarzyszącą — prosimy tylko, by uprzedzić nas o tym wcześniej. Na początku jest czas na rozluźnienie — pierwsze kadry są zwykle najbardziej stremowane, potem jest już tylko lepiej.",
      zrodlo: "atelier",
    },

    // ---------- PO ----------
    {
      etap: "po",
      ikona: "🖼️",
      tytul: "Wybór zdjęć",
      opis: p ? p.wybor : "W pakietach La Maison i w modelu „sesja teraz” wybieramy zdjęcia wspólnie, w pozostałych liczba plików jest określona w pakiecie.",
      zrodlo: "atelier",
    },
    {
      etap: "po",
      ikona: "✨",
      tytul: "Retusz",
      opis: p
        ? `Wybrane zdjęcia przechodzą retusz — w pakiecie: ${p.pliki}. Retusz jest naturalny: podkreśla, a nie zmienia.`
        : "Wybrane zdjęcia przechodzą staranny retusz — liczba plików zależy od pakietu (8, 15 lub 25).",
      zrodlo: "atelier",
    },
    {
      etap: "po",
      ikona: "🎁",
      tytul: "Odbiór",
      opis: p && p.extra
        ? `Otrzymujesz wyretuszowane pliki oraz: ${p.extra}.`
        : "Otrzymujesz wyretuszowane pliki; w wyższych pakietach także foliobox z odbitkami, album fine-art lub pracę na ścianę.",
      zrodlo: "atelier",
    },
  ];

  const doPotwierdzenia = [
    "Kwota zadatku — oferta jej nie podaje.",
    "Czas oczekiwania na retusz i gotowe zdjęcia.",
    "Forma przekazania plików (galeria online, pendrive itp.).",
    "Adres studia i lista rzeczy do zabrania.",
  ];
  if (rodzaj === "portret") doPotwierdzenia.unshift("Czy makijaż i fryzura są w cenie La Découverte.");
  if (rodzaj === "nie wiem") doPotwierdzenia.unshift("Który pakiet wybiera klientka — szczegóły zależą od pakietu.");

  return {
    rodzaj,
    pakiet: p ? p.nazwa : null,
    kroki: etap === "całość" ? kroki : kroki.filter((k) => k.etap === etap),
    doPotwierdzenia,
  };
}
