import { ref, watchEffect } from "vue";
import { applyMarca } from "../utils/marca";

const THEME_KEY = "crm-theme";

function syncBrowserTheme(newTheme: "light" | "dark") {
  const root = document.documentElement;
  root.style.colorScheme = newTheme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const brand = getComputedStyle(root).getPropertyValue("--brand").trim();
  meta.setAttribute(
    "content",
    newTheme === "dark" ? "#0a0f1a" : brand || "#1d4ed8",
  );
}

export function useTheme() {
  const theme = ref<"light" | "dark">("light");

  const applyTheme = (newTheme: "light" | "dark") => {
    document.documentElement.classList.toggle("dark", newTheme === "dark");
    localStorage.setItem(THEME_KEY, newTheme);
  };

  const toggleTheme = () => {
    theme.value = theme.value === "light" ? "dark" : "light";
  };

  const setTheme = (newTheme: "light" | "dark") => {
    theme.value = newTheme;
  };

  // Init inmediato (sin onMounted: el provider se instala fuera de setup).
  const stored = localStorage.getItem(THEME_KEY);
  if (stored === "dark" || stored === "light") {
    theme.value = stored;
  } else {
    const prefersDark = window.matchMedia(
      "(prefers-color-scheme: dark)",
    ).matches;
    theme.value = prefersDark ? "dark" : "light";
  }

  watchEffect(() => {
    applyTheme(theme.value);
    // Las superficies claras de la marca no aplican en oscuro.
    applyMarca();
    syncBrowserTheme(theme.value);
  });

  return {
    theme,
    toggleTheme,
    setTheme,
    isDark: () => theme.value === "dark",
  };
}

export function createThemeProvider() {
  const { theme, toggleTheme, setTheme, isDark } = useTheme();

  return {
    install(app) {
      app.provide("theme", {
        theme,
        toggleTheme,
        setTheme,
        isDark,
      });
    },
  };
}

export function useThemeProvider() {
  return inject("theme");
}

import { inject } from "vue";
