import { useCallback, useEffect, useRef, useState } from "react";
import { backend } from "../backend";
import { errorText } from "../i18n";
import { dictionary, dismiss, notify } from "../state";

/** Tous les panneaux ouverts sur un document partagent la même copie. */
const open = new Map<string, { value: unknown; listeners: Set<(v: unknown) => void> }>();
let queue: Promise<void> = Promise.resolve();
export const documentsSaved = () => queue;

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
      if (!entry) return;
      entry.value = next;
      for (const tell of entry.listeners) tell(next);
      queue = queue
        .then(() => backend.saveDocument(key, next))
        .then(() => dismiss(`doc-${key}`))
        .catch((e: unknown) => {
          const t = dictionary();
          notify(`doc-${key}`, t.settingsFailed(errorText(t, e)));
        });
    },
    [key],
  );
  return [value, save];
}
