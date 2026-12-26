import { expect, test } from "vitest";
import { when } from "../../src/retrieve/when.ts";

// 2023-11-07 is a Tuesday.
test.each([
  ["I went yesterday", ["yesterday = 2023-11-06"]],
  ["We met the day before yesterday", ["the day before yesterday = 2023-11-05"]],
  ["Saw it last night, leaving tomorrow", ["last night = 2023-11-06", "tomorrow = 2023-11-08"]],
  ["Shared it last week", ["last week = 2023-10-30 to 2023-11-05"]],
  ["This week is busy", ["This week = 2023-11-06 to 2023-11-12"]],
  ["next weekend, which could be either", []],
  ["this weekend", ["this weekend = 2023-11-11 to 2023-11-12"]],
  ["one week ago", ["one week ago = around 2023-10-31"]],
  ["this past weekend", ["this past weekend = 2023-11-04 to 2023-11-05"]],
  ["last weekend", ["last weekend = 2023-11-04 to 2023-11-05"]],
  ["Last month we moved; next month we party", ["Last month = 2023-10", "next month = 2023-12"]],
  ["last year and next year", ["last year = 2022", "next year = 2024"]],
  ["last Friday", ["last Friday = 2023-11-03"]],
  ["last Tuesday", ["last Tuesday = 2023-10-31"]],
  ["two days ago", ["two days ago = 2023-11-05"]],
  ["10 days ago", ["10 days ago = 2023-10-28"]],
  ["a week ago", ["a week ago = around 2023-10-31"]],
  ["three months ago", ["three months ago = around 2023-08"]],
  ["ten years ago", ["ten years ago = around 2013"]],
  ["yesterday, yes, yesterday", ["yesterday = 2023-11-06"]],
  ["Nothing here about time", []],
  ["the last weeks were hard, my last yearbook", []],
  ["999999999 days ago", []],
])("%s", (text, expected) => {
  expect(when(text, "2023-11-07T23:30:00.000Z")).toEqual(expected);
});

test("months keep to their number of days and cross the year", () => {
  expect(when("a month ago", "2023-03-31T00:00:00.000Z")).toEqual(["a month ago = around 2023-02"]);
  expect(when("last month", "2024-01-31T00:00:00.000Z")).toEqual(["last month = 2023-12"]);
  expect(when("next month", "2023-12-05T00:00:00.000Z")).toEqual(["next month = 2024-01"]);
  expect(when("yesterday", "2024-03-01T00:00:00.000Z")).toEqual(["yesterday = 2024-02-29"]);
});

test("an unreadable date explains nothing, and a very long text is quick", () => {
  expect(when("yesterday", "some day")).toEqual([]);
  const started = performance.now();
  when(`${"last ".repeat(50_000)}${"1".repeat(50_000)} days`, "2023-11-07T00:00:00.000Z");
  expect(performance.now() - started).toBeLessThan(300);
});

test("a part of something else and a stretch of time are not a calendar week, month or year", () => {
  for (const text of [
    "It was the last week of May",
    "I moved in my last year of college",
    "She comes in the next month or so",
    "Over the last year I learned a lot",
    "We meet on the last Friday of the month",
    "Next week of training is hard",
  ])
    expect(when(text, "2023-06-10"), text).toEqual([]);
  expect(when("Last week was the last week of term", "2023-06-10")).toEqual([
    "Last week = 2023-05-29 to 2023-06-04",
  ]);
});
