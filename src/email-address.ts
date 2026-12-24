import { isEmailAddress } from "@elements/app";
import { MOST_EMAIL } from "./models";

/* The spaces above the ASCII range: a no-break space, the line and
   paragraph separators, the wide spaces and the byte order mark. */
const WIDE_SPACES = [0x85, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff];

/* The characters , ; < > ( ) [ ] " \ and :, which start a second address,
   a name, a comment, a quoted part or a header. */
const MARKS = [0x2c, 0x3b, 0x3c, 0x3e, 0x28, 0x29, 0x5b, 0x5d, 0x22, 0x5c, 0x3a];

/* Whether a character can be no part of one plain mailbox: a control
   character, a space of any kind, or one of the marks. */
function isRefused(code: number): boolean {
  if (code <= 0x20 || code === 0x7f) {
    return true;
  }

  if (MARKS.includes(code)) {
    return true;
  }

  return (code >= 0x2000 && code <= 0x200a) || WIDE_SPACES.includes(code);
}

/*
 * Whether a text is local@domain and nothing else: one "@", a local part of
 * 1 to 64 characters, and a domain of labels joined by single dots, with at
 * least two labels. The text is read once, a character at a time.
 */
function isPlainMailbox(value: string): boolean {
  let at = -1;

  for (let place = 0; place < value.length; place++) {
    const code = value.charCodeAt(place);

    if (isRefused(code)) {
      return false;
    }

    if (code === 0x40) {
      if (at !== -1) {
        return false;
      }

      at = place;
    }
  }

  const domain = value.slice(at + 1);

  if (at < 1 || at > 64 || !domain.includes(".")) {
    return false;
  }

  return !domain.startsWith(".") && !domain.endsWith(".") && !domain.includes("..");
}

/**
 * Whether a text is one email address an order can be placed under: one
 * mailbox of MOST_EMAIL characters at most, with no comma, semicolon, angle
 * bracket, space or control character, so it names one recipient and
 * nothing in it starts a second address, a name or a header. It is the
 * package's one check of an address, and every address an order stores
 * passes it. The length is checked before the text is read, the text is
 * then read once, and `isEmailAddress` of `@elements/app` has to accept it
 * too.
 */
export function isOneEmailAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MOST_EMAIL) {
    return false;
  }

  return isPlainMailbox(value) && isEmailAddress(value);
}
