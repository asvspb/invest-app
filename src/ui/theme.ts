const SVG_NS = "http://www.w3.org/2000/svg";

function createSvgIcon(pathData: string): SVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", pathData);
  svg.appendChild(path);
  return svg;
}

const MOON_PATH =
  "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z";
const SUN_PATH =
  "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0-15v2m0 18v2M4.22 4.22l1.42 1.42m12.72 12.72 1.42 1.42M2 12h2m18 0h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42";

function applyIcon(toggle: HTMLElement, theme: string): void {
  toggle.replaceChildren(createSvgIcon(theme === "dark" ? SUN_PATH : MOON_PATH));
  toggle.setAttribute(
    "aria-label",
    theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему",
  );
}

function resolveInitialTheme(): string {
  const saved = localStorage.getItem("theme");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function setTheme(next: string): void {
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("theme", next);
  document.dispatchEvent(new CustomEvent("theme:changed", { detail: { theme: next } }));
}

export function initTheme(): void {
  const toggle = document.getElementById("themeToggle");
  if (!toggle) return;

  const initial = resolveInitialTheme();
  document.documentElement.setAttribute("data-theme", initial);
  applyIcon(toggle, initial);

  toggle.addEventListener("click", () => {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const next = isDark ? "light" : "dark";
    setTheme(next);
    applyIcon(toggle, next);
  });
}
