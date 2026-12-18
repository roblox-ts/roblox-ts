import { expectSuccess, ReferenceFixture } from "../referenceFixture";

it("requires an explicit function when declaration emit would change a tuple convention", () => {
	const fixture = new ReferenceFixture();
	try {
		fixture.project("game", [], { declaration: true });
		const source = `
			type Pair = LuaTuple<[number, number]>;
			function capture<T>(value: T) { return () => value; }
			const p = [7, 8] as Pair;
		`;
		fixture.write("game/src/index.ts", source + "export const read = capture(p);");
		const build = fixture.createBuild();
		const result = build.build();
		expect(result.diagnostics.map(d => d.messageText).join(" ")).toContain("explicit function");

		fixture.write(
			"game/src/index.ts",
			source + "const stored = capture(p); export const read: () => Pair = () => stored();",
		);
		expectSuccess(build.build());
		expect(fixture.read("out/game/index.d.ts")).toContain("read: () => Pair");
		expect(fixture.read("out/game/init.luau")).toContain("return unpack(");

		fixture.write(
			"game/src/index.ts",
			source +
				`
				type Read<T> = () => T;
				function named<T>(v: T): Read<T> { return () => v; }
				export const read = named(p);
			`,
		);
		expectSuccess(build.build());
		expect(fixture.read("out/game/index.d.ts")).toContain("read: Read<Pair>");
	} finally {
		fixture.close();
	}
});
