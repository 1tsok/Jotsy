// The language picked by hand for a kind of file (status bar), for names Jotsy doesn't know or
// gets wrong: kept by extension, or by the whole name of a file without one.

const KEY = "jotsy.fileLanguages";

/** What a choice covers: "*.foo", or the name of a file without an extension. */
export function choiceScope(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? "*" + name.slice(dot) : name).toLowerCase();
}

// Read each time: other Jotsy windows change it too.
function choices(): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return saved && typeof saved === "object" ? (saved as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** The language's name, "text" for plain text, or null when it goes by the file name. */
export function chosenLanguage(name: string): string | null {
  const all = choices();
  const scope = choiceScope(name);
  return Object.hasOwn(all, scope) && typeof all[scope] === "string" ? all[scope] : null;
}

export function chooseLanguage(name: string, language: string | null) {
  const all = choices();
  if (language === null) delete all[choiceScope(name)];
  else all[choiceScope(name)] = language;
  localStorage.setItem(KEY, JSON.stringify(all));
}
