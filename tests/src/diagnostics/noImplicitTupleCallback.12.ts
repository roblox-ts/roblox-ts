declare function pair(): LuaTuple<[number, number]>;
[1].reduce(pair, pair());
export {};
