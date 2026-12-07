// Issue #264 (W1-R1-S4-5): the entries of a run's conversation.md that concern a limit, so a scenario compares the
// complete set of a wait's lines rather than counting substrings. An entry is the text between two blank lines; it
// concerns a limit where it names one ("limit", which every limit's name and every wait line holds), says the request
// was refused, says Interloq tries or waits again ("try again", "trying again", "Interloq makes try", "Interloq waits"),
// or says a limit lifted. The predicate is broad on purpose, so that no line of a limit escapes the comparison.
const LIMIT_ENTRY = /limit|refused|try again|trying again|Interloq makes try|Interloq waits|lifted/iu;

export const limitEntries = (conversation: string): readonly string[] =>
  conversation
    .split("\n\n")
    .map((entry) => entry.trim())
    .filter((entry) => LIMIT_ENTRY.test(entry));
