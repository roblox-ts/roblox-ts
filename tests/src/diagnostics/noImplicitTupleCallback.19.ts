type Pair = LuaTuple<[number, number]>;
declare function read(): Pair;
declare function read(key: number): Pair;
declare function get<T>(cb: () => T): T;
get(read);
export {};
