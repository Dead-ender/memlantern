const QUESTION =
  /^(?:am|and|are|but|can|could|did|do|does|had|has|have|how|if|is|may|might|must|shall|should|so|that|was|were|what|when|where|which|who|whom|whose|why|will|would)$/i;

/**
 * The question with "I" and "my" as "user" and "user's". Facts about the user are stored as "user: ...",
 * so "Which city do I live in?" would otherwise find the city of anyone as easily. English only: other words stay.
 */
export function aboutTheUser(query: string): string {
  return query
    .replace(
      /(?<![\p{L}\p{N}_.'’-])I(?:(['’])(m|ve|d|ll))?(?![\p{L}\p{N}_'’-]|\.\p{L})/gu,
      (all, _quote, short, at: number) => {
        // "World War I" and "Phase I" are not about the user.
        const before = /(\p{L}[\p{L}'’]*)\s+$/u.exec(query.slice(0, at))?.[1];
        if (!short && before && /^\p{Lu}/u.test(before) && !QUESTION.test(before)) return all;
        return `user${short === "m" ? " is" : short === "ve" ? " has" : ""}`;
      },
    )
    .replace(/(?<![\p{L}\p{N}_-])(?:my|mine)(?![\p{L}\p{N}_-])/giu, "user's")
    .replace(/(?<![\p{L}\p{N}_-])(?:me|myself)(?![\p{L}\p{N}_-])/giu, "user");
}
