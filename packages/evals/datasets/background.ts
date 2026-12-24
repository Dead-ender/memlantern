/**
 * Facts about other people, stored before every case of suite A. Without them a memory would hold so few facts
 * that any search finds the right one. None of them answers a question of a case.
 */
const PEOPLE: Record<string, string[]> = {
  Halvard: [
    "lives in Modena",
    "works as a dental assistant",
    "has a beagle called Rufus",
    "takes the tram to the office",
    "changed jobs last winter",
  ],
  Yolanda: [
    "lives in Salamanca",
    "works as a crane operator",
    "is allergic to pollen",
    "learns Hungarian on Sundays",
    "celebrates her birthday on 2 February",
  ],
  Benedikt: [
    "moved to Uppsala in 2019",
    "drives a yellow Fiat",
    "plays the trombone in a wedding band",
    "rents a flat above a bakery",
    "eats no fish",
  ],
  Nadezhda: [
    "teaches geography at a night school",
    "has a cat called Domino",
    "flies to Reykjavik every January",
    "writes with the editor Emacs",
    "has two brothers",
  ],
  Kwabena: [
    "sells vintage radios in a shop called Static",
    "opens the shop at 10:30",
    "supports a football club from Kumasi",
    "keeps bees on the roof",
    "pays 1,150 euros rent",
  ],
  Solveig: [
    "is a vet for horses",
    "goes to the gym at lunchtime",
    "owns a wooden canoe",
    "prefers temperatures in Kelvin, as a joke",
    "has a daughter who dances ballet",
  ],
  Ignacio: [
    "leads Project Marlin at the harbour office",
    "programs in Fortran",
    "has a meeting with his team every Monday at 14:00",
    "repairs clocks in his free time",
    "uses a tablet instead of a phone",
  ],
  Maeve: [
    "runs a small hotel near Galway",
    "is planning a book about lighthouses",
    "takes medicine for her back",
    "has a landlord who lives upstairs",
    "swims in the sea in winter",
  ],
  Tobiah: [
    "goes to a school that has no uniforms",
    "collects train tickets",
    "is preparing for a cycling race",
    "drinks only peppermint tea",
    "keeps his savings at a cooperative bank",
  ],
  Rukmini: [
    "sings in a jazz choir",
    "has a serial number collection of old typewriters",
    "waters the plants of her aunt",
    "has shoe size 39",
    "visits her parents every autumn",
  ],
  "the office": [
    "has a coffee machine with article number TT-41",
    "has its archive in room B-204",
    "is painted in colour RAL 9010",
    "is served by bus line 27",
    "uses version 2.6.0 of the Clover library",
  ],
  "the village": [
    "has a market every Saturday",
    "has a library with 9,000 books",
    "holds a lantern festival in the summer",
    "has a school with 140 children",
    "is closed to cars on the first weekend of the month",
  ],
};

export const background = Object.entries(PEOPLE).flatMap(([subject, facts]) =>
  facts.map((fact) => ({ subject, fact })),
);
