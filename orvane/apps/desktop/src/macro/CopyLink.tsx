import { useState } from "react";
import { tr } from "../screens/model";
import { useApp } from "../state";

/** L'adresse d'une source, et de quoi l'ouvrir ailleurs : Orvane n'ouvre pas de navigateur. */
export function CopyLink({ link }: { link: string }) {
  const language = useApp((s) => s.settings.language);
  const [copied, setCopied] = useState("");
  return (
    <>
      <p className="address">{link}</p>
      <button
        onClick={() => {
          void navigator.clipboard.writeText(link).then(
            () => setCopied(link),
            () => setCopied(""),
          );
        }}
      >
        {tr(copied === link ? "Lien copié|Link copied" : "Copier le lien|Copy link", language)}
      </button>
    </>
  );
}
