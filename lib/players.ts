export type PlayerChoice = { id: string; name: string; phone: string };
export const customerChoice = (c: PlayerChoice, index: number) =>
  `${c.name} · ${c.phone || "Profile " + (index + 1)}`;
export function resolvePlayers(
  names: string[],
  customers: PlayerChoice[],
): { name: string; customerId?: string }[] {
  return names
    .map((raw) => raw.trim())
    .filter((name) => name.length > 0)
    .map((name) => {
      const selected = customers.find(
        (c, i) => customerChoice(c, i).toLowerCase() === name.toLowerCase(),
      );
      if (selected) return { name: selected.name, customerId: selected.id };
      const matches = customers.filter(
        (c) => c.name.toLowerCase() === name.toLowerCase(),
      );
      if (matches.length > 1)
        throw new Error(
          "Several customers are named " +
            name +
            ". Select their phone or profile from the suggestions.",
        );
      if (matches.length === 1)
        return { name: matches[0].name, customerId: matches[0].id };
      return { name };
    });
}
