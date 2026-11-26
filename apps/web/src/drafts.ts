import { useCallback, useEffect, useState } from "react";

// Unsent text survives switching pages, rooms or reloading. Kept in this
// browser only, per composer and room; cleared once the message is sent.
const prefix = "zarduk.draft.";

function read(key: string) {
  try {
    return localStorage.getItem(prefix + key) || "";
  } catch {
    return "";
  }
}

export function useDraft(key: string) {
  const [value, setValue] = useState(() => read(key));
  // Another room or composer: show its own draft.
  useEffect(() => setValue(read(key)), [key]);
  const update = useCallback(
    (next: string) => {
      setValue(next);
      try {
        if (next) localStorage.setItem(prefix + key, next);
        else localStorage.removeItem(prefix + key);
      } catch {
        /* private mode: the draft lasts until the page closes */
      }
    },
    [key],
  );
  return [value, update] as const;
}
