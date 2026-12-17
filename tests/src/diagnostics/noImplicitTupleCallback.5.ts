declare function pair(): LuaTuple<[number, number]>;
const read = pair as () => [number, number];
export {};
