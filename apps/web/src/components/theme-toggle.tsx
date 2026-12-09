"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

export function ThemeToggle() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.dataset.theme === "dark");
  }, []);

  function apply(next: boolean) {
    document.documentElement.dataset.theme = next ? "dark" : "light";
    localStorage.setItem("sl-theme", next ? "dark" : "light");
    setDark(next);
  }

  return (
    <button type="button" className="btn btn-ghost btn-small" aria-pressed={dark} onClick={() => apply(!dark)}>
      {dark ? <Sun aria-hidden className="h-4 w-4" /> : <Moon aria-hidden className="h-4 w-4" />}
      {dark ? "Light" : "Dark"}
    </button>
  );
}
