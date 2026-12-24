/** Who a fact belongs to. Every store query needs an owner and a namespace. */
export type Scope = { owner: string; namespace: string; session?: string };

export type FactKind = "attribute" | "event" | "relationship" | "preference" | "instruction";
export type FactState = "current" | "replaced" | "forgotten";
export type FactOrigin = "stated" | "extracted";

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
  sourceRef: string | null;
  createdAt: string;
  forgottenAt: string | null;
  forgottenWhy: string | null;
};
