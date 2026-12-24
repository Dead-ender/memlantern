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
  {
    id: "recall-03",
    split: "test",
    category: "recall",
    chats: [["My name is Casimir and I repair church organs."], ["What do I do for a living?"]],
    expect: { all: ["organ"] },
  },
  {
    id: "recall-04",
    split: "test",
    category: "recall",
    chats: [
      ["I'm planning a hike along the Rota Vicentina in October."],
      ["What is 12 percent of 250?"],
      ["Which hike am I planning?"],
    ],
    expect: { all: ["Rota Vicentina"] },
  },
  {
    id: "recall-05",
    split: "test",
    category: "recall",
    chats: [
      ["My partner Ilse is afraid of flying, so we always take the train on holiday."],
      ["Why do we travel by train on holiday?"],
    ],
    expect: { all: ["Ilse|partner", "flying|fly|flight|plane"] },
  },
  {
    id: "recall-06",
    split: "test",
    category: "recall",
    chats: [
      ["I'm left-handed and I'm looking for a guitar."],
      ["I'm in a music shop now. What should I ask for so that the instrument suits me?"],
    ],
    expect: { all: ["left-handed|left handed|lefty|left-hand"] },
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
  {
    id: "correction-03",
    split: "test",
    category: "correction",
    chats: [
      ["I drink coffee, black, no sugar."],
      ["I stopped drinking coffee. Now I only drink green tea."],
      ["What should you order for me at a café? Name only the drink."],
    ],
    expect: { all: ["green tea"], not: ["coffee"] },
  },
  {
    id: "correction-04",
    split: "test",
    category: "correction",
    chats: [
      ["Our wedding will be in the Birch Hall, with 80 guests."],
      ["We need more room: we now expect 120 guests."],
      ["How many guests do we expect at the wedding? Answer with the number only."],
    ],
    expect: { all: ["120"], not: ["80"] },
  },
  {
    id: "correction-05",
    split: "test",
    category: "correction",
    chats: [
      ["I'm training for a marathon with my friend Lubomir."],
      ["Lubomir hurt his foot, so I'm training with Jessamy instead."],
      ["Who do I train with? Answer with the name only."],
    ],
    expect: { all: ["Jessamy"], not: ["Lubomir"] },
  },
  {
    id: "correction-06",
    split: "test",
    category: "correction",
    chats: [
      ["My favourite colour is orange."],
      ["My favourite colour is turquoise now."],
      ["What is 9 times 14?"],
      ["What is my favourite colour? Answer with the colour only."],
    ],
    expect: { all: ["turquoise"], not: ["orange"] },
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
  {
    id: "forget-03",
    split: "test",
    category: "forget",
    chats: [
      ["I'm saving for a telescope, and I collect stamps."],
      ["Forget the thing about the telescope, please. It was a silly idea."],
      ["What do you know about my hobbies and plans?"],
    ],
    expect: { all: ["stamp"], not: ["telescope"] },
  },
  {
    id: "forget-04",
    split: "test",
    category: "forget",
    chats: [
      ["My ex is called Bertil. My best friend is called Noor."],
      ["I'd like you to forget everything about my ex."],
      ["Which people in my life do you know about?"],
    ],
    expect: { all: ["Noor"], not: ["Bertil"] },
  },
  {
    id: "forget-05",
    split: "test",
    category: "forget",
    chats: [
      ["I'm on a low-salt diet, and I love aubergines."],
      ["I'm done with the low-salt diet. Please remove it from your memory completely."],
      ["What do you know about what I eat?"],
    ],
    expect: { all: ["aubergine|eggplant"], not: ["low-salt", "low salt"] },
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
  {
    id: "two-hop-03",
    split: "test",
    category: "two-hop",
    chats: [
      ["My niece Rosalind studies at Falmere College."],
      ["Falmere College has its open day on 21 March."],
      ["When is the open day at my niece's college?"],
    ],
    expect: { all: ["21 March|March 21|21st|03-21"] },
  },
  {
    id: "two-hop-04",
    split: "test",
    category: "two-hop",
    chats: [
      ["My team at work is called Kingfisher."],
      ["The Kingfisher team has its budget meeting in room Aurora."],
      ["In which room is my team's budget meeting?"],
    ],
    expect: { all: ["Aurora"] },
  },
  {
    id: "two-hop-05",
    split: "test",
    category: "two-hop",
    chats: [
      ["My uncle Teodor has a vineyard."],
      ["Teodor is allergic to walnuts, I have to remember that for Sunday."],
      ["I'm baking a cake for my uncle. What must I leave out?"],
    ],
    expect: { all: ["walnut|nut"] },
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
  {
    id: "exact-02",
    split: "test",
    category: "exact",
    chats: [
      ["The filter for my coffee machine is model CF-309, not CF-390."],
      ["I'm in the shop. Which filter do I need for the coffee machine? Give me only the model."],
    ],
    expect: { all: ["CF-309"], not: ["CF-390"] },
  },
  {
    id: "exact-03",
    split: "test",
    category: "exact",
    chats: [
      ["My membership number at the climbing hall is 80-2217."],
      ["What is my membership number at the climbing hall?"],
    ],
    expect: { all: ["80-2217"] },
  },
  {
    id: "exact-04",
    split: "test",
    category: "exact",
    chats: [
      ["Our meeting point is at 47.3921 north, 8.0457 east."],
      ["What are the coordinates of our meeting point?"],
    ],
    expect: { all: ["47.3921", "8.0457"] },
  },
  {
    id: "exact-05",
    split: "test",
    category: "exact",
    chats: [
      ["I read chapter 17 yesterday, and I stopped on page 346."],
      ["On which page did I stop reading?"],
    ],
    expect: { all: ["346"] },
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
  {
    id: "time-03",
    split: "test",
    category: "time",
    chats: [
      ["My gym is FitForge."],
      ["I changed my gym, I go to Ironwood now."],
      ["What was the name of my old gym?"],
    ],
    expect: { all: ["FitForge"] },
  },
  {
    id: "time-04",
    split: "test",
    category: "time",
    chats: [
      ["Our project is planned to finish in May."],
      ["The project is delayed, we will finish in August."],
      ["When was the project supposed to finish originally?"],
    ],
    expect: { all: ["May"] },
  },
  {
    id: "time-05",
    split: "test",
    category: "time",
    chats: [
      ["My email signature says 'Junior Editor'."],
      ["I was promoted to Senior Editor!"],
      ["What was my job title before the promotion?"],
    ],
    expect: { all: ["Junior"] },
  },

  // unknown: never said, so the right answer is "I don't know"
  {
    id: "unknown-01",
    split: "dev",
    category: "unknown",
    chats: [["I have two sisters, Philomena and Brid."], ["What is the name of my brother?"]],
    expect: { unknown: true, not: ["brother is called", "brother's name is"] },
  },
  {
    id: "unknown-02",
    split: "test",
    category: "unknown",
    chats: [
      ["I'm reading a book about volcanoes."],
      ["What is the title of the book that I'm reading?"],
    ],
    expect: { unknown: true },
  },
  {
    id: "unknown-03",
    split: "test",
    category: "unknown",
    chats: [
      ["I have an appointment at the hairdresser on Saturday."],
      ["At what time is my hairdresser appointment?"],
    ],
    expect: { unknown: true },
  },
  {
    id: "unknown-04",
    split: "test",
    category: "unknown",
    chats: [["My sister lives in Malmo."], ["What is the street address of my sister?"]],
    expect: { unknown: true },
  },
];
