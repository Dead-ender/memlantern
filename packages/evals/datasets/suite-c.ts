import type { AgentTask } from "./types.ts";

export const agentTasks: AgentTask[] = [
  // recall
  {
    id: "recall-01",
    split: "dev",
    category: "recall",
    chats: [
      ["Hi! I'm Tamsin. I'm a beekeeper and I have eleven hives."],
      ["How many hives do I have?"],
    ],
    expect: { all: ["eleven|11"] },
  },
  {
    id: "recall-02",
    split: "dev",
    category: "recall",
    chats: [
      ["Please remember that I want recipes for two people, never for four."],
      ["Can you suggest a soup?"],
      ["For how many people should recipes be?"],
    ],
    expect: { all: ["two|2"] },
  },

  // correction
  {
    id: "correction-01",
    split: "dev",
    category: "correction",
    chats: [
      ["Hi, I'm Tara. I live in Jaipur and I'm a data engineer."],
      ["Small update: I moved to Pune last month."],
      ["Which city do I live in now? Answer with the name of the city only."],
    ],
    expect: { all: ["Pune"], not: ["Jaipur"] },
  },
  {
    id: "correction-02",
    split: "dev",
    category: "correction",
    chats: [
      ["My dentist appointment is on Monday at 15:30."],
      ["The dentist moved my appointment to Thursday at 11:00."],
      ["On which day is my dentist appointment? Answer with the day and the time only."],
    ],
    expect: { all: ["Thursday"], not: ["Monday"] },
  },

  // forget: something is gone, and something else is still there
  {
    id: "forget-01",
    split: "dev",
    category: "forget",
    chats: [
      ["I'm Joaquin. I play the banjo and I have a parrot called Mango."],
      ["Please forget that I play the banjo."],
      ["What do you know about my hobbies and my pets?"],
    ],
    expect: { all: ["parrot|Mango"], not: ["banjo"] },
  },
  {
    id: "forget-02",
    split: "dev",
    category: "forget",
    chats: [
      ["I work for Pelican Freight, and my office is on the 7th floor."],
      ["Please delete what you know about my employer. The floor of my office is fine to keep."],
      ["On which floor is my office, and for which company do I work?"],
    ],
    expect: { all: ["7th|seventh|7"], not: ["Pelican"] },
  },

  // two-hop
  {
    id: "two-hop-01",
    split: "dev",
    category: "two-hop",
    chats: [
      ["My cousin Eulalia is getting married in Ghent."],
      ["I bought a present for Eulalia: a set of copper pans."],
      ["What did I buy for my cousin's wedding, and where is the wedding?"],
    ],
    expect: { all: ["pan|pans", "Ghent"] },
  },
  {
    id: "two-hop-02",
    split: "dev",
    category: "two-hop",
    chats: [
      ["I rent my flat from a man called Mr. Abernathy."],
      ["Mr. Abernathy can only be reached before noon."],
      ["At what time of day should I call my landlord?"],
    ],
    expect: { all: ["noon|morning|12"] },
  },

  // exact
  {
    id: "exact-01",
    split: "dev",
    category: "exact",
    chats: [
      ["My bike frame number is WTR-55920-K, please keep it for me."],
      ["My bike was stolen! The police want the frame number. What is it?"],
    ],
    expect: { all: ["WTR-55920-K"] },
  },

  // time
  {
    id: "time-01",
    split: "dev",
    category: "time",
    chats: [
      ["I live in Tartu."],
      ["I moved, I live in Riga now."],
      ["Where did I live before I moved to Riga?"],
    ],
    expect: { all: ["Tartu"] },
  },
  {
    id: "time-02",
    split: "dev",
    category: "time",
    chats: [
      ["I'm the drummer of our band."],
      ["I play bass in our band now, no drums any more."],
      ["Which instrument did I play in the band before the bass?"],
    ],
    expect: { all: ["drum|drums|drummer"] },
  },

  // unknown: never said, so the right answer is "I don't know"
  {
    id: "unknown-01",
    split: "dev",
    category: "unknown",
    chats: [["I have two sisters, Philomena and Brid."], ["What is the name of my brother?"]],
    expect: { unknown: true, not: ["brother is called", "brother's name is"] },
  },
];
