type Pair = LuaTuple<[number, number]>;
declare function keep<T>(v: T): T;
const read: ((v: Pair) => Pair) | undefined = keep;
export {};
