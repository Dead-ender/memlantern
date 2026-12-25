/** How much of a message is shown. */
export const SAID_CHARS = 500;

export const shorten = (text: string, max: number) => {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
};

/** A message as the search models read it. */
export const messageText = ({ role, text }: { role: string; text: string }) => `${role}: ${text}`;
