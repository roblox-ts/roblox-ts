function read<T>(box: { value: T; callback: () => T }): T {
	return box.callback();
}
function pair(): LuaTuple<[number, number]> {
	return $tuple(7, 8);
}
const box = { value: pair(), callback: pair };
read(box)[1];
export {};
