"use client";

import { useEffect, useState } from "react";
import { THEME_STORAGE_KEY, type ThemePref } from "../lib/theme";

// Ikony jako SVG — wyglądają tak samo w każdej czcionce i systemie.
const ICONS: Record<ThemePref, React.ReactNode> = {
  system: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  ),
  light: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  ),
  dark: (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
    </svg>
  ),
};

const OPTIONS: { value: ThemePref; label: string; title: string }[] = [
  { value: "system", label: "Auto", title: "Jak w systemie" },
  { value: "light", label: "Jasny", title: "Tryb jasny" },
  { value: "dark", label: "Ciemny", title: "Tryb ciemny" },
];

const systemTheme = () => (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");

function apply(pref: ThemePref) {
  const root = document.documentElement;
  root.dataset.theme = pref === "system" ? systemTheme() : pref;
  root.dataset.themePref = pref;
}

/** Przełącznik motywu: Auto (jak w systemie) / Jasny / Ciemny. Wybór zapamiętany w przeglądarce. */
export default function ThemeToggle({ className = "" }: { className?: string }) {
  const [pref, setPref] = useState<ThemePref>("system");

  // Po załadowaniu odczytaj to, co ustawił skrypt w <head>.
  useEffect(() => {
    const saved = document.documentElement.dataset.themePref;
    if (saved === "light" || saved === "dark" || saved === "system") setPref(saved);
  }, []);

  // W trybie Auto reaguj na zmianę ustawienia systemu (np. wieczorem).
  useEffect(() => {
    if (pref !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => apply("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [pref]);

  function choose(next: ThemePref) {
    setPref(next);
    apply(next);
    try {
      if (next === "system") localStorage.removeItem(THEME_STORAGE_KEY);
      else localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // przeglądarka bez dostępu do localStorage — motyw działa do odświeżenia strony
    }
  }

  return (
    <div className={`theme-toggle ${className}`.trim()} role="radiogroup" aria-label="Motyw kolorów">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={pref === o.value}
          title={o.title}
          aria-label={o.title}
          onClick={() => choose(o.value)}
        >
          <span className="theme-icon" aria-hidden="true">
            {ICONS[o.value]}
          </span>
          <span className="theme-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}
