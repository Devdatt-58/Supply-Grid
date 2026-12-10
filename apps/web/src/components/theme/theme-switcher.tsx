"use client";

import { useId, useSyncExternalStore } from "react";
import { useTheme } from "next-themes";

const subscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export function ThemeSwitcher() {
  const id = useId();
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribe,
    getClientSnapshot,
    getServerSnapshot,
  );

  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        Theme
      </label>
      <select
        id={id}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
        disabled={!mounted}
        value={mounted ? (theme ?? "") : ""}
        onChange={(event) => setTheme(event.target.value)}
      >
        <option value="" disabled hidden={mounted}>
          Loading…
        </option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
        <option value="system">System</option>
      </select>
    </div>
  );
}
