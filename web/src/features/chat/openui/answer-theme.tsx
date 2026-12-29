import { ThemeProvider, defaultDarkTheme, defaultLightTheme, type Theme } from "@openuidev/react-ui";
import type { ReactNode } from "react";

const LIBRARY_FONT = '"Inter", sans-serif';

/** The answer library in PLAIOS terms: our typeface and our colors, which already follow light and dark. */
function inOurStyle(base: Theme): Theme {
  const fonts = Object.entries(base)
    .filter(([, value]) => typeof value === "string" && value.includes(LIBRARY_FONT))
    .map(([key, value]) => [key, (value as string).replace(LIBRARY_FONT, "var(--font-ui)")]);

  return {
    ...Object.fromEntries(fonts) as Theme,
    fontVariationRegular: "normal",
    fontVariationMedium: "normal",
    textBodyDefault: "400 15px/1.65 var(--font-ui)",
    textBodyDefaultHeavy: "650 15px/1.65 var(--font-ui)",
    textNeutralPrimary: "var(--foreground)",
    textNeutralSecondary: "var(--muted-foreground)",
    interactiveAccentDefault: "var(--primary)",
    interactiveAccentHover: "var(--primary-hover)",
    interactiveAccentPressed: "var(--primary-hover)",
    textAccentPrimary: "var(--primary-foreground)",
    borderDefault: "var(--border)",
  };
}

const light = inOurStyle(defaultLightTheme);
const dark = inOurStyle(defaultDarkTheme);

export function AnswerTheme({ isDark, children }: { isDark: boolean; children: ReactNode }) {
  return <ThemeProvider mode={isDark ? "dark" : "light"} lightTheme={light} darkTheme={dark}>{children}</ThemeProvider>;
}
