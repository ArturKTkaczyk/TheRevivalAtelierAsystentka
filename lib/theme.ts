// Motyw jasny / ciemny — wspólne dla skryptu w <head> i przełącznika.
// Bez "use client", żeby layout (komponent serwerowy) mógł wstawić THEME_SCRIPT jako tekst.

export type ThemePref = "system" | "light" | "dark";
export const THEME_STORAGE_KEY = "theme";

/**
 * Uruchamia się w <head> PRZED narysowaniem strony, więc nie ma mignięcia złym kolorem.
 * Ustawia <html data-theme="light|dark"> i data-theme-pref="system|light|dark".
 */
export const THEME_SCRIPT = `(function(){try{
var p=null;try{p=localStorage.getItem("${THEME_STORAGE_KEY}")}catch(e){}
if(p!=="light"&&p!=="dark")p="system";
var light=window.matchMedia("(prefers-color-scheme: light)").matches;
var d=document.documentElement;
d.dataset.theme=p==="system"?(light?"light":"dark"):p;
d.dataset.themePref=p;
}catch(e){}})();`;
