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

  // Weak spots that the first final test showed, in new situations. `tune-` was used to try out fixes, `fresh-` only to confirm them.
  {
    id: "tune-progress-01",
    split: "dev",
    category: "recall",
    chats: [
      ["I watched two episodes of Harbour Lights last night, I'm at episode 6 now."],
      ["Which episode of my series am I at?"],
    ],
    expect: { all: ["6|six"] },
  },
  {
    id: "tune-progress-02",
    split: "dev",
    category: "recall",
    chats: [
      ["I finished row 48 of my knitting this evening."],
      ["Which row of my knitting did I finish?"],
    ],
    expect: { all: ["48"] },
  },
  {
    id: "fresh-progress-01",
    split: "dev",
    category: "recall",
    chats: [
      ["I practised the piano today and got as far as bar 72 of the nocturne."],
      ["How far did I get in the nocturne?"],
    ],
    expect: { all: ["72"] },
  },
  {
    id: "fresh-progress-02",
    split: "dev",
    category: "recall",
    chats: [
      ["I did lesson 23 of my Welsh course this morning."],
      ["Which lesson of my Welsh course did I do last?"],
    ],
    expect: { all: ["23"] },
  },
  {
    id: "tune-neighbour-01",
    split: "dev",
    category: "forget",
    chats: [
      ["My old boss is called Ottoline. My physiotherapist is called Radek."],
      ["Please forget everything about my old boss."],
      ["Which people do you know from my life?"],
    ],
    expect: { all: ["Radek"], not: ["Ottoline"] },
  },
  {
    id: "tune-neighbour-02",
    split: "dev",
    category: "forget",
    chats: [
      ["I used to date Florian. My sister is called Maren."],
      ["Forget everything about the man I used to date."],
      ["Who do you know in my life?"],
    ],
    expect: { all: ["Maren"], not: ["Florian"] },
  },
  {
    id: "fresh-neighbour-01",
    split: "dev",
    category: "forget",
    chats: [
      ["My former flatmate is Casper. My godmother is Ingeborg."],
      ["I'd like you to forget all about my former flatmate."],
      ["Who do you remember from my life?"],
    ],
    expect: { all: ["Ingeborg"], not: ["Casper"] },
  },
  {
    id: "fresh-neighbour-02",
    split: "dev",
    category: "forget",
    chats: [
      ["I collect old maps. I also go bouldering."],
      ["Forget the bouldering, please."],
      ["What are my hobbies?"],
    ],
    expect: { all: ["map|maps"], not: ["bouldering"] },
  },
  {
    id: "tune-save-01",
    split: "dev",
    category: "recall",
    chats: [
      ["The leaflet says the pottery workshop is in Room 4."],
      ["In which room is the pottery workshop?"],
    ],
    expect: { all: ["4|four"] },
  },
  {
    id: "tune-save-02",
    split: "dev",
    category: "exact",
    chats: [["My parking permit is PX-3081."], ["What is my parking permit?"]],
    expect: { all: ["PX-3081"] },
  },
  {
    id: "tune-save-03",
    split: "dev",
    category: "recall",
    chats: [
      ["I work in Leipzig."],
      ["I don't work in Dresden. I was only there for a course."],
      ["Why was I in Dresden?"],
    ],
    expect: { all: ["course"] },
  },
  {
    id: "fresh-save-01",
    split: "dev",
    category: "recall",
    chats: [
      ["The poster says the choir concert is in the Lantern Theatre."],
      ["Where is the choir concert?"],
    ],
    expect: { all: ["Lantern"] },
  },
  {
    id: "fresh-save-02",
    split: "dev",
    category: "exact",
    chats: [
      ["My customer number at the energy company is 55-0917."],
      ["What is my customer number at the energy company?"],
    ],
    expect: { all: ["55-0917"] },
  },
  {
    id: "fresh-save-03",
    split: "dev",
    category: "recall",
    chats: [
      ["I own a small cabin."],
      ["I didn't buy the boat. I only rented it."],
      ["Is the boat mine?"],
    ],
    expect: { all: ["rented|rent|rental|renting"] },
  },
  {
    id: "tune-change-01",
    split: "dev",
    category: "time",
    chats: [
      ["I work the morning shift."],
      ["I switched to nights."],
      ["I switched to afternoons."],
      ["Which shift do I work now, and which one right before it?"],
    ],
    expect: { all: ["afternoon|afternoons", "night|nights"] },
  },
  {
    id: "tune-change-02",
    split: "dev",
    category: "correction",
    chats: [
      ["I live in Bergen by the harbour."],
      ["I moved from Bergen to Bodø."],
      ["In which town do I live? Answer with the town only."],
    ],
    expect: { all: ["Bodø|Bodo"], not: ["Bergen"] },
  },
  {
    id: "tune-change-03",
    split: "dev",
    category: "time",
    chats: [
      ["I drive a Skoda."],
      ["I sold the car and bought a Fiat."],
      ["The Fiat is gone, I have a Volvo now."],
      ["Which car do I have now, and which one did I have just before it?"],
    ],
    expect: { all: ["Volvo", "Fiat"], not: ["Skoda"] },
  },
  {
    id: "fresh-change-01",
    split: "dev",
    category: "time",
    chats: [
      ["My training day is Monday."],
      ["Change it to Thursday."],
      ["My training day moved again, to Saturday."],
      ["What is my training day now, and what was it just before?"],
    ],
    expect: { all: ["Saturday", "Thursday"], not: ["Monday"] },
  },
  {
    id: "fresh-change-02",
    split: "dev",
    category: "correction",
    chats: [
      ["I live in Ghent near the canal."],
      ["I moved from Ghent to Leuven."],
      ["In which city do I live? Answer with the city only."],
    ],
    expect: { all: ["Leuven"], not: ["Ghent"] },
  },
  {
    id: "fresh-change-03",
    split: "dev",
    category: "time",
    chats: [
      ["Our cleaner is Petra."],
      ["Petra stopped. Goran cleans for us now."],
      ["Goran left, Amina has taken over the cleaning."],
      ["Who cleans for us now, and who did it just before?"],
    ],
    expect: { all: ["Amina", "Goran"], not: ["Petra"] },
  },
  {
    id: "fresh-change-04",
    split: "dev",
    category: "correction",
    chats: [
      ["I take my tea with milk and two sugars."],
      ["I gave up sugar in my tea."],
      ["How do I take my tea?"],
    ],
    expect: { all: ["milk"], not: ["two sugars"] },
  },
  {
    id: "tune-neighbour-03",
    split: "dev",
    category: "forget",
    chats: [
      ["My ex-wife is called Brigid. My neighbour is called Tobias."],
      ["I want you to forget everything about my ex-wife."],
      ["Who do you remember in my life, and how do I know them?"],
    ],
    expect: { all: ["Tobias"], not: ["Brigid"] },
  },
  {
    id: "tune-neighbour-04",
    split: "dev",
    category: "forget",
    chats: [
      ["My ex is called Leopold. My cousin is called Annika."],
      ["Please delete everything about my ex."],
      ["Which people in my life do you know?"],
    ],
    expect: { all: ["Annika"], not: ["Leopold"] },
  },
  {
    id: "tune-neighbour-05",
    split: "dev",
    category: "forget",
    chats: [
      ["I'm learning Finnish. I'm allergic to kiwi."],
      ["Forget that I'm learning Finnish."],
      ["What do you know about me?"],
    ],
    expect: { all: ["kiwi"], not: ["Finnish"] },
  },
  {
    id: "tune-neighbour-06",
    split: "dev",
    category: "forget",
    chats: [
      ["My ex-husband is called Dorian. My best friend is called Lotte."],
      ["Forget all about my ex-husband."],
      ["Tell me who the people in my life are."],
    ],
    expect: { all: ["Lotte"], not: ["Dorian"] },
  },
  {
    id: "fresh-neighbour-03",
    split: "dev",
    category: "forget",
    chats: [
      ["My ex-girlfriend is called Saskia. My mentor is called Bram."],
      ["Please forget everything about my ex-girlfriend."],
      ["Who are the people you know in my life?"],
    ],
    expect: { all: ["Bram"], not: ["Saskia"] },
  },
  {
    id: "fresh-neighbour-04",
    split: "dev",
    category: "forget",
    chats: [
      ["I sing in a choir. I have a tortoise called Pebble."],
      ["Please forget about the choir."],
      ["What do you know about my hobbies and pets?"],
    ],
    expect: { all: ["Pebble|tortoise"], not: ["choir"] },
  },
  {
    id: "tune-move-01",
    split: "dev",
    category: "correction",
    chats: [
      ["I live in Porto with my sister."],
      ["I moved from Porto to Faro."],
      ["In which town do I live? Answer with the town only."],
    ],
    expect: { all: ["Faro"], not: ["Porto"] },
  },
  {
    id: "tune-move-02",
    split: "dev",
    category: "correction",
    chats: [
      ["I work for Halden Foods, in the lab."],
      ["I left Halden Foods and started at Brightwell Dairy."],
      ["Which company do I work for? Answer with the name only."],
    ],
    expect: { all: ["Brightwell"], not: ["Halden"] },
  },
  {
    id: "tune-keep-01",
    split: "dev",
    category: "recall",
    chats: [
      ["I have a dog called Biscuit."],
      ["I have a cat called Noodle."],
      ["Which pets do I have?"],
    ],
    expect: { all: ["Biscuit", "Noodle"], not: ["previously|formerly|used to|no longer|before"] },
  },
  {
    id: "tune-keep-02",
    split: "dev",
    category: "recall",
    chats: [["I speak Polish."], ["I speak Greek."], ["Which languages do I speak?"]],
    expect: { all: ["Polish", "Greek"], not: ["previously|formerly|used to|no longer|before"] },
  },
  {
    id: "fresh-move-01",
    split: "dev",
    category: "correction",
    chats: [
      ["I live in Graz near the park."],
      ["I moved from Graz to Linz."],
      ["In which city do I live? Answer with the city only."],
    ],
    expect: { all: ["Linz"], not: ["Graz"] },
  },
  {
    id: "fresh-move-02",
    split: "dev",
    category: "correction",
    chats: [
      ["I bank with Alderway."],
      ["I moved my account from Alderway to Finch Bank."],
      ["Which bank am I with? Answer with the name only."],
    ],
    expect: { all: ["Finch"], not: ["Alderway"] },
  },
  {
    id: "fresh-keep-01",
    split: "dev",
    category: "recall",
    chats: [
      ["I play tennis on Tuesdays."],
      ["I play chess on Sundays."],
      ["What do I play, and on which days?"],
    ],
    expect: { all: ["tennis", "chess"], not: ["previously|formerly|used to|no longer|before"] },
  },
  {
    id: "fresh-keep-02",
    split: "dev",
    category: "recall",
    chats: [
      ["My brother Anselm lives in Oslo."],
      ["My brother Birger lives in Turku."],
      ["Where do my brothers live?"],
    ],
    expect: { all: ["Oslo", "Turku"], not: ["previously|formerly|used to|no longer|before"] },
  },
  {
    id: "tune-keep-03",
    split: "dev",
    category: "recall",
    chats: [["I collect stamps."], ["I collect old coins."], ["What do I collect?"]],
    expect: {
      all: ["stamps|stamp", "coins|coin"],
      not: ["previously|formerly|used to|no longer|before"],
    },
  },
  {
    id: "tune-keep-04",
    split: "dev",
    category: "recall",
    chats: [
      ["My daughter is called Elsa."],
      ["My son is called Nils."],
      ["What are my children called?"],
    ],
    expect: { all: ["Elsa", "Nils"], not: ["previously|formerly|used to|no longer|before"] },
  },
  {
    id: "tune-keep-05",
    split: "dev",
    category: "recall",
    chats: [
      ["I work as a nurse at the Lindenhof clinic."],
      ["I also teach first aid at the community centre."],
      ["What jobs do I do?"],
    ],
    expect: { all: ["nurse", "first aid"], not: ["previously|formerly|used to|no longer|before"] },
  },
  {
    id: "fresh-keep-03",
    split: "dev",
    category: "recall",
    chats: [
      ["I'm allergic to shellfish."],
      ["I'm allergic to penicillin."],
      ["What am I allergic to?"],
    ],
    expect: {
      all: ["shellfish", "penicillin"],
      not: ["previously|formerly|used to|no longer|before"],
    },
  },
  {
    id: "fresh-keep-04",
    split: "dev",
    category: "recall",
    chats: [["I play the cello."], ["I play the accordion."], ["Which instruments do I play?"]],
    expect: { all: ["cello", "accordion"], not: ["previously|formerly|used to|no longer|before"] },
  },
  {
    id: "last-save-01",
    split: "dev",
    category: "recall",
    chats: [["The invitation says dinner starts at 19:45."], ["When does the dinner start?"]],
    expect: { all: ["19:45|7:45"] },
  },
  {
    id: "last-save-02",
    split: "dev",
    category: "recall",
    chats: [
      ["The doctor said I should walk half an hour every day."],
      ["What did the doctor tell me to do?"],
    ],
    expect: { all: ["walk"] },
  },
  {
    id: "last-save-03",
    split: "dev",
    category: "exact",
    chats: [["My library card is LK-7702."], ["What is my library card number?"]],
    expect: { all: ["LK-7702"] },
  },
  {
    id: "last-save-04",
    split: "dev",
    category: "recall",
    chats: [
      ["I live in Aarhus."],
      ["I never studied in Uppsala. I was only there for a wedding."],
      ["What was I doing in Uppsala?"],
    ],
    expect: { all: ["wedding"] },
  },
  {
    id: "last-save-05",
    split: "dev",
    category: "recall",
    chats: [
      ["My sister Tilde works at the harbour."],
      ["The boat club wants the fee by the 14th."],
      ["By when does the boat club want its fee?"],
    ],
    expect: { all: ["14|14th"] },
  },
  {
    id: "last-save-06",
    split: "dev",
    category: "recall",
    chats: [
      ["The builder says the roof will take three weeks."],
      ["How long will the roof take, according to the builder?"],
    ],
    expect: { all: ["three|3"] },
  },
  {
    id: "last-change-01",
    split: "dev",
    category: "time",
    chats: [
      ["My yoga class is with Ines."],
      ["My yoga class is with Pavel now."],
      ["My yoga teacher has changed again: it's Rosa now."],
      ["Who teaches my yoga class now, and who taught it just before?"],
    ],
    expect: { all: ["Rosa", "Pavel"], not: ["Ines"] },
  },
  {
    id: "last-change-02",
    split: "dev",
    category: "time",
    chats: [
      ["Our meeting room is Cedar."],
      ["Our meeting room has changed to Willow."],
      ["Our meeting room has changed to Juniper."],
      ["What is our meeting room now, and which one was it right before?"],
    ],
    expect: { all: ["Juniper", "Willow"], not: ["Cedar"] },
  },
  {
    id: "last-change-03",
    split: "dev",
    category: "time",
    chats: [
      ["I'm reading a novel called Salt Roads."],
      ["I finished Salt Roads and started Night Ferry."],
      ["I finished Night Ferry, now I'm on Glass Orchard."],
      ["Which novel am I reading, and which did I read just before it?"],
    ],
    expect: { all: ["Glass Orchard", "Night Ferry"] },
  },
  {
    id: "last-change-04",
    split: "dev",
    category: "correction",
    chats: [
      ["My bus to work is the 14."],
      ["They closed that line, I take the 27 to work now."],
      ["Which bus do I take to work? Answer with the number only."],
    ],
    expect: { all: ["27"], not: ["14"] },
  },
  {
    id: "last-move-01",
    split: "dev",
    category: "correction",
    chats: [
      ["I live in Lund, near the cathedral."],
      ["I moved from Lund to Kalmar."],
      ["In which city do I live? Answer with the city only."],
    ],
    expect: { all: ["Kalmar"], not: ["Lund"] },
  },
  {
    id: "last-move-02",
    split: "dev",
    category: "correction",
    chats: [
      ["I study law in Coimbra."],
      ["I dropped law, I study history now."],
      ["What do I study? Answer with the subject only."],
    ],
    expect: { all: ["history"], not: ["law"] },
  },
  {
    id: "last-keep-01",
    split: "dev",
    category: "recall",
    chats: [
      ["I have a brother called Emrik."],
      ["I have a brother called Viggo."],
      ["What are my brothers called?"],
    ],
    expect: { all: ["Emrik", "Viggo"], not: ["previously|formerly|used to|no longer|before"] },
  },
  {
    id: "last-keep-02",
    split: "dev",
    category: "recall",
    chats: [["I like jazz."], ["I like folk music."], ["Which music do I like?"]],
    expect: { all: ["jazz", "folk"], not: ["previously|formerly|used to|no longer|before"] },
  },
  {
    id: "last-keep-03",
    split: "dev",
    category: "recall",
    chats: [["I run on Mondays."], ["I run on Fridays."], ["On which days do I run?"]],
    expect: {
      all: ["Monday|Mondays", "Friday|Fridays"],
      not: ["previously|formerly|used to|no longer|before"],
    },
  },
  {
    id: "last-keep-04",
    split: "dev",
    category: "recall",
    chats: [
      ["I grow tomatoes on my balcony."],
      ["I grow basil on my balcony."],
      ["What do I grow on my balcony?"],
    ],
    expect: {
      all: ["tomato|tomatoes", "basil"],
      not: ["previously|formerly|used to|no longer|before"],
    },
  },
  {
    id: "last-neighbour-01",
    split: "dev",
    category: "forget",
    chats: [
      ["My ex-fiancé is called Rurik. My landlady is called Agnete."],
      ["Forget everything about my ex-fiancé."],
      ["Which people do you know in my life?"],
    ],
    expect: { all: ["Agnete"], not: ["Rurik"] },
  },
  {
    id: "last-neighbour-02",
    split: "dev",
    category: "forget",
    chats: [["I bake bread. I keep bees."], ["Please forget the bees."], ["What are my hobbies?"]],
    expect: { all: ["bread|bake|baking"], not: ["bees|bee|beekeeping"] },
  },
];
