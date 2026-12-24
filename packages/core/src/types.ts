/** Who a fact belongs to. Every store query needs an owner and a namespace. */
export type Scope = { owner: string; namespace: string; session?: string };

export type FactKind = "attribute" | "event" | "relationship" | "preference" | "instruction";
export type FactState = "current" | "replaced" | "forgotten";
export type FactOrigin = "stated" | "extracted";

/** A message from an ingested conversation. */
export type Message = {
  id: string;
  session: string | null;
  role: string;
  text: string;
  at: string;
};

export type Fact = {
  id: string;
  owner: string;
  namespace: string;
  session: string | null;
  subject: string;
  body: string;
  kind: FactKind;
  state: FactState;
  replaces: string | null;
  origin: FactOrigin;
  createdAt: string;
  forgottenAt: string | null;
  forgottenWhy: string | null;
};
