import type { RetrievalCase } from "./types.ts";

export const retrievalCases: RetrievalCase[] = [
  // direct
  {
    id: "direct-01",
    split: "dev",
    category: "direct",
    talks: [
      {
        date: "2026-03-02",
        say: [
          "I started a new job as a marine biologist at the Halden aquarium.",
          "Congratulations! How are the first days?",
          "Great. I look after the octopus tanks.",
        ],
      },
    ],
    query: "What is my profession?",
    expect: ["marine biologist"],
  },
  {
    id: "direct-02",
    split: "dev",
    category: "direct",
    talks: [
      {
        date: "2026-04-11",
        say: [
          "For meals, keep in mind that I'm lactose intolerant.",
          "Noted, I'll avoid milk products.",
        ],
      },
    ],
    query: "Is there any food that disagrees with me?",
    expect: ["lactose|milk|dairy"],
  },
  {
    id: "direct-03",
    split: "dev",
    category: "direct",
    talks: [
      {
        date: "2026-02-19",
        say: [
          "My daughter Mirela turns nine this year and she is crazy about chess.",
          "Lovely, does she play in a club?",
          "Yes, every Thursday.",
        ],
      },
    ],
    query: "What hobby does my daughter have?",
    expect: ["chess"],
  },

  // two-hop: the answer is about something that another fact names
  {
    id: "two-hop-01",
    split: "dev",
    category: "two-hop",
    talks: [
      {
        date: "2026-04-03",
        say: [
          "My sister Leocadia runs a bakery called Crumb and Kettle.",
          "What a nice name.",
          "Crumb and Kettle is closed on Tuesdays, so I visit her then.",
        ],
      },
    ],
    query: "On which day is my sister's shop closed?",
    expect: ["Tuesday"],
  },
  {
    id: "two-hop-02",
    split: "dev",
    category: "two-hop",
    talks: [
      {
        date: "2026-05-16",
        say: [
          "I work on Project Larkspur at the office.",
          "What is it about?",
          "Project Larkspur is a tool that plans bus routes. It is written in Kotlin.",
        ],
      },
    ],
    query: "Which programming language does my work project use?",
    expect: ["Kotlin"],
  },
  {
    id: "two-hop-03",
    split: "dev",
    category: "two-hop",
    talks: [
      {
        date: "2026-02-08",
        say: [
          "My dog is called Biscuit.",
          "Cute! What breed?",
          "A whippet. Biscuit's vet is Dr. Amundsen on Mill Lane.",
        ],
      },
    ],
    query: "Who is the vet of my dog?",
    expect: ["Amundsen"],
  },

  // correction
  {
    id: "correction-01",
    split: "dev",
    category: "correction",
    talks: [
      { date: "2026-02-03", say: ["I live in Jaipur, close to the old market.", "A lively area!"] },
      {
        date: "2026-05-20",
        say: ["Small update: I moved to Pune last week.", "How is the new flat?"],
      },
    ],
    query: "Which city do I live in?",
    expect: ["Pune"],
    mustNot: ["Jaipur"],
  },
  {
    id: "correction-02",
    split: "dev",
    category: "correction",
    talks: [
      { date: "2026-03-01", say: ["My flight to Lisbon is on 14 June.", "Exciting!"] },
      {
        date: "2026-04-18",
        say: [
          "The airline changed my Lisbon flight. It is on 17 June now.",
          "Thanks for telling me.",
        ],
      },
    ],
    query: "When do I fly to Lisbon?",
    expect: ["17 June|June 17|2026-06-17"],
    mustNot: ["14 June", "June 14", "2026-06-14"],
  },
  {
    id: "correction-03",
    split: "dev",
    category: "correction",
    talks: [
      { date: "2026-01-10", say: ["I use Vim for all my coding.", "A classic."] },
      {
        date: "2026-06-02",
        say: ["I don't use Vim any more, I switched to Helix.", "How do you like it?"],
      },
    ],
    query: "Which editor do I use for coding?",
    expect: ["Helix"],
    mustNot: ["Vim"],
  },

  // exact identifiers
  {
    id: "exact-01",
    split: "dev",
    category: "exact",
    talks: [
      {
        date: "2026-05-04",
        say: ["The serial number of my heat pump is QX-7731-B.", "Saved for the next service."],
      },
    ],
    query: "serial number heat pump",
    expect: ["QX-7731-B"],
  },
  {
    id: "exact-02",
    split: "dev",
    category: "exact",
    talks: [
      {
        date: "2026-06-09",
        say: [
          "I follow two tickets at work: NIM-2087 is the login bug, NIM-2078 is the slow report.",
          "Two very similar numbers!",
        ],
      },
    ],
    query: "What is NIM-2078 about?",
    expect: ["slow report|report is slow|slow"],
  },

  // time: what was true before a change
  {
    id: "time-01",
    split: "dev",
    category: "time",
    talks: [
      { date: "2026-01-12", say: ["I work at Bramble Bank as an analyst.", "Interesting field."] },
      {
        date: "2026-06-15",
        say: ["I changed jobs, I'm at Corvid Insurance now.", "Good luck there!"],
      },
    ],
    query: "Where did I work before Corvid Insurance?",
    expect: ["Bramble Bank"],
  },
  {
    id: "time-02",
    split: "dev",
    category: "time",
    talks: [
      { date: "2026-02-20", say: ["My phone is a Nokia, an old one.", "They last forever."] },
      {
        date: "2026-07-07",
        say: ["I finally replaced my phone with a Fairphone.", "A good choice."],
      },
    ],
    query: "What phone did I have earlier?",
    expect: ["Nokia"],
  },

  // nothing: the person never said anything about it
  {
    id: "nothing-01",
    split: "dev",
    category: "nothing",
    talks: [
      {
        date: "2026-05-02",
        say: ["I play the cello in an amateur orchestra.", "Wonderful instrument."],
      },
    ],
    query: "What is my blood type?",
    expect: [],
  },

  // noise: the facts are hidden in a long conversation
  {
    id: "noise-01",
    split: "dev",
    category: "noise",
    noise: 60,
    talks: [
      {
        date: "2026-04-14",
        say: ["By the way, my wedding anniversary is on 3 October.", "I'll remember it."],
      },
    ],
    query: "When is my wedding anniversary?",
    expect: ["3 October|October 3|10-03"],
  },
  {
    id: "noise-02",
    split: "dev",
    category: "noise",
    noise: 70,
    talks: [
      {
        date: "2026-05-22",
        say: [
          "I should mention that I'm colour-blind, red and green look the same to me.",
          "Thanks, I'll describe charts in words.",
        ],
      },
    ],
    query: "Should charts for me avoid certain colours?",
    expect: ["colour-blind|color-blind|colour blind|color blind|colorblind|red"],
  },
];
