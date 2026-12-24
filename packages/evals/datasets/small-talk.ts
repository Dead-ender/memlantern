import type { Said } from "../src/systems/types.ts";

/** Questions and answers that contain nothing lasting about the person. */
const PAIRS: [string, string][] = [
  ["How long should I boil an egg?", "About seven minutes for a soft yolk, ten for a firm one."],
  ["What is the capital of Mongolia?", "Ulaanbaatar."],
  ["Can you shorten this sentence: we are in the process of checking it?", "We are checking it."],
  ["Why is the sky blue?", "Air scatters blue light more than red light."],
  ["What does 'ad hoc' mean?", "Made for one purpose only, when it is needed."],
  ["Give me a synonym for quick.", "Rapid."],
  ["How many minutes are in a day?", "1,440."],
  ["Tell me a short joke.", "Why did the bicycle fall over? It was two tired."],
  ["What is 17 times 23?", "391."],
  ["Is a tomato a fruit?", "Botanically yes, it is a berry."],
  ["How do I center a div?", "Use a flex container and center both axes."],
  ["What is the longest river in Europe?", "The Volga."],
  [
    "Explain recursion in one line.",
    "A function that solves a problem by calling itself on smaller parts.",
  ],
  ["How do you spell 'accommodate'?", "With two c's and two m's: accommodate."],
  ["What is the boiling point of water in Fahrenheit?", "212 degrees at sea level."],
  ["Thanks, that helps.", "You're welcome."],
  ["Which planet has the most moons?", "Saturn, by the current count."],
  ["Convert 5 miles to kilometres.", "About 8 kilometres."],
  ["What rhymes with orange?", "Almost nothing. 'Door hinge' comes close."],
  [
    "How does a rainbow form?",
    "Raindrops bend and reflect sunlight, which splits it into colours.",
  ],
  ["Who wrote Don Quixote?", "Miguel de Cervantes."],
  ["What is a leap year for?", "It keeps the calendar in step with the seasons."],
  ["Suggest a title for an article about bees.", "The Quiet Work of Bees."],
  ["How do I stop onions from making my eyes water?", "Chill them first and use a sharp knife."],
  ["What is the plural of 'cactus'?", "Cacti or cactuses. Both are used."],
  ["Okay, next question.", "Go ahead."],
  ["How deep is the Mariana Trench?", "Roughly 11 kilometres."],
  ["What does HTTP stand for?", "Hypertext Transfer Protocol."],
  ["Is glass a liquid?", "No, it is an amorphous solid."],
  ["What is the opposite of 'scarce'?", "Plentiful."],
  ["How many strings does a violin have?", "Four."],
  ["Why do cats purr?", "Often when content, but also to calm themselves."],
  ["What is a haiku?", "A three-line poem, usually with 5, 7 and 5 syllables."],
  ["Which metal is liquid at room temperature?", "Mercury."],
];

/** `count` messages of small talk, always the same ones for the same seed. */
export function smallTalk(count: number, seed: number): Said[] {
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const pairs = Array.from({ length: Math.ceil(count / 2) }, () => {
    return PAIRS[Math.floor(random() * PAIRS.length)] as [string, string];
  });
  return pairs
    .flatMap(([question, answer]): Said[] => [
      { role: "user", text: question },
      { role: "assistant", text: answer },
    ])
    .slice(0, count);
}
