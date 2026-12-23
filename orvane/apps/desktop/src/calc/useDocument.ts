import { useCallback, useEffect, useRef, useState } from "react";
import { backend } from "../backend";
import { errorText } from "../i18n";
import { dictionary, dismiss, notify } from "../state";

/** Tous les panneaux ouverts sur un document partagent la même copie. */
interface Entry {
  value: unknown;
  listeners: Set<(v: unknown) => void>;
}
const open = new Map<string, Entry>();
let queue: Promise<void> = Promise.resolve();
export const documentsSaved = () => queue;

/** Change un document hors d'un panneau : une commande, par exemple. */
export async function changeDocument<T>(
  key: string,
  parse: (raw: unknown) => T,
  change: (value: T) => T,
): Promise<void> {
  const entry = open.get(key) ?? {
    value: parse(await backend.loadDocument(key)),
    listeners: new Set<(v: unknown) => void>(),
  };
  open.set(key, entry);
  keep(key, entry, change(entry.value as T));
}
function keep(key: string, entry: Entry, next: unknown): void {
  entry.value = next;
  for (const tell of entry.listeners) tell(next);
  queue = queue
    .then(() => backend.saveDocument(key, next))
    .then(() => dismiss(`doc-${key}`))
    .catch((e: unknown) => {
      const t = dictionary();
      notify(`doc-${key}`, t.settingsFailed(errorText(t, e)));
    });
}

/**
 * Document de l'utilisateur, enregistré à chaque modification dans la base locale.
 * `undefined` pendant la lecture ; `parse` remet en ordre un contenu inattendu.
 */
export function useDocument<T>(
  key: string,
  parse: (raw: unknown) => T,
): [T | undefined, (v: T) => void] {
  const [value, setValue] = useState<T | undefined>(undefined);
  const reader = useRef(parse);
  useEffect(() => {
    let entry = open.get(key);
    const listen = (v: unknown) => setValue(v as T);
    if (entry) {
      listen(entry.value);
      entry.listeners.add(listen);
    } else {
      void backend.loadDocument(key).then(
        (raw) => {
          entry = open.get(key) ?? { value: reader.current(raw), listeners: new Set() };
          open.set(key, entry);
          entry.listeners.add(listen);
          listen(entry.value);
        },
        // Un document illisible n'est jamais remplacé par un document vide.
        (e: unknown) => notify(`doc-${key}`, errorText(dictionary(), e)),
      );
    }
    return () => void entry?.listeners.delete(listen);
  }, [key]);
  const save = useCallback(
    (next: T) => {
      const entry = open.get(key);
      if (entry) keep(key, entry, next);
    },
    [key],
  );
  return [value, save];
}
