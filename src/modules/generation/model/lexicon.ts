/** House-voice lexicons from the DOC-STYLE kit (`doc-outlines.json → lint`), shared with EXPORTS. CLIENT-SAFE. */
import docOutlines from "../doc-outlines.json";
import type { Lexicon } from "./scoring";

const lint = (docOutlines as unknown as { lint: { vagueTerms: string[]; voiceBannedPhrases: string[] } }).lint;

export const HOUSE_LEXICON: Lexicon = { vague: lint.vagueTerms, banned: lint.voiceBannedPhrases };
