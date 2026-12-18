type Pair = LuaTuple<[number, number]>;
declare function first<T>(readers: [number, ...Array<() => T>]): T;
declare const readers: [number, ...Array<() => Pair>];
first(readers);
export {};
