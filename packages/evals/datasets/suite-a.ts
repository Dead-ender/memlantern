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
  {
    id: "direct-04",
    split: "test",
    category: "direct",
    talks: [
      {
        date: "2026-05-07",
        say: [
          "I'm restoring a 1974 sailing boat in my spare time.",
          "What a project! What is left to do?",
          "The mast and all of the varnish.",
        ],
      },
    ],
    query: "What do I work on in my free time?",
    expect: ["boat"],
  },
  {
    id: "direct-05",
    split: "test",
    category: "direct",
    talks: [
      {
        date: "2026-01-23",
        say: [
          "I grew up in Tromsdal, in the far north, so cold weather doesn't bother me.",
          "That explains a lot!",
        ],
      },
    ],
    query: "Where did I spend my childhood?",
    expect: ["Tromsdal"],
  },
  {
    id: "direct-06",
    split: "test",
    category: "direct",
    talks: [
      {
        date: "2026-06-14",
        say: ["Please always give me temperatures in Celsius.", "Sure, Celsius from now on."],
      },
    ],
    query: "Which temperature unit do I prefer?",
    expect: ["Celsius"],
  },
  {
    id: "direct-07",
    split: "test",
    category: "direct",
    talks: [
      {
        date: "2026-03-30",
        say: [
          "My neighbour Osvaldo waters my plants when I travel.",
          "Good to have someone you trust.",
          "He has a spare key too.",
        ],
      },
    ],
    query: "Who takes care of my plants while I'm away?",
    expect: ["Osvaldo"],
  },
  {
    id: "direct-08",
    split: "test",
    category: "direct",
    talks: [
      {
        date: "2026-07-05",
        say: [
          "I'm learning Portuguese because we want to spend a year in Coimbra.",
          "Boa sorte! How far along are you?",
          "I can order coffee without panicking.",
        ],
      },
    ],
    query: "Which language am I studying?",
    expect: ["Portuguese"],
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
  {
    id: "two-hop-04",
    split: "test",
    category: "two-hop",
    talks: [
      {
        date: "2026-03-12",
        say: [
          "My manager is Philippa Strand.",
          "Good to know.",
          "Philippa Strand is on leave until the end of April, by the way.",
        ],
      },
    ],
    query: "Until when is my boss away?",
    expect: ["April|04-30"],
  },
  {
    id: "two-hop-05",
    split: "test",
    category: "two-hop",
    talks: [
      {
        date: "2026-06-21",
        say: [
          "My book club meets at the Copper Heron.",
          "Is that a café?",
          "Yes, the Copper Heron is in the old railway station.",
        ],
      },
    ],
    query: "In which building does my book club meet?",
    expect: ["railway station|train station"],
  },
  {
    id: "two-hop-06",
    split: "test",
    category: "two-hop",
    talks: [
      {
        date: "2026-01-15",
        say: [
          "My brother Anselm plays in a band called The Paper Tigers of Ghent.",
          "What kind of music?",
          "The Paper Tigers of Ghent play ska.",
        ],
      },
    ],
    query: "What style of music does my brother's band play?",
    expect: ["ska"],
  },
  {
    id: "two-hop-07",
    split: "test",
    category: "two-hop",
    talks: [
      {
        date: "2026-05-28",
        say: [
          "I drive a small van that I call Matilda.",
          "Ha! Is it reliable?",
          "Mostly. Matilda runs on diesel and needs a new clutch.",
        ],
      },
    ],
    query: "What fuel does my van need?",
    expect: ["diesel"],
  },
  {
    id: "two-hop-08",
    split: "test",
    category: "two-hop",
    talks: [
      {
        date: "2026-07-09",
        say: [
          "Our son Ravindra goes to Oakmere School.",
          "How does he like it?",
          "A lot. Oakmere School starts at 8:15, which is hard for all of us.",
        ],
      },
    ],
    query: "What time does my son's school start?",
    expect: ["8:15"],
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
  {
    id: "correction-04",
    split: "test",
    category: "correction",
    talks: [
      {
        date: "2026-02-14",
        say: ["I'm vegetarian, so please only suggest meals without meat.", "Of course."],
      },
      {
        date: "2026-07-01",
        say: ["I'm fully vegan now, so no eggs or cheese either.", "Understood."],
      },
    ],
    query: "What diet do I follow?",
    expect: ["vegan"],
    mustNot: ["vegetarian"],
  },
  {
    id: "correction-05",
    split: "test",
    category: "correction",
    talks: [
      { date: "2026-03-22", say: ["I work as a teacher at a primary school.", "Rewarding work!"] },
      {
        date: "2026-08-11",
        say: ["I left teaching. Since Monday I'm a translator.", "What a change!"],
      },
    ],
    query: "What is my job?",
    expect: ["translator"],
    mustNot: ["teacher"],
  },
  {
    id: "correction-06",
    split: "test",
    category: "correction",
    talks: [
      { date: "2026-04-02", say: ["Our weekly team meeting is on Wednesday at 10.", "Got it."] },
      {
        date: "2026-05-06",
        say: ["The weekly team meeting moved to Friday at 9.", "I'll remember that."],
      },
    ],
    query: "When is the weekly team meeting?",
    expect: ["Friday"],
    mustNot: ["Wednesday"],
  },
  {
    id: "correction-07",
    split: "test",
    category: "correction",
    talks: [
      { date: "2026-01-29", say: ["My car is a grey Skoda.", "Practical."] },
      { date: "2026-06-30", say: ["I sold the Skoda and bought a Renault.", "Enjoy it!"] },
    ],
    query: "What car do I have?",
    expect: ["Renault"],
    mustNot: ["Skoda"],
  },
  {
    id: "correction-08",
    split: "test",
    category: "correction",
    talks: [
      {
        date: "2026-02-25",
        say: [
          "Sorry, I said my cat is called Pepper. That's wrong, that was my old cat.",
          "No problem. What is your cat called?",
          "My cat is called Saffron.",
        ],
      },
      {
        date: "2026-03-09",
        say: ["We renamed the cat, she only listens to Ginger.", "Ginger it is."],
      },
    ],
    query: "What is the name of my cat?",
    expect: ["Ginger"],
    mustNot: ["Saffron"],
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
  {
    id: "exact-03",
    split: "test",
    category: "exact",
    talks: [
      {
        date: "2026-03-17",
        say: [
          "My library card number is 4409-118.",
          "Okay.",
          "And my locker at the gym is number 212.",
        ],
      },
    ],
    query: "What is the number of my gym locker?",
    expect: ["212"],
  },
  {
    id: "exact-04",
    split: "test",
    category: "exact",
    talks: [
      {
        date: "2026-07-20",
        say: ["The bookshelf I want to order is article VK-88-Oak.", "Nice choice."],
      },
    ],
    query: "Which article number has the bookshelf I want?",
    expect: ["VK-88-Oak"],
  },
  {
    id: "exact-05",
    split: "test",
    category: "exact",
    talks: [
      {
        date: "2026-01-31",
        say: [
          "Our server rack is in room D-417, the printers are in room D-471.",
          "Easy to mix up.",
        ],
      },
    ],
    query: "What is in room D-471?",
    expect: ["printer"],
  },
  {
    id: "exact-06",
    split: "test",
    category: "exact",
    talks: [
      {
        date: "2026-04-27",
        say: [
          "My bus to work is line 64X.",
          "Does it run on weekends?",
          "No, on weekends I take line 9.",
        ],
      },
    ],
    query: "Which bus line do I take to work?",
    expect: ["64X"],
  },
  {
    id: "exact-07",
    split: "test",
    category: "exact",
    talks: [
      {
        date: "2026-05-13",
        say: [
          "We deploy with version 3.18.2 of the Fennel library, newer ones break the login.",
          "Good to pin it.",
        ],
      },
    ],
    query: "Which version of the Fennel library do we use?",
    expect: ["3.18.2"],
  },
  {
    id: "exact-08",
    split: "test",
    category: "exact",
    talks: [
      {
        date: "2026-06-25",
        say: [
          "The paint in the hallway is colour RAL 6021.",
          "A soft green.",
          "The kitchen is RAL 1013.",
        ],
      },
    ],
    query: "What is the paint colour code in the hallway?",
    expect: ["6021"],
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
  {
    id: "time-03",
    split: "test",
    category: "time",
    talks: [
      { date: "2026-03-05", say: ["I live in Aveiro, right by the canal.", "Beautiful."] },
      { date: "2026-08-19", say: ["I moved to Braga.", "How was the move?"] },
    ],
    query: "Where did I live before I moved to Braga?",
    expect: ["Aveiro"],
  },
  {
    id: "time-04",
    split: "test",
    category: "time",
    talks: [
      {
        date: "2026-01-08",
        say: ["My running goal for this year is a half marathon.", "Ambitious!"],
      },
      {
        date: "2026-05-30",
        say: [
          "I changed my running goal: only 10 kilometres this year, because of my knee.",
          "Sensible.",
        ],
      },
    ],
    query: "What was my original running goal?",
    expect: ["half marathon"],
  },
  {
    id: "time-05",
    split: "test",
    category: "time",
    talks: [
      { date: "2026-02-11", say: ["Our landlord is Mr. Okonjo.", "Noted."] },
      {
        date: "2026-06-18",
        say: ["The house was sold. Our landlord is Ms. Varga now.", "I'll keep that in mind."],
      },
    ],
    query: "Who was our previous landlord?",
    expect: ["Okonjo"],
  },
  {
    id: "time-06",
    split: "test",
    category: "time",
    talks: [
      { date: "2026-04-09", say: ["I pay 740 euros rent.", "That's not much for the area."] },
      { date: "2026-07-31", say: ["My rent went up to 815 euros.", "Ouch."] },
    ],
    query: "How much rent did I pay before the increase?",
    expect: ["740"],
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
  {
    id: "nothing-02",
    split: "test",
    category: "nothing",
    talks: [
      {
        date: "2026-03-26",
        say: ["I collect old postcards from seaside towns.", "What a charming hobby."],
      },
    ],
    query: "Which bank do I use?",
    expect: [],
  },
  {
    id: "nothing-03",
    split: "test",
    category: "nothing",
    talks: [
      { date: "2026-06-11", say: ["My favourite season is autumn.", "The colours are great."] },
    ],
    query: "How many siblings do I have?",
    expect: [],
  },
  {
    id: "nothing-04",
    split: "test",
    category: "nothing",
    talks: [
      {
        date: "2026-07-15",
        say: ["I'm building a bird house with my nephew.", "He will love that."],
      },
    ],
    query: "What is my shoe size?",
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
  {
    id: "noise-03",
    split: "test",
    category: "noise",
    noise: 64,
    talks: [
      { date: "2026-02-27", say: ["Oh, and my accountant is called Henrike Dahl.", "Okay."] },
    ],
    query: "Who does my taxes?",
    expect: ["Henrike|Dahl"],
  },
  {
    id: "noise-04",
    split: "test",
    category: "noise",
    noise: 66,
    talks: [
      {
        date: "2026-06-06",
        say: ["Before I forget: I'm allergic to penicillin.", "Important, noted."],
      },
    ],
    query: "Which medicine must I not take?",
    expect: ["penicillin"],
  },
  {
    id: "noise-05",
    split: "test",
    category: "noise",
    noise: 72,
    talks: [
      {
        date: "2026-03-19",
        say: ["I'm writing a crime novel set in Trieste.", "Sounds gripping!"],
      },
    ],
    query: "Where does the story of my book take place?",
    expect: ["Trieste"],
  },
  {
    id: "noise-06",
    split: "test",
    category: "noise",
    noise: 80,
    talks: [
      { date: "2026-07-27", say: ["My parents are coming to visit on 12 September.", "How nice."] },
    ],
    query: "When do my parents visit me?",
    expect: ["12 September|September 12|09-12"],
  },
];
