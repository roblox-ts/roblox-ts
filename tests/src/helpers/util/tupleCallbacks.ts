type Pair = LuaTuple<[number, number]>;
const pair = [7, 8] as Pair;
const values = new Map([[1, pair]]);

function keep<T>(value: T) {
	return value;
}

export function read(key = 1): Pair {
	return values.get(key)!;
}

export function stored(): Pair {
	return keep(pair);
}
