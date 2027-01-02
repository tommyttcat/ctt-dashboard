/* lib/voice/redact.ts — takes out what looks like a password, card or Social Security number before notes and files go to the voice assistant. A net, not a promise. */
export const hideSecrets = (t: string) => t
  .replace(/\b(pass ?words?|pass ?codes?|pass ?phrases?|pwd|pin(?: ?(?:code|number))?|cvv|cvc|ssn|social security(?: number)?|api[ _-]?keys?|secret(?: key)?|client secret|recovery (?:codes?|key|phrase)|seed phrase|routing(?: number)?|account (?:number|no\.?|#))\b([ \t]*(?:is\b|[:=#-])[ \t]*|[ \t]*\n[ \t]*)(\S[^\n]*)/gi, '$1: [hidden]')
  .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[hidden]').replace(/\b(?:\d[ -]?){12,18}\d\b/g, '[hidden]');
