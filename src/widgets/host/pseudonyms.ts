/**
 * Purpose: Stable pseudonyms for people's own sources, so admins can tell them apart and talk about them without
 *          seeing the names their owners gave them.
 * Responsibilities: Turn a keyed hash into "<gemstone or mineral> <mythical creature>" ("Garnet Griffin"); number a
 *                   repeat within one person's list ("Garnet Griffin 2").
 * Public APIs: pseudonymFromHash, numberRepeats, GEMSTONES, CREATURES
 * Dependencies: none (pure, unit tested)
 * Notes: The hash comes from SecretVault.keyedHash("pseudonym", <source id>): from the id, never the owner's name, so
 *        two people's "Therapy" feeds don't share a pseudonym and nothing can be guessed from one.
 */
export const GEMSTONES = [
  "Agate", "Alexandrite", "Amber", "Amethyst", "Aquamarine", "Azurite", "Basalt", "Beryl", "Bloodstone", "Calcite", "Carnelian", "Chalcedony",
  "Chrysoprase", "Cinnabar", "Citrine", "Cobalt", "Coral", "Diamond", "Emerald", "Feldspar", "Fluorite", "Galena", "Garnet", "Granite",
  "Hematite", "Howlite", "Iolite", "Jade", "Jasper", "Jet", "Kunzite", "Kyanite", "Labradorite", "Lapis", "Larimar", "Malachite", "Marble",
  "Moonstone", "Morganite", "Obsidian", "Onyx", "Opal", "Pearl", "Peridot", "Pyrite", "Quartz", "Rhodonite", "Ruby", "Sapphire", "Selenite",
  "Serpentine", "Sodalite", "Spinel", "Sunstone", "Tanzanite", "Tigereye", "Topaz", "Tourmaline", "Turquoise", "Zircon",
] as const;

export const CREATURES = [
  "Basilisk", "Behemoth", "Brownie", "Bunyip", "Centaur", "Cerberus", "Chimera", "Cockatrice", "Dragon", "Dryad", "Faun", "Gargoyle",
  "Golem", "Griffin", "Harpy", "Hippogriff", "Hydra", "Kappa", "Kelpie", "Kirin", "Kitsune", "Kraken", "Lamassu", "Leviathan", "Manticore",
  "Mermaid", "Minotaur", "Naga", "Nymph", "Ogre", "Pegasus", "Phoenix", "Pixie", "Pooka", "Roc", "Salamander", "Satyr", "Selkie", "Simurgh",
  "Siren", "Sphinx", "Sprite", "Sylph", "Tengu", "Thunderbird", "Troll", "Unicorn", "Wyrm", "Wyvern", "Yeti",
] as const;

export function pseudonymFromHash(hash: Uint8Array): string {
  const first = ((hash[0] ?? 0) << 8) | (hash[1] ?? 0);
  const second = ((hash[2] ?? 0) << 8) | (hash[3] ?? 0);
  return `${GEMSTONES[first % GEMSTONES.length] ?? "Quartz"} ${CREATURES[second % CREATURES.length] ?? "Griffin"}`;
}

/** Numbers repeats in one person's list, in order: the second "Garnet Griffin" becomes "Garnet Griffin 2". */
export function numberRepeats(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count === 1 ? name : `${name} ${String(count)}`;
  });
}
